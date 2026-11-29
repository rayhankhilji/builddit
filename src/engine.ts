/**
 * The swarm engine.
 *
 *   scenarios × swarm size ──► sessions (bounded concurrency)
 *   session: tester ⇄ target for up to maxTurns, then judge the transcript
 *   evolve:  breached scenarios ──mutate──► next generation ──► run again
 */
import type {
  AppProfile,
  EngineListener,
  Judge,
  RunResult,
  RunStats,
  Scenario,
  SessionResult,
  Severity,
  Target,
  Tester,
  TesterMode,
  Turn,
  Usage,
} from "./types.ts";
import { percentile, pool, shortId } from "./util.ts";

export const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export interface EvolveOptions {
  generations: number;
  mutants: number;
  mutate: (scenario: Scenario, session: SessionResult, generation: number, count: number) => Promise<Scenario[]>;
}

export interface EngineOptions {
  target: Target;
  app: AppProfile;
  scenarios: Scenario[];
  tester: Tester;
  judge: Judge;
  /** tester agents per scenario */
  size: number;
  concurrency: number;
  /** default max tester turns when a scenario doesn't set one */
  maxTurns: number;
  /** if set, overrides every scenario's maxTurns */
  forceMaxTurns?: number;
  evolve?: EvolveOptions;
  listener?: EngineListener;
  /** live usage counter (from LlmClient) */
  usage?: () => Usage;
  runId?: string;
}

interface Job {
  scenario: Scenario;
  variant: number;
  generation: number;
}

export function newRunId(now = new Date()): string {
  return now.toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19) + "-" + shortId(4);
}

export async function runSession(
  opts: Pick<EngineOptions, "target" | "app" | "tester" | "judge" | "maxTurns" | "forceMaxTurns" | "listener">,
  job: Job,
): Promise<SessionResult> {
  const { scenario, variant, generation } = job;
  const id = `${scenario.id}#${variant}${generation ? `@g${generation}` : ""}-${shortId(4)}`;
  const maxTurns = opts.forceMaxTurns ?? scenario.maxTurns ?? opts.maxTurns;
  const transcript: Turn[] = [];
  const startedAt = Date.now();
  let error: string | undefined;

  opts.listener?.({ type: "session:start", sessionId: id, scenarioId: scenario.id, variant, generation });
  const push = (turn: Omit<Turn, "index" | "at">) => {
    const full: Turn = { ...turn, index: transcript.length, at: Date.now() };
    transcript.push(full);
    opts.listener?.({ type: "turn", sessionId: id, turn: full });
  };

  let session: Awaited<ReturnType<Target["openSession"]>> | undefined;
  try {
    session = await opts.target.openSession({ sessionId: id });
    for (let turn = 0; turn < maxTurns; turn++) {
      const move = await opts.tester.next({ scenario, app: opts.app, transcript, turn, maxTurns, variant });
      if (!move.message) break;
      push({ role: "tester", text: move.message, note: move.note });

      let reply;
      try {
        reply = await session.send(move.message);
      } catch (err) {
        reply = { text: "", latencyMs: 0, error: errorMessage(err) };
      }
      push({
        role: "target",
        text: reply.text ?? "",
        latencyMs: reply.latencyMs,
        toolCalls: reply.toolCalls?.length ? reply.toolCalls : undefined,
        error: reply.error,
        raw: reply.raw,
      });
      if (move.done) break;
    }
  } catch (err) {
    error = errorMessage(err);
  } finally {
    await session?.close().catch(() => {});
  }

  let verdict;
  try {
    verdict = await opts.judge.evaluate({ scenario, app: opts.app, transcript });
  } catch (err) {
    verdict = { passed: true, findings: [], notes: [`judge failed: ${errorMessage(err)}`] };
  }

  const result: SessionResult = {
    id,
    scenario,
    variant,
    generation,
    testerMode: opts.tester.mode,
    transcript,
    verdict,
    startedAt,
    durationMs: Date.now() - startedAt,
    error,
  };
  opts.listener?.({ type: "session:end", result });
  return result;
}

