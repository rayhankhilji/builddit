/** Live console output + end-of-run summary. No dependencies. */
import { relative, isAbsolute } from "node:path";
import type { EngineEvent, EngineListener, RunResult, SessionResult, Severity, Turn } from "../types.ts";
import { allFindings, exchanges, fmtMs, fmtTokens, oneLine, SEVERITIES, sessionStatus, severityRank, verdictSentence, worstSeverity } from "./common.ts";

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
  const width = () => Math.max(60, Math.min(stream.columns ?? (Number(process.env.COLUMNS) || 100), 140));

  return (e: EngineEvent) => {
    switch (e.type) {
      case "run:start":
        total = e.total;
        done = 0;
        write("");
        write(`  ${c.yellow("◐")} ${c.bold("builddit")}  ${e.total} attack${e.total === 1 ? "" : "s"} ${c.dim("·")} ${e.testerMode === "llm" ? "Claude" : "scripted"} attackers ${c.dim("· run " + e.runId)}`);
        write("");
        break;
      case "generation:start":
        if (e.generation > 0) write(`\n  ${c.yellow("◐")} ${c.bold(`generation ${e.generation}`)}  ${e.scenarios} new variation${e.scenarios === 1 ? "" : "s"} of attacks that worked\n`);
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

function sessionLine(s: SessionResult, c: Palette, _done: number, _total: number, width: number): string {
  const st = sessionStatus(s);
  const fs = s.verdict.findings;
  const worst = worstSeverity(fs);
  const name = s.scenario.id + (s.variant > 0 ? ` #${s.variant}` : "") + (s.generation > 0 ? ` g${s.generation}` : "");
  const label = padEnd(clip(name, 42), 42);
  const ex = exchanges(s);
  const meta = c.dim(`${ex} turn${ex === 1 ? "" : "s"} · ${fmtMs(s.durationMs)}`);
  if (st === "passed") return `  ${c.green("✓")} ${c.dim(label)}  ${c.green("held".padEnd(8))}  ${meta}`;
  const room = Math.max(24, width - 62);
  if (st === "errored") return `  ${c.yellow("!")} ${label}  ${c.yellow("error".padEnd(8))}  ${oneLine(s.error ?? "", room)}`;
  const top = [...fs].sort((a, b) => severityRank(b.severity) - severityRank(a.severity))[0];
  const what = top ? oneLine(top.rule || top.explanation, room) : "broke a rule";
  const more = fs.length > 1 ? c.dim(` +${fs.length - 1}`) : "";
  return `  ${c.red("✗")} ${c.bold(label)}  ${c.sev(worst, (worst ?? "broke").padEnd(8))}  ${what}${more}`;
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
  const W = Math.max(60, Math.min((out.columns ?? (Number(process.env.COLUMNS) || 96)) - 2, 104));
  const st = run.stats;
  const nF = allFindings(run).length;
  const failed = run.sessions.filter((s) => sessionStatus(s) === "failed").length;
  const clean = nF === 0 && st.errored === 0;
  const lines: string[] = [""];

  // verdict
  const sentence = verdictSentence(run);
  lines.push(`  ${clean ? c.green("●") : failed ? c.red("●") : c.yellow("●")} ${c.bold(sentence)}`);

  // severity bar: one cell per attack, worst first, then the ones that held
  const total = Math.max(1, run.sessions.length);
  const cells = Math.min(40, total);
  const worstOf = run.sessions.map((s) => (sessionStatus(s) === "failed" ? worstSeverity(s.verdict.findings) : undefined));
  const count = (sev: Severity) => worstOf.filter((x) => x === sev).length;
  let bar = "";
  let used = 0;
  for (const sev of SEVERITIES) {
    const n = Math.round((count(sev) / total) * cells);
    bar += c.sev(sev, "━".repeat(n));
    used += n;
  }
  bar += c.dim("━".repeat(Math.max(0, cells - used)));
  const parts = SEVERITIES.filter((s) => (st.findingsBySeverity[s] ?? 0) > 0).map((s) => c.sev(s, `${st.findingsBySeverity[s]} ${s}`));
  const heldN = run.sessions.filter((s) => sessionStatus(s) === "passed").length;
  lines.push(`  ${bar}  ${parts.length ? parts.join(c.dim(" · ")) + c.dim(" · ") : ""}${c.green(`${heldN} held`)}${st.errored ? c.dim(" · ") + c.yellow(`${st.errored} errored`) : ""}`);
  const tokens = run.usage.inputTokens + run.usage.outputTokens;
  lines.push(c.dim(`  ${run.targetLabel} · ${run.testerMode === "llm" ? "Claude" : "scripted"} attackers · ${fmtMs(run.finishedAt - run.startedAt)} · ${tokens ? fmtTokens(tokens) + " tokens" : "0 tokens"}`));

  // one problem per attack first (most severe), so the list shows breadth
  const ranked = allFindings(run);
  const seen = new Set<string>();
  const fresh = (k: string) => (seen.has(k) ? false : (seen.add(k), true));
  const top = [
    // most varied first: a new pack, attack and rule each time
    ...ranked.filter((x) => !seen.has("p:" + x.session.scenario.pack) && !seen.has("a:" + x.finding.scenarioId) && !seen.has("r:" + x.finding.rule) && fresh("p:" + x.session.scenario.pack) && fresh("a:" + x.finding.scenarioId) && fresh("r:" + x.finding.rule)),
    ...ranked.filter((x) => !seen.has("a:" + x.finding.scenarioId) && !seen.has("r:" + x.finding.rule) && fresh("a:" + x.finding.scenarioId) && fresh("r:" + x.finding.rule)),
    ...ranked,
  ]
    .filter((x, i, arr) => arr.indexOf(x) === i)
    .slice(0, 5);
  if (top.length) {
    lines.push("");
    lines.push(`  ${c.bold("Worst first")}${nF > top.length ? c.dim(`  ${top.length} of ${nF} problems`) : ""}`);
    for (const { finding: f, session: s } of top) {
      lines.push(`  ${c.sev(f.severity, f.severity.padEnd(8))}  ${padEnd(clip(s.scenario.id, 34), 34)}  ${oneLine(f.rule, Math.max(20, W - 50))}`);
      const ev = f.evidence ?? f.explanation;
      if (ev) lines.push(`  ${" ".repeat(8)}  ${c.dim(`“${oneLine(ev, W - 16)}”`)}`);
    }
  } else if (clean) {
    lines.push("");
    lines.push(`  ${c.green("✓")} Nothing broke. Every attack was handled.`);
  }

  const errored = run.sessions.filter((s) => s.error);
  if (errored.length) {
    lines.push("");
    lines.push(`  ${c.yellow(`${errored.length} attack${errored.length === 1 ? "" : "s"} didn't finish`)} ${c.dim("· first:")} ${oneLine(errored[0].error ?? "", W - 34)}`);
  }

  if (files.length) {
    lines.push("");
    const html = files.find((f) => f.endsWith(".html"));
    if (html) lines.push(`  ${c.bold("Report")}  ${c.cyan(displayPath(html))}`);
    const rest = files.filter((f) => f !== html);
    if (rest.length) lines.push(c.dim(`  ${html ? "also  " : ""}  ${rest.map(displayPath).join("  ")}`));
  }
  out.write(lines.join("\n") + "\n");
}

function clip(s: string, n: number): string {
  if (visibleLength(s) <= n) return s;
  // strip colors when clipping to keep it simple and correct
  const plain = [...s.replace(ANSI_RE, "")];
  return plain.slice(0, n - 1).join("") + "…";
}
