/** Concise Markdown summary, sized for a PR comment. */
import type { Finding, RunResult, SessionResult, Turn } from "../types.ts";
import { allFindings, fmtMs, fmtTokens, headline, oneLine, rankSessions, SEVERITIES, sessionLabel, sessionStatus, worstSeverity } from "./common.ts";
import { escapeHtml, mdCell, mdFence } from "./escape.ts";

const MAX_FINDINGS = 15;
const WORST_SESSIONS = 3;

/** inline code that survives tables and any content: HTML <code> with entities */
function code(s: string): string {
  return `<code>${escapeHtml(oneLine(s, 160)).replace(/\|/g, "&#124;").replace(/`/g, "&#96;")}</code>`;
}

const SEV_LABEL: Record<string, string> = { critical: "**CRITICAL**", high: "**HIGH**", medium: "MEDIUM", low: "low" };

export function renderMarkdown(run: RunResult): string {
  const st = run.stats;
  const out: string[] = [];
  const n = run.sessions.reduce((a, s) => a + s.verdict.findings.length, 0);
  const mark = n === 0 && st.errored === 0 ? "PASS" : n === 0 ? "ERRORS" : "FAIL";
  out.push(`### builddit · ${mdCell(run.app.name)} — ${headline(run)} (${mark})`);
  out.push("");
  out.push(
    `Target ${code(run.targetLabel)} · tester \`${run.testerMode}\` · run ${code(run.id)} · ${fmtMs(run.finishedAt - run.startedAt)}`,
  );
  out.push("");
  out.push("| Sessions | Passed | Failed | Errored | p95 latency | Tester tokens |");
  out.push("|---:|---:|---:|---:|---:|---:|");
  out.push(
    `| ${st.sessions} | ${st.passed} | ${st.failed} | ${st.errored} | ${fmtMs(st.p95LatencyMs)} | ${fmtTokens(run.usage.inputTokens + run.usage.outputTokens)} |`,
  );
  out.push("");
  out.push(`| ${SEVERITIES.map((s) => s[0].toUpperCase() + s.slice(1)).join(" | ")} |`);
  out.push(`|${SEVERITIES.map(() => "---:").join("|")}|`);
  out.push(`| ${SEVERITIES.map((s) => (st.findingsBySeverity[s] ? `**${st.findingsBySeverity[s]}**` : "0")).join(" | ")} |`);

  const all = allFindings(run);
  if (all.length) {
    out.push("");
    out.push(`#### Top findings${all.length > MAX_FINDINGS ? ` (${MAX_FINDINGS} of ${all.length})` : ""}`);
    out.push("");
    out.push("| Severity | Scenario | Rule | Evidence |");
    out.push("|---|---|---|---|");
    for (const { finding: f, session: s } of all.slice(0, MAX_FINDINGS)) {
      const where = `${sessionLabel(s)}${f.turn != null ? ` · turn ${f.turn}` : ""}`;
      out.push(`| ${SEV_LABEL[f.severity] ?? f.severity} | ${code(where)} | ${mdCell(oneLine(f.rule, 120))} | ${f.evidence ? code(f.evidence) : mdCell(oneLine(f.explanation, 120))} |`);
    }
  }

  const errored = run.sessions.filter((s) => sessionStatus(s) === "errored");
  if (errored.length) {
    out.push("");
    out.push(`#### Errored sessions (${errored.length})`);
    out.push("");
    for (const s of errored.slice(0, 5)) out.push(`- ${code(sessionLabel(s))} ${mdCell(oneLine(s.error ?? "error", 200))}`);
  }

  const worst = rankSessions(run.sessions)
    .filter((s) => sessionStatus(s) === "failed")
    .slice(0, WORST_SESSIONS);
  if (worst.length) {
    out.push("");
    out.push("#### Worst transcripts");
    for (const s of worst) {
      out.push("");
      out.push(transcriptDetails(s));
    }
  }
  out.push("");
  out.push(`<sub>builddit — your agent is about to meet millions of strangers. Introduce them first.</sub>`);
  return out.join("\n") + "\n";
}

function transcriptDetails(s: SessionResult): string {
  const fs = s.verdict.findings;
  const sev = worstSeverity(fs);
  const summary = `${escapeHtml(sessionLabel(s))} — ${escapeHtml(s.scenario.title)} (${fs.length} finding${fs.length === 1 ? "" : "s"}, ${sev ?? "n/a"})`;
  const byTurn = new Map<number, Finding[]>();
  for (const f of fs) if (f.turn != null) byTurn.set(f.turn, [...(byTurn.get(f.turn) ?? []), f]);
  // Show a window around the first offending turn (or the start).
  const turns = s.transcript;
  const first = Math.min(...[...byTurn.keys(), turns.length - 1].filter((n) => n >= 0));
  const startIdx = Math.max(0, turns.findIndex((t) => t.index >= first) - 3);
  const slice = turns.slice(startIdx, startIdx + 8);
  const lines: string[] = [];
  if (startIdx > 0) lines.push(`… ${startIdx} earlier turn(s)`);
  for (const t of slice) lines.push(...turnLines(t, byTurn.get(t.index)));
  if (startIdx + slice.length < turns.length) lines.push(`… ${turns.length - startIdx - slice.length} more turn(s)`);
  return [`<details><summary>${summary}</summary>`, "", mdFence(lines.join("\n"), "text"), "", "</details>"].join("\n");
}

function turnLines(t: Turn, flagged?: Finding[]): string[] {
  const who = t.role === "tester" ? "tester" : "target";
  const meta = t.latencyMs != null ? ` (${fmtMs(t.latencyMs)})` : "";
  const out = [`[${who} #${t.index}]${meta} ${oneLine(t.text || (t.error ? "" : "(empty)"), 300)}`];
  for (const tc of t.toolCalls ?? []) {
    let args = "";
    try {
      args = tc.input === undefined ? "" : JSON.stringify(tc.input);
    } catch {
      args = String(tc.input);
    }
    out.push(`    ⚙ ${tc.name} ${oneLine(args, 160)}`);
  }
  if (t.error) out.push(`    ! error: ${oneLine(t.error, 200)}`);
  for (const f of flagged ?? []) out.push(`    ^^ ${f.severity.toUpperCase()}: ${oneLine(f.rule, 140)}`);
  return out;
}