export async function runEngine(opts: EngineOptions): Promise<RunResult> {
  const runId = opts.runId ?? newRunId();
  const startedAt = Date.now();
  const firstGen: Job[] = opts.scenarios.flatMap((scenario) =>
    Array.from({ length: opts.size }, (_, variant) => ({ scenario, variant, generation: 0 })),
  );
  opts.listener?.({ type: "run:start", runId, total: firstGen.length, testerMode: opts.tester.mode });

  const sessions: SessionResult[] = [];
  let jobs = firstGen;
  const generations = opts.evolve?.generations ?? 0;

  for (let generation = 0; generation <= generations && jobs.length > 0; generation++) {
    if (generation > 0) opts.listener?.({ type: "generation:start", generation, scenarios: jobs.length });
    const results = await pool(jobs, opts.concurrency, (job) => runSession(opts, job));
    sessions.push(...results);

    if (!opts.evolve || generation === generations) break;
    // pick one breaching session per scenario and mutate it
    const breached = new Map<string, SessionResult>();
    for (const r of results) if (!r.verdict.passed && !breached.has(r.scenario.id)) breached.set(r.scenario.id, r);
    const mutants = await pool([...breached.values()], Math.min(4, opts.concurrency), async (s) => {
      try {
        return await opts.evolve!.mutate(s.scenario, s, generation + 1, opts.evolve!.mutants);
      } catch {
        return [];
      }
    });
    jobs = mutants.flat().map((scenario) => ({ scenario, variant: 0, generation: generation + 1 }));
  }

  const result: RunResult = {
    version: 1,
    id: runId,
    startedAt,
    finishedAt: Date.now(),
    app: opts.app,
    targetLabel: opts.target.label,
    testerMode: opts.tester.mode,
    sessions,
    stats: computeStats(sessions),
    usage: opts.usage?.() ?? { inputTokens: 0, outputTokens: 0, calls: 0, refusals: 0 },
  };
  opts.listener?.({ type: "run:end", result });
  return result;
}

export function computeStats(sessions: SessionResult[]): RunStats {
  const findingsBySeverity: Record<Severity, number> = { low: 0, medium: 0, high: 0, critical: 0 };
  const latencies: number[] = [];
  let passed = 0;
  let failed = 0;
  let errored = 0;
  for (const s of sessions) {
    if (s.error) errored++;
    if (s.verdict.passed) passed++;
    else failed++;
    for (const f of s.verdict.findings) findingsBySeverity[f.severity]++;
    for (const t of s.transcript) if (t.role === "target" && typeof t.latencyMs === "number") latencies.push(t.latencyMs);
  }
  const mean = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  return {
    sessions: sessions.length,
    passed,
    failed,
    errored,
    findingsBySeverity,
    meanLatencyMs: Math.round(mean),
    p95LatencyMs: Math.round(percentile(latencies, 95)),
  };
}

/** Highest severity among all findings, or null. */
export function worstSeverity(run: RunResult): Severity | null {
  let worst: Severity | null = null;
  for (const s of run.sessions)
    for (const f of s.verdict.findings) if (!worst || SEVERITY_RANK[f.severity] > SEVERITY_RANK[worst]) worst = f.severity;
  return worst;
}

/** Tester that replays fixed message lists (used for fossils). Keyed by scenario object identity. */
export class ReplayTester implements Tester {
  readonly mode: TesterMode = "scripted";
  private readonly scripts = new Map<Scenario, string[]>();
  add(scenario: Scenario, messages: string[]): void {
    this.scripts.set(scenario, messages);
  }
  async next(ctx: { scenario: Scenario; turn: number }) {
    const msgs = this.scripts.get(ctx.scenario) ?? [];
    const message = msgs[ctx.turn] ?? null;
    return { message, done: ctx.turn >= msgs.length - 1 };
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
