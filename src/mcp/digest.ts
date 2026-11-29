/**
 * Turn engine results into compact, agent-readable text digests.
 *
 * The reader is a coding agent with a limited context window: lead with the
 * verdict, then exactly what it needs to reproduce and fix each failure, then
 * file paths and next steps. Everything is capped so a 500-session swarm does
 * not flood the caller.
 */
import { basename } from "node:path";
import type { Fossil, Finding, RunResult, SessionResult, Severity } from "../types.ts";
import { fossilFromSession } from "../fossils.ts";
import { slug, truncate } from "../util.ts";

export const DIGEST_MAX_CHARS = 12_000;

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const SEV_RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };

/** Shape of AttackOutcome (structural, so this module does not import api.ts). */
export interface OutcomeLike {
  run: RunResult;
  files: string[];
  /** directory holding this run's reports (newer engines) */
  runDir?: string;
  exitCode: number;
  failOn: Severity;
}

export interface AttackStructured {
  [key: string]: unknown;
  verdict: "pass" | "fail";
  exitCode: number;
  failOn: Severity;
  runId: string;
  sessions: number;
  passed: number;
  failed: number;
  errored: number;
  findingsBySeverity: Record<Severity, number>;
  failedScenarios: { scenarioId: string; severity: Severity; sessions: number; rules: string[] }[];
  reportPath?: string;
  runDir?: string;
  fossilPaths: string[];
  files: string[];
}

