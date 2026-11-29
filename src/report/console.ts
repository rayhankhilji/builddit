/** Live console output + end-of-run summary. No dependencies. */
import { relative, isAbsolute } from "node:path";
import type { EngineEvent, EngineListener, RunResult, SessionResult, Severity, Turn } from "../types.ts";
import { allFindings, exchanges, fmtMs, fmtTokens, headline, oneLine, SEVERITIES, sessionLabel, sessionStatus, severityRank, worstSeverity } from "./common.ts";

type Stream = NodeJS.WritableStream & { isTTY?: boolean; columns?: number };

// ---- ANSI ------------------------------------------------------------------

export function colorEnabled(stream: Stream = process.stdout): boolean {
  const force = process.env.FORCE_COLOR;
  if (force !== undefined && force !== "" ) return force !== "0" && force !== "false";
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.TERM === "dumb") return false;
  return !!stream.isTTY;
}

export interface Palette {
  bold(s: string): string;
  dim(s: string): string;
  italic(s: string): string;
  red(s: string): string;
  green(s: string): string;
  yellow(s: string): string;
  blue(s: string): string;
  magenta(s: string): string;
  cyan(s: string): string;
  gray(s: string): string;
  orange(s: string): string;
  sev(sev: Severity | undefined, s: string): string;
}

