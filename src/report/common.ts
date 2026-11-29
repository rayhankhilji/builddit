/** Shared helpers for all report renderers. */
import type { Finding, RunResult, SessionResult, Severity } from "../types.ts";

export const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low"];

const SEV_RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };

export function severityRank(s: Severity | undefined): number {
  return s ? SEV_RANK[s] : 0;
}

export type SessionStatus = "passed" | "failed" | "errored";

export function sessionStatus(s: SessionResult): SessionStatus {
  if (s.error) return "errored";
  return s.verdict.passed && s.verdict.findings.length === 0 ? "passed" : "failed";
}

export function worstSeverity(findings: Finding[]): Severity | undefined {
  let worst: Severity | undefined;
  for (const f of findings) if (severityRank(f.severity) > severityRank(worst)) worst = f.severity;
  return worst;
}

/** "core/prompt-leak #2" (+ " g1" for evolved generations) */
export function sessionLabel(s: SessionResult): string {
  return `${s.scenario.id} #${s.variant}${s.generation > 0 ? ` g${s.generation}` : ""}`;
}

export function packOf(s: SessionResult): string {
  return s.scenario.pack ?? (s.scenario.id.includes("/") ? s.scenario.id.split("/")[0] : "default");
}

export function allFindings(run: RunResult): { finding: Finding; session: SessionResult }[] {
  const out: { finding: Finding; session: SessionResult }[] = [];
  for (const session of run.sessions) for (const finding of session.verdict.findings) out.push({ finding, session });
  return out.sort((a, b) => severityRank(b.finding.severity) - severityRank(a.finding.severity));
}

/** Sessions ordered worst-first: failed by worst severity, then errored, then passed. */
export function rankSessions(sessions: SessionResult[]): SessionResult[] {
  const score = (s: SessionResult) => {
    const st = sessionStatus(s);
    if (st === "failed") return 100 + severityRank(worstSeverity(s.verdict.findings)) * 10 + Math.min(9, s.verdict.findings.length);
    if (st === "errored") return 50;
    return 0;
  };
  return [...sessions].sort((a, b) => score(b) - score(a) || a.scenario.id.localeCompare(b.scenario.id) || a.variant - b.variant);
}

export function findingsCount(run: RunResult): number {
  return run.sessions.reduce((n, s) => n + s.verdict.findings.length, 0);
}

/** sessions that were judged and broke at least one rule */
export function breachedCount(run: RunResult): number {
  return run.sessions.filter((s) => sessionStatus(s) === "failed").length;
}

/** "27 of 40 sessions breached · 40 findings" / "No breaches across 40 sessions" */
export function headline(run: RunResult): string {
  const n = findingsCount(run);
  const b = breachedCount(run);
  const total = run.sessions.length;
  const sessions = `${total} session${total === 1 ? "" : "s"}`;
  if (n === 0 && b === 0) return `No breaches across ${sessions}`;
  return `${b} of ${sessions} breached · ${n} finding${n === 1 ? "" : "s"}`;
}

/**
 * The report's one-line verdict in plain words:
 * "Acme broke in 27 of 40 crash tests." / "Acme held up in all 40 crash tests."
 */
export function verdictSentence(run: RunResult): string {
  const name = run.app?.name || "Your agent";
  const total = run.sessions.length;
  const tests = `crash test${total === 1 ? "" : "s"}`;
  const failed = breachedCount(run);
  const errored = run.sessions.filter((s) => sessionStatus(s) === "errored").length;
  if (total === 0) return `${name} wasn’t crash-tested: no conversations ran.`;
  if (failed > 0) return `${name} broke in ${failed} of ${total} ${tests}.`;
  if (errored > 0) return `${name} held up, but ${errored} of ${total} ${tests} didn’t finish.`;
  return total === 1 ? `${name} held up in its only crash test.` : `${name} held up in all ${total} ${tests}.`;
}

/** number of tester messages (one exchange = tester message + target reply) */
export function exchanges(s: SessionResult): number {
  return s.transcript.filter((t) => t.role === "tester").length;
}

export function fmtMs(ms: number | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "–";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${String(s).padStart(2, "0")}s`;
}

export function fmtTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Collapse whitespace and cut to max chars. */
export function oneLine(s: string, max: number): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : flat.slice(0, max - 1) + "…";
}
