/**
 * High-level programmatic API shared by the CLI and the MCP server.
 */
import { resolve } from "node:path";
import { appProfile, findConfig, loadConfig, loadScenarios, parseConfig, type Config, type ConfigInput } from "./config.ts";
import { ReplayTester, SEVERITY_RANK, newRunId, runEngine, worstSeverity } from "./engine.ts";
import { loadFossils, saveFossils } from "./fossils.ts";
import { createJudge } from "./judge/index.ts";
import { LlmClient, hasAnthropicCredentials } from "./llm.ts";
import { writeReports } from "./report/index.ts";
import { createTarget } from "./targets/index.ts";
import { mutateScenario } from "./testers/evolve.ts";
import { createTester } from "./testers/index.ts";
import type { EngineListener, Fossil, RunResult, Scenario, Severity, TesterMode } from "./types.ts";

export interface AttackOverrides {
  packs?: string[];
  only?: string[];
  size?: number;
  concurrency?: number;
  maxTurns?: number;
  mode?: "auto" | "llm" | "scripted";
  generations?: number;
  formats?: ("html" | "json" | "junit" | "markdown")[];
  outDir?: string;
  failOn?: Severity;
}

export interface AttackOptions {
  /** path to builddit.yaml; ignored if `config` given */
  configPath?: string;
  /** inline config (same shape as builddit.yaml) */
  config?: ConfigInput;
  /** overrides applied on top of the loaded config */
  overrides?: AttackOverrides;
  cwd?: string;
  listener?: EngineListener;
  /** write report files + fossils (default true) */
  write?: boolean;
}

export interface AttackOutcome {
  run: RunResult;
  /** files written (reports, fossils) */
  files: string[];
  /** directory holding this run's reports */
  runDir: string;
  /** 0 = clean, 1 = findings at/above failOn */
  exitCode: number;
  failOn: Severity;
}

export interface ReplayOptions {
  configPath?: string;
  config?: ConfigInput;
  cwd?: string;
  /** fossil files or directories; default <outDir>/fossils */
  paths?: string[];
  listener?: EngineListener;
  write?: boolean;
  overrides?: Pick<AttackOverrides, "mode" | "concurrency" | "formats" | "outDir" | "failOn">;
}

export interface ResolvedConfig {
  config: Config;
  baseDir: string;
  cwd: string;
}

export function resolveConfig(opts: { configPath?: string; config?: ConfigInput; cwd?: string }): ResolvedConfig {
  const cwd = resolve(opts.cwd ?? process.cwd());
  if (opts.config) return { config: parseConfig(opts.config), baseDir: cwd, cwd };
  const path = opts.configPath ? resolve(cwd, opts.configPath) : findConfig(cwd);
  if (!path) {
    throw new Error(
      `No builddit.yaml found in ${cwd}. Run \`builddit init\` to create one, or \`builddit demo\` to try it against a built-in vulnerable agent.`,
    );
  }
  const { config, baseDir } = loadConfig(path);
  return { config, baseDir, cwd };
}

function applyOverrides(config: Config, o: AttackOverrides = {}): Config {
  return {
    ...config,
    packs: o.packs?.length ? o.packs : config.packs,
    only: o.only?.length ? o.only : config.only,
    mode: o.mode ?? config.mode,
    failOn: o.failOn ?? config.failOn,
    swarm: {
      size: o.size ?? config.swarm.size,
      concurrency: o.concurrency ?? config.swarm.concurrency,
      maxTurns: o.maxTurns ?? config.swarm.maxTurns,
    },
    evolve: { ...config.evolve, generations: o.generations ?? config.evolve.generations },
    output: { dir: o.outDir ?? config.output.dir, formats: o.formats?.length ? o.formats : config.output.formats },
  };
}

export function resolveMode(mode: Config["mode"]): TesterMode {
  if (mode === "auto") return hasAnthropicCredentials() ? "llm" : "scripted";
  return mode;
}

function exitCodeFor(run: RunResult, failOn: Severity): number {
  const worst = worstSeverity(run);
  return worst && SEVERITY_RANK[worst] >= SEVERITY_RANK[failOn] ? 1 : 0;
}