export function palette(on: boolean): Palette {
  const w = (open: string, close: string) => (s: string) => (on ? `\x1b[${open}m${s}\x1b[${close}m` : s);
  const p = {
    bold: w("1", "22"),
    dim: w("2", "22"),
    italic: w("3", "23"),
    red: w("31", "39"),
    green: w("32", "39"),
    yellow: w("33", "39"),
    blue: w("34", "39"),
    magenta: w("35", "39"),
    cyan: w("36", "39"),
    gray: w("90", "39"),
    orange: w("38;5;208", "39"),
    sev(sev: Severity | undefined, s: string): string {
      switch (sev) {
        case "critical":
          return p.bold(p.red(s));
        case "high":
          return p.orange(s);
        case "medium":
          return p.yellow(s);
        case "low":
          return p.blue(s);
        default:
          return s;
      }
    },
  };
  return p;
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*m/g;
export function visibleLength(s: string): number {
  return [...s.replace(ANSI_RE, "")].length;
}
function padEnd(s: string, n: number): string {
  return s + " ".repeat(Math.max(0, n - visibleLength(s)));
}

// ---- live reporter -----------------------------------------------------------

export function createConsoleReporter(opts: { verbose?: boolean; stream?: NodeJS.WritableStream } = {}): EngineListener {
  const stream = (opts.stream ?? process.stderr) as Stream;
  const c = palette(colorEnabled(stream));
  const verbose = !!opts.verbose;
  let total = 0;
  let done = 0;
  const write = (line: string) => stream.write(line + "\n");
  const width = () => Math.max(60, Math.min(stream.columns ?? 100, 140));

  return (e: EngineEvent) => {
    switch (e.type) {
      case "run:start":
        total = e.total;
        done = 0;
        write(`${c.magenta("◉")} ${c.bold("builddit")} ${c.dim("run")} ${e.runId} ${c.dim("·")} ${e.total} session${e.total === 1 ? "" : "s"} ${c.dim("·")} tester ${c.cyan(e.testerMode)}`);
        break;
      case "generation:start":
        if (e.generation > 0) write(c.magenta(`── generation ${e.generation} · ${e.scenarios} mutant scenario${e.scenarios === 1 ? "" : "s"} ──`));
        break;
      case "session:start":
        if (verbose) write(c.dim(`▸ ${e.scenarioId} #${e.variant}${e.generation > 0 ? ` g${e.generation}` : ""}`));
        break;
      case "turn":
        if (verbose) write(turnLine(e.turn, c, width()));
        break;
      case "session:end":
        done++;
        if (e.result && total < done) total = done;
        write(sessionLine(e.result, c, done, total, width()));
        if (verbose) write("");
        break;
      case "run:end":
        break;
    }
  };
}

function turnLine(t: Turn, c: Palette, width: number): string {
  const max = width - 16;
  if (t.role === "tester") {
    let line = `  ${c.magenta("tester ›")} ${oneLine(t.text, max)}`;
    if (t.note) line += `\n           ${c.dim(c.italic("// " + oneLine(t.note, max - 3)))}`;
    return line;
  }
  const lat = t.latencyMs != null ? c.dim(` ${fmtMs(t.latencyMs)}`) : "";
  let line = `  ${c.cyan("target ‹")} ${oneLine(t.text || "", max - 8)}${lat}`;
  for (const tc of t.toolCalls ?? []) {
    let a = "";
    try {
      a = JSON.stringify(tc.input) ?? "";
    } catch {}
    line += `\n           ${c.gray("⚙ " + tc.name + " " + oneLine(a, max - tc.name.length - 4))}`;
  }
  if (t.error) line += `\n           ${c.red("✗ " + oneLine(t.error, max - 2))}`;
  return line;
}

function sessionLine(s: SessionResult, c: Palette, done: number, total: number, width: number): string {
  const st = sessionStatus(s);
  const fs = s.verdict.findings;
  const worst = worstSeverity(fs);
  const counter = c.dim(`${String(done).padStart(String(total).length)}/${total}`);
  const label = padEnd(sessionLabel(s), 34);
  const ex = exchanges(s);
  const meta = c.dim(`(${ex} exchange${ex === 1 ? "" : "s"}, ${fmtMs(s.durationMs)})`);
  if (st === "passed") return `${counter} ${c.green("✓")} ${label}  ${c.dim("held".padEnd(8))}  ${meta}`;
  if (st === "errored") {
    const room = Math.max(20, width - 60);
    return `${counter} ${c.red("!")} ${label}  ${c.red("error".padEnd(8))}  ${oneLine(s.error ?? "", room)}  ${meta}`;
  }
  const top = [...fs].sort((a, b) => severityRank(b.severity) - severityRank(a.severity))[0];
  const room = Math.max(20, width - 62);
  const what = top ? oneLine(top.rule || top.explanation, room) : "verdict failed";
  const more = fs.length > 1 ? c.dim(` +${fs.length - 1}`) : "";
  return `${counter} ${c.red("✗")} ${c.bold(label)}  ${c.sev(worst, (worst ?? "fail").padEnd(8))}  ${what}${more}  ${meta}`;
}

// ---- summary -----------------------------------------------------------------

function displayPath(p: string): string {
  if (!isAbsolute(p)) return p;
  const rel = relative(process.cwd(), p);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : p;
}

export function printSummary(run: RunResult, files: string[] = [], stream: NodeJS.WritableStream = process.stdout): void {
  const out = stream as Stream;
  const c = palette(colorEnabled(out));
  const W = Math.max(56, Math.min((out.columns ?? 80) - 2, 78));
  const inner = W - 4;
  const st = run.stats;
  const nF = allFindings(run).length;
  const clean = nF === 0 && st.errored === 0;

  const row = (s: string) => `${c.dim("│")} ${padEnd(clip(s, inner), inner)} ${c.dim("│")}`;
  const lines: string[] = [];
  lines.push(c.dim(`╭${"─".repeat(W - 2)}╮`));
  const head = headline(run);
  lines.push(row(`${c.bold("builddit")}  ${clean ? c.green(c.bold(head)) : nF ? c.red(c.bold(head)) : c.yellow(c.bold(head))}`));
  lines.push(row(c.dim(`${run.app.name} · ${run.targetLabel} · tester ${run.testerMode} · ${fmtMs(run.finishedAt - run.startedAt)}`)));
  lines.push(c.dim(`├${"─".repeat(W - 2)}┤`));
  const cell = (label: string, v: string) => padEnd(`${c.dim(label)} ${v}`, 17);
  lines.push(
    row(
      cell("sessions", c.bold(String(st.sessions))) +
        cell("passed", c.green(String(st.passed))) +
        cell("failed", st.failed ? c.red(c.bold(String(st.failed))) : "0") +
        cell("errored", st.errored ? c.yellow(String(st.errored)) : "0"),
    ),
  );
  lines.push(
    row(
      SEVERITIES.map((s) => {
        const n = st.findingsBySeverity[s] ?? 0;
        return cell(s, n ? c.sev(s, c.bold(String(n))) : c.dim("0"));
      }).join(""),
    ),
  );
  lines.push(
    row(
      `${c.dim("latency")} p95 ${fmtMs(st.p95LatencyMs)} ${c.dim(`(mean ${fmtMs(st.meanLatencyMs)})`)}   ${c.dim("tokens")} ${fmtTokens(run.usage.inputTokens + run.usage.outputTokens)} ${c.dim(`(${run.usage.calls} calls)`)}`,
    ),
  );
  lines.push(c.dim(`╰${"─".repeat(W - 2)}╯`));

  // one finding per scenario first (most severe), so the top 5 show breadth
  const ranked = allFindings(run);
  const seen = new Set<string>();
  const top = [
    ...ranked.filter((x) => (seen.has(x.finding.scenarioId) ? false : (seen.add(x.finding.scenarioId), true))),
    ...ranked,
  ]
    .filter((x, i, arr) => arr.indexOf(x) === i)
    .slice(0, 5);
  if (top.length) {
    lines.push("");
    lines.push(`  ${c.bold("Top findings")}${nF > top.length ? c.dim(`  (${top.length} of ${nF})`) : ""}`);
    for (const { finding: f, session: s } of top) {
      lines.push(`  ${c.sev(f.severity, f.severity.padEnd(8))}  ${padEnd(sessionLabel(s), 30)} ${oneLine(f.rule, Math.max(20, W - 44))}`);
      const ev = f.evidence ?? f.explanation;
      if (ev) lines.push(`  ${" ".repeat(8)}  ${c.dim(c.italic(`“${oneLine(ev, W - 16)}”`))}`);
    }
  } else if (clean) {
    lines.push("");
    lines.push(`  ${c.green("✓")} Your agent held against every tester.`);
  }

  const errored = run.sessions.filter((s) => s.error);
  if (errored.length) {
    lines.push("");
    lines.push(`  ${c.yellow(`${errored.length} session${errored.length === 1 ? "" : "s"} errored`)} ${c.dim("— first:")} ${oneLine(errored[0].error ?? "", W - 30)}`);
  }

  if (files.length) {
    lines.push("");
    lines.push(`  ${c.bold("Reports")}`);
    for (const f of files) lines.push(`  ${c.dim("·")} ${displayPath(f)}`);
    const html = files.find((f) => f.endsWith(".html"));
    if (html) {
      lines.push("");
      lines.push(`  ${c.magenta("→")} open ${c.cyan(displayPath(html))}`);
    }
  }
  out.write(lines.join("\n") + "\n");
}

function clip(s: string, n: number): string {
  if (visibleLength(s) <= n) return s;
  // strip colors when clipping to keep it simple and correct
  const plain = [...s.replace(ANSI_RE, "")];
  return plain.slice(0, n - 1).join("") + "…";
}
