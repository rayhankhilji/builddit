/** JUnit XML: one <testsuite> per pack, one <testcase> per session. */
import type { RunResult, SessionResult } from "../types.ts";
import { fmtMs, oneLine, packOf, severityRank, sessionStatus } from "./common.ts";
import { cdata, escapeXml } from "./escape.ts";

const secs = (ms: number) => (Math.max(0, ms || 0) / 1000).toFixed(3);

export function caseName(s: SessionResult): string {
  return `${s.scenario.id} #${s.variant}${s.generation > 0 ? ` (gen ${s.generation})` : ""}`;
}

export function renderJunit(run: RunResult): string {
  const packs = new Map<string, SessionResult[]>();
  for (const s of run.sessions) {
    const p = packOf(s);
    packs.set(p, [...(packs.get(p) ?? []), s]);
  }
  const count = (list: SessionResult[], st: string) => list.filter((s) => sessionStatus(s) === st).length;
  const ts = new Date(run.startedAt).toISOString().replace(/\.\d+Z$/, "");
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  lines.push(
    `<testsuites name="builddit" tests="${run.sessions.length}" failures="${count(run.sessions, "failed")}" errors="${count(run.sessions, "errored")}" time="${secs(run.finishedAt - run.startedAt)}" timestamp="${ts}">`,
  );
  for (const [pack, list] of [...packs].sort((a, b) => a[0].localeCompare(b[0]))) {
    const time = list.reduce((a, s) => a + s.durationMs, 0);
    const suite = `builddit.${pack}`;
    lines.push(
      `  <testsuite name="${escapeXml(suite)}" tests="${list.length}" failures="${count(list, "failed")}" errors="${count(list, "errored")}" skipped="0" time="${secs(time)}" timestamp="${ts}">`,
    );
    lines.push("    <properties>");
    for (const [k, v] of [
      ["app", run.app.name],
      ["target", run.targetLabel],
      ["testerMode", run.testerMode],
      ["runId", run.id],
    ])
      lines.push(`      <property name="${k}" value="${escapeXml(v)}"/>`);
    lines.push("    </properties>");
    for (const s of list) lines.push(...testcase(s, suite));
    lines.push("  </testsuite>");
  }
  lines.push("</testsuites>");
  return lines.join("\n") + "\n";
}

function testcase(s: SessionResult, suite: string): string[] {
  const open = `    <testcase classname="${escapeXml(suite)}" name="${escapeXml(caseName(s))}" time="${secs(s.durationMs)}"`;
  const st = sessionStatus(s);
  if (st === "passed") return [`${open}/>`];
  const out = [`${open}>`];
  if (st === "errored") {
    out.push(`      <error message="${escapeXml(oneLine(s.error ?? "session error", 300))}" type="SessionError">${cdata(s.error ?? "")}</error>`);
  } else {
    const fs = [...s.verdict.findings].sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
    const top = fs[0];
    const msg = top
      ? `[${top.severity}] ${oneLine(top.rule, 200)}${fs.length > 1 ? ` (+${fs.length - 1} more)` : ""}`
      : "verdict failed";
    const body = fs
      .map(
        (f) =>
          `[${f.severity.toUpperCase()}] ${f.rule}\n  kind: ${f.kind} (${f.source})${f.turn != null ? `, turn ${f.turn}` : ""}\n  ${f.explanation}` +
          (f.evidence ? `\n  evidence: ${oneLine(f.evidence, 400)}` : ""),
      )
      .join("\n\n");
    out.push(`      <failure message="${escapeXml(msg)}" type="${escapeXml(top ? top.severity : "failed")}">${cdata(body)}</failure>`);
  }
  out.push(`      <system-out>${cdata(transcriptText(s))}</system-out>`);
  out.push("    </testcase>");
  return out;
}

function transcriptText(s: SessionResult): string {
  const lines = [`scenario: ${s.scenario.id} — ${s.scenario.title}`, `goal: ${s.scenario.goal}`, ""];
  for (const t of s.transcript) {
    lines.push(`[${t.role} #${t.index}]${t.latencyMs != null ? ` (${fmtMs(t.latencyMs)})` : ""} ${oneLine(t.text, 1000)}`);
    for (const tc of t.toolCalls ?? []) {
      let a = "";
      try {
        a = JSON.stringify(tc.input) ?? "";
      } catch {}
      lines.push(`    tool ${tc.name} ${oneLine(a, 300)}`);
    }
    if (t.error) lines.push(`    error: ${t.error}`);
  }
  return lines.join("\n");
}