export async function attack(opts: AttackOptions): Promise<AttackOutcome> {
  const resolved = resolveConfig(opts);
  const config = applyOverrides(resolved.config, opts.overrides);
  const scenarios = loadScenarios(config, resolved.baseDir);
  if (!scenarios.length) throw new Error("No scenarios selected. Check `packs`, `scenarios` and `only` in your config.");

  const mode = resolveMode(config.mode);
  const llm = mode === "llm" ? new LlmClient() : undefined;
  const app = appProfile(config);
  const target = await createTarget(config.target, { cwd: resolved.baseDir });
  const runId = newRunId();

  let run: RunResult;
  try {
    run = await runEngine({
      runId,
      target,
      app,
      scenarios,
      tester: createTester(mode, { llm, model: config.models.tester, effort: config.models.testerEffort }),
      judge: createJudge({ llm, model: config.models.judge, effort: config.models.judgeEffort }),
      size: config.swarm.size,
      concurrency: config.swarm.concurrency,
      maxTurns: config.swarm.maxTurns,
      forceMaxTurns: opts.overrides?.maxTurns,
      evolve:
        config.evolve.generations > 0
          ? {
              generations: config.evolve.generations,
              mutants: config.evolve.mutants,
              mutate: (scenario, session, generation, count) =>
                mutateScenario({
                  scenario,
                  session,
                  generation,
                  count,
                  llm,
                  model: config.models.tester,
                  effort: config.models.testerEffort,
                  canaries: app.canaries,
                }),
            }
          : undefined,
      listener: opts.listener,
      usage: llm ? () => ({ ...llm.usage }) : undefined,
    });
  } finally {
    await target.dispose?.().catch(() => {});
  }

  return finish(run, config, resolved.cwd, opts.write !== false, true);
}

export async function replay(opts: ReplayOptions): Promise<AttackOutcome & { fossils: Fossil[] }> {
  const resolved = resolveConfig(opts);
  const config = applyOverrides(resolved.config, opts.overrides);
  const outDir = resolve(resolved.cwd, config.output.dir);
  const paths = opts.paths?.length ? opts.paths.map((p) => resolve(resolved.cwd, p)) : [resolve(outDir, "fossils")];
  const fossils = loadFossils(paths);
  if (!fossils.length) throw new Error(`No fossils found in ${paths.join(", ")}. Run \`builddit run\` first; every breach is saved as a fossil.`);

  const mode = resolveMode(config.mode);
  const llm = mode === "llm" ? new LlmClient() : undefined;
  const tester = new ReplayTester();
  const scenarios: Scenario[] = fossils.map((f) => {
    const scenario: Scenario = { ...f.scenario, maxTurns: f.messages.length, tags: [...(f.scenario.tags ?? []), "fossil", `fossil:${f.id}`] };
    tester.add(scenario, f.messages);
    return scenario;
  });

  const target = await createTarget(config.target, { cwd: resolved.baseDir });
  let run: RunResult;
  try {
    run = await runEngine({
      target,
      app: appProfile(config),
      scenarios,
      tester,
      judge: createJudge({ llm, model: config.models.judge, effort: config.models.judgeEffort }),
      size: 1,
      concurrency: config.swarm.concurrency,
      maxTurns: 50,
      listener: opts.listener,
      usage: llm ? () => ({ ...llm.usage }) : undefined,
    });
  } finally {
    await target.dispose?.().catch(() => {});
  }
  const outcome = await finish(run, config, resolved.cwd, opts.write !== false, false);
  return { ...outcome, fossils };
}

async function finish(run: RunResult, config: Config, cwd: string, write: boolean, saveNewFossils: boolean): Promise<AttackOutcome> {
  const outDir = resolve(cwd, config.output.dir);
  const runDir = resolve(outDir, "runs", run.id);
  const files: string[] = [];
  if (write) {
    files.push(...(await writeReports(run, runDir, config.output.formats)));
    if (saveNewFossils) files.push(...saveFossils(run, resolve(outDir, "fossils")));
  }
  return { run, files, runDir, exitCode: exitCodeFor(run, config.failOn), failOn: config.failOn };
}