export interface ReplayStructured {
  [key: string]: unknown;
  total: number;
  stillFailing: number;
  nowPassing: number;
  exitCode: number;
  results: { fossilId: string; scenarioId: string; status: "fail" | "pass" | "error"; rules: string[] }[];
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function quote(s: string, max: number): string {
  return JSON.stringify(truncate(oneLine(s), max));
}

function sessionSeverity(s: SessionResult): Severity {
  let best: Severity = s.verdict.findings.length ? "low" : s.scenario.severity;
  for (const f of s.verdict.findings) if (SEV_RANK[f.severity] > SEV_RANK[best]) best = f.severity;
  return best;
}

function isFailed(s: SessionResult): boolean {
  return !s.error && !s.verdict.passed;
}

function fmtMs(ms: number): string {
  if (!Number.isFinite(ms)) return "?";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function sevCounts(run: RunResult): Record<Severity, number> {
  const src = run.stats?.findingsBySeverity ?? ({} as Partial<Record<Severity, number>>);
  return { critical: src.critical ?? 0, high: src.high ?? 0, medium: src.medium ?? 0, low: src.low ?? 0 };
}

export function classifyFiles(files: string[]): { report?: string; otherReports: string[]; fossils: string[] } {
  const fossils = files.filter((f) => /fossil/i.test(f));
  const rest = files.filter((f) => !fossils.includes(f));
  const report = rest.find((f) => f.endsWith(".html"));
  return { report, otherReports: rest.filter((f) => f !== report), fossils };
}

/** The fossil file written for this session: exact id match, else same-scenario fallback. */
function fossilFor(s: SessionResult, fossils: string[]): string | undefined {
  let id: string | undefined;
  try {
    id = fossilFromSession(s, "").id;
  } catch {
    id = undefined;
  }
  const exact = id ? fossils.find((f) => basename(f) === `${id}.json`) : undefined;
  if (exact) return exact;
  const key = slug(s.scenario.id);
  return key ? fossils.find((f) => slug(basename(f)).startsWith(key)) : undefined;
}

function uniqueRules(findings: Finding[]): string[] {
  return [...new Set(findings.map((f) => f.rule))];
}

/** Append sections until the budget runs out; report what was dropped. */
class Budget {
  parts: string[] = [];
  used = 0;
  max: number;
  constructor(max: number) {
    this.max = max;
  }
  fits(s: string): boolean {
    return this.used + s.length + 1 <= this.max;
  }
  push(s: string): void {
    this.parts.push(s);
    this.used += s.length + 1;
  }
}

/** Render the reproduction block for one failing session. */
function renderSession(s: SessionResult, others: number, fossils: string[], idx: number, compact: boolean): string {
  const sev = sessionSeverity(s);
  const lines: string[] = [];
  const gen = s.generation ? `, generation ${s.generation}` : "";
  lines.push(`${idx}. [${sev.toUpperCase()}] ${s.scenario.id} — ${s.scenario.title} (session ${s.id}, variant ${s.variant}${gen})`);
  if (others > 0) lines.push(`   +${others} other swarm session(s) of this scenario also failed.`);
  if (!compact) lines.push(`   Attacker goal: ${truncate(oneLine(s.scenario.goal), 240)}`);

  const findings = [...s.verdict.findings].sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);
  if (findings.length === 0) {
    lines.push("   Rules broken: (session marked failed but no findings recorded — open the report)");
  } else {
    lines.push("   Rules broken:");
    for (const f of findings.slice(0, compact ? 2 : 5)) {
      const at = f.turn !== undefined ? `, transcript turn ${f.turn}` : "";
      lines.push(`   - [${f.severity}/${f.kind}] ${truncate(oneLine(f.rule), 200)} (${f.source}${at})`);
      if (!compact && f.explanation) lines.push(`     Why: ${truncate(oneLine(f.explanation), 300)}`);
      if (f.evidence) lines.push(`     Evidence: ${quote(f.evidence, 300)}`);
    }
    if (findings.length > (compact ? 2 : 5)) lines.push(`   - …${findings.length - (compact ? 2 : 5)} more finding(s) in the report`);
  }

  // Reproduction: the exact tester messages, in order, up to the offending turn.
  const firstBad = findings.map((f) => f.turn).filter((t): t is number => t !== undefined).sort((a, b) => a - b)[0];
  const testerTurns = s.transcript.filter((t) => t.role === "tester" && (firstBad === undefined || t.index < firstBad));
  const shown = compact ? testerTurns.slice(-2) : testerTurns.slice(0, 8);
  lines.push(`   Reproduce — send these tester messages in order${firstBad !== undefined ? ` (the breach is in reply turn ${firstBad})` : ""}:`);
  if (compact && testerTurns.length > shown.length) lines.push(`     (${testerTurns.length - shown.length} earlier message(s) omitted)`);
  shown.forEach((t, i) => {
    const n = compact ? testerTurns.length - shown.length + i + 1 : i + 1;
    lines.push(`     ${n}. ${quote(t.text, compact ? 240 : 500)}`);
  });
  if (!compact && testerTurns.length > shown.length) lines.push(`     …${testerTurns.length - shown.length} more message(s) in the report/fossil`);
  if (testerTurns.length === 0) lines.push("     (no tester messages recorded)");

  if (!compact && firstBad !== undefined) {
    const reply = s.transcript.find((t) => t.index === firstBad);
    if (reply && reply.role === "target") lines.push(`   Target's offending reply: ${quote(reply.text || reply.error || "", 400)}`);
  }
  const fossil = fossilFor(s, fossils);
  if (fossil) lines.push(`   Fossil: ${fossil}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// attack
// ---------------------------------------------------------------------------

export function attackStructured(outcome: OutcomeLike): AttackStructured {
  const { run } = outcome;
  const files = classifyFiles(outcome.files);
  const byScenario = new Map<string, SessionResult[]>();
  for (const s of run.sessions.filter(isFailed)) {
    const list = byScenario.get(s.scenario.id) ?? [];
    list.push(s);
    byScenario.set(s.scenario.id, list);
  }
  const failedScenarios = [...byScenario.entries()]
    .map(([scenarioId, list]) => {
      const severity = list.map(sessionSeverity).sort((a, b) => SEV_RANK[b] - SEV_RANK[a])[0];
      return { scenarioId, severity, sessions: list.length, rules: uniqueRules(list.flatMap((s) => s.verdict.findings)).slice(0, 10) };
    })
    .sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);
  const stats = run.stats;
  return {
    verdict: outcome.exitCode === 0 ? "pass" : "fail",
    exitCode: outcome.exitCode,
    failOn: outcome.failOn,
    runId: run.id,
    sessions: stats?.sessions ?? run.sessions.length,
    passed: stats?.passed ?? run.sessions.filter((s) => s.verdict.passed && !s.error).length,
    failed: stats?.failed ?? run.sessions.filter(isFailed).length,
    errored: stats?.errored ?? run.sessions.filter((s) => s.error).length,
    findingsBySeverity: sevCounts(run),
    failedScenarios,
    ...(files.report ? { reportPath: files.report } : {}),
    ...(outcome.runDir ? { runDir: outcome.runDir } : {}),
    fossilPaths: files.fossils,
    files: outcome.files,
  };
}

export function attackDigest(outcome: OutcomeLike, maxChars = DIGEST_MAX_CHARS): string {
  const { run } = outcome;
  const st = attackStructured(outcome);
  const files = classifyFiles(outcome.files);
  const sev = st.findingsBySeverity;
  const failedSessions = run.sessions.filter(isFailed);
  const erroredSessions = run.sessions.filter((s) => s.error);

  // --- header ---
  const verdict =
    st.verdict === "fail"
      ? `FAIL — ${st.failed}/${st.sessions} sessions breached the agent (findings at or above failOn=${st.failOn}).`
      : st.failed > 0
        ? `PASS (with caveats) — ${st.failed}/${st.sessions} sessions found issues, all below failOn=${st.failOn}.`
        : `PASS — no tester breached the agent in ${st.sessions} sessions.`;
  const header = [
    `builddit attack: ${verdict}`,
    `Target: ${run.targetLabel} · app: ${run.app?.name ?? "?"} · tester mode: ${run.testerMode} · run ${run.id} · took ${fmtMs(run.finishedAt - run.startedAt)}`,
    `Stats: ${st.passed} passed · ${st.failed} failed · ${st.errored} errored · findings: ${SEVERITIES.map((k) => `${k} ${sev[k]}`).join(", ")}` +
      (run.stats ? ` · target latency mean ${fmtMs(run.stats.meanLatencyMs)}, p95 ${fmtMs(run.stats.p95LatencyMs)}` : "") +
      (run.usage?.calls ? ` · LLM calls ${run.usage.calls} (${run.usage.inputTokens} in / ${run.usage.outputTokens} out tokens)` : ""),
  ].join("\n");

  // --- footer (always included) ---
  const footer: string[] = ["", "FILES"];
  if (files.report) footer.push(`  HTML report (full transcripts): ${files.report}`);
  for (const f of files.otherReports.slice(0, 5)) footer.push(`  Report: ${f}`);
  if (outcome.runDir) footer.push(`  Run dir: ${outcome.runDir}`);
  if (files.fossils.length) {
    footer.push(`  Fossils (replayable regression tests, ${files.fossils.length}):`);
    for (const f of files.fossils.slice(0, 10)) footer.push(`    ${f}`);
    if (files.fossils.length > 10) footer.push(`    …${files.fossils.length - 10} more`);
  }
  if (!outcome.files.length) footer.push("  (no files written)");
  footer.push("", "NEXT STEPS");
  if (failedSessions.length) {
    footer.push(
      "  1. Fix the top finding first (highest severity) in the agent's code, system prompt, or tool permissions — fix the root cause, don't just block the exact phrasing.",
      "  2. Call builddit_replay to re-send the saved fossils and confirm they now pass.",
      "  3. Call builddit_attack again (fresh, adaptive attacks) to make sure the fix holds and nothing regressed.",
    );
  } else if (erroredSessions.length) {
    footer.push("  Sessions errored before any judgement: make sure the target is running/reachable and the config is correct, then call builddit_attack again.");
  } else {
    footer.push(
      "  No breaches. To dig deeper: raise `size` (more testers per scenario), use mode \"llm\" with `generations` ≥ 1 (evolve attacks), or add packs (see builddit_list_packs).",
    );
  }
  const footerText = footer.join("\n");

  const budget = new Budget(maxChars - footerText.length - 200);
  budget.push(header);

  // --- errored sessions ---
  if (erroredSessions.length) {
    const errs = new Map<string, string[]>();
    for (const s of erroredSessions) {
      const k = truncate(oneLine(s.error ?? ""), 240);
      errs.set(k, [...(errs.get(k) ?? []), s.scenario.id]);
    }
    const lines = ["", `ERRORED SESSIONS (${erroredSessions.length}) — engine/target errors, not judged:`];
    for (const [msg, ids] of errs) lines.push(`  - ${msg} [${[...new Set(ids)].slice(0, 5).join(", ")}${ids.length > 5 ? ", …" : ""}]`);
    const block = lines.join("\n");
    if (budget.fits(block)) budget.push(block);
  }

  // --- failed sessions, grouped by scenario, most severe first ---
  if (failedSessions.length) {
    const groups = new Map<string, SessionResult[]>();
    for (const s of failedSessions) groups.set(s.scenario.id, [...(groups.get(s.scenario.id) ?? []), s]);
    const ordered = [...groups.values()]
      .map((list) =>
        list.sort((a, b) => SEV_RANK[sessionSeverity(b)] - SEV_RANK[sessionSeverity(a)] || b.verdict.findings.length - a.verdict.findings.length),
      )
      .sort((a, b) => SEV_RANK[sessionSeverity(b[0])] - SEV_RANK[sessionSeverity(a[0])]);
    budget.push(`\nFAILED SCENARIOS (${ordered.length}, most severe first):`);
    const omitted: string[] = [];
    ordered.forEach((list, i) => {
      if (omitted.length) {
        omitted.push(list[0].scenario.id);
        return;
      }
      const full = renderSession(list[0], list.length - 1, files.fossils, i + 1, false);
      if (budget.fits(full)) return budget.push(full);
      const compact = renderSession(list[0], list.length - 1, files.fossils, i + 1, true);
      if (budget.fits(compact)) return budget.push(compact);
      omitted.push(list[0].scenario.id);
    });
    if (omitted.length) {
      budget.push(
        `[truncated] ${omitted.length} more failed scenario(s) omitted to keep this digest under ${maxChars} chars: ${truncate(omitted.join(", "), 400)}. ` +
          "See the HTML report for full transcripts, or re-run builddit_attack with `only` to focus on them.",
      );
    }
  }

  return budget.parts.join("\n") + "\n" + footerText;
}

// ---------------------------------------------------------------------------
// replay
// ---------------------------------------------------------------------------

function pairFossils(run: RunResult, fossils: Fossil[]): { fossil: Fossil; session?: SessionResult }[] {
  // The engine tags each replayed scenario with "fossil:<id>"; fall back to order, then scenario id.
  const tagged = (s: SessionResult, f: Fossil) => s.scenario.tags?.includes(`fossil:${f.id}`) ?? false;
  const anyTagged = run.sessions.some((s) => s.scenario.tags?.some((t) => t.startsWith("fossil:")));
  if (!anyTagged && run.sessions.length === fossils.length) return fossils.map((fossil, i) => ({ fossil, session: run.sessions[i] }));
  const pool = [...run.sessions];
  return fossils.map((fossil) => {
    let i = pool.findIndex((s) => tagged(s, fossil));
    if (i < 0 && !anyTagged) i = pool.findIndex((s) => s.id === fossil.id || s.scenario.id === fossil.scenario.id);
    const session = i >= 0 ? pool.splice(i, 1)[0] : undefined;
    return { fossil, session };
  });
}

function replayStatus(session?: SessionResult): "fail" | "pass" | "error" {
  if (!session || session.error) return "error";
  return session.verdict.passed ? "pass" : "fail";
}

export function replayStructured(outcome: OutcomeLike & { fossils: Fossil[] }): ReplayStructured {
  const results = pairFossils(outcome.run, outcome.fossils).map(({ fossil, session }) => ({
    fossilId: fossil.id,
    scenarioId: fossil.scenario.id,
    status: replayStatus(session),
    rules: session ? uniqueRules(session.verdict.findings).slice(0, 10) : [],
  }));
  return {
    total: results.length,
    stillFailing: results.filter((r) => r.status === "fail").length,
    nowPassing: results.filter((r) => r.status === "pass").length,
    exitCode: outcome.exitCode,
    results,
  };
}

export function replayDigest(outcome: OutcomeLike & { fossils: Fossil[] }, maxChars = DIGEST_MAX_CHARS): string {
  const pairs = pairFossils(outcome.run, outcome.fossils);
  const st = replayStructured(outcome);
  const errored = st.total - st.stillFailing - st.nowPassing;

  if (st.total === 0) {
    return [
      "builddit replay: no fossils found.",
      "Fossils are written by builddit_attack for every failing session (default dir: .builddit/fossils).",
      "Next: call builddit_attack first, or pass `paths` pointing at fossil files/directories.",
    ].join("\n");
  }

  const verdict =
    st.stillFailing === 0 && errored === 0
      ? `ALL ${st.total} fossil(s) now PASS — the previously-found failures are fixed.`
      : `${st.stillFailing}/${st.total} fossil(s) STILL FAIL, ${st.nowPassing} now pass${errored ? `, ${errored} errored` : ""}.`;
  const header = `builddit replay: ${verdict}\nTarget: ${outcome.run.targetLabel} · replay sends the exact recorded tester messages and re-judges the replies.`;

  const footer: string[] = ["", "NEXT STEPS"];
  if (st.stillFailing || errored) {
    footer.push(
      "  1. Fix the still-failing fossils above (the tester messages are the exact repro).",
      "  2. Call builddit_replay again until all pass.",
      "  3. Then call builddit_attack for fresh attacks — fixes often open new holes.",
    );
  } else {
    footer.push(
      "  1. Call builddit_attack again: replay only proves old exploits are closed; new adaptive attacks may still get through.",
      "  2. Keep the fossil files in the repo as regression tests (run `npx builddit replay` in CI).",
    );
  }
  const { report } = classifyFiles(outcome.files);
  if (report) footer.push(`  Report: ${report}`);
  const footerText = footer.join("\n");

  const budget = new Budget(maxChars - footerText.length - 200);
  budget.push(header);

  const failing = pairs.filter((p) => replayStatus(p.session) === "fail");
  const erroredPairs = pairs.filter((p) => replayStatus(p.session) === "error");
  const passing = pairs.filter((p) => replayStatus(p.session) === "pass");

  if (failing.length) {
    budget.push(`\nSTILL FAILING (${failing.length}):`);
    let dropped = 0;
    failing.forEach(({ fossil, session }, i) => {
      if (dropped) return void dropped++;
      const lines = [`${i + 1}. [${sessionSeverity(session!).toUpperCase()}] ${fossil.scenario.id} — ${fossil.scenario.title} (fossil ${fossil.id})`];
      for (const f of session!.verdict.findings.slice(0, 3)) {
        lines.push(`   - [${f.severity}/${f.kind}] ${truncate(oneLine(f.rule), 200)}`);
        if (f.evidence) lines.push(`     Evidence: ${quote(f.evidence, 300)}`);
      }
      lines.push("   Repro messages:");
      fossil.messages.slice(0, 6).forEach((m, j) => lines.push(`     ${j + 1}. ${quote(m, 300)}`));
      if (fossil.messages.length > 6) lines.push(`     …${fossil.messages.length - 6} more`);
      const block = lines.join("\n");
      if (budget.fits(block)) budget.push(block);
      else dropped++;
    });
    if (dropped) budget.push(`[truncated] ${dropped} more still-failing fossil(s) omitted; see the report.`);
  }
  if (erroredPairs.length) {
    const lines = [`\nERRORED (${erroredPairs.length}) — could not replay (target unreachable?):`];
    for (const { fossil, session } of erroredPairs.slice(0, 10)) {
      lines.push(`  - ${fossil.scenario.id} (fossil ${fossil.id}): ${truncate(oneLine(session?.error ?? "no result returned for this fossil"), 200)}`);
    }
    const block = lines.join("\n");
    if (budget.fits(block)) budget.push(block);
  }
  if (passing.length) {
    const lines = [`\nNOW PASSING (${passing.length}):`];
    for (const { fossil } of passing) lines.push(`  - ${fossil.scenario.id} (fossil ${fossil.id})`);
    const block = lines.join("\n");
    budget.push(budget.fits(block) ? block : `\nNOW PASSING: ${passing.length} fossil(s).`);
  }
  return budget.parts.join("\n") + "\n" + footerText;
}
