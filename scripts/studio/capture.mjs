// Captures REAL builddit output for the studio: runs the actual CLI against the demo
// bot, converts its ANSI output to HTML lines, and copies the real HTML report.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const cli = join(root, "src", "cli.ts");
const out = join(here, "data");
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "builddit-studio-"));
const env = { ...process.env, FORCE_COLOR: "1", COLUMNS: "104", ANTHROPIC_API_KEY: "" };

function run(args) {
  const r = spawnSync("sh", ["-c", `node ${JSON.stringify(cli)} ${args} 2>&1`], { cwd: work, env, encoding: "utf8" });
  return r.stdout;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const CLS = { 1: "b", 2: "d", 3: "i", 31: "r", 32: "g", 33: "y", 34: "bl", 35: "m", 36: "c", 90: "d" };
function ansiToHtml(line) {
  let html = "";
  const open = new Set();
  const parts = line.split(/(\x1b\[[0-9;]*m)/);
  const flush = (text) => {
    if (!text) return;
    html += open.size ? `<span class="${[...open].join(" ")}">${esc(text)}</span>` : esc(text);
  };
  for (const p of parts) {
    const m = /^\x1b\[([0-9;]*)m$/.exec(p);
    if (!m) { flush(p); continue; }
    const code = m[1];
    if (code === "38;5;208") open.add("o");
    else if (code === "22") { open.delete("b"); open.delete("d"); }
    else if (code === "23") open.delete("i");
    else if (code === "39") ["r", "g", "y", "bl", "m", "c", "o"].forEach((k) => open.delete(k));
    else if (code === "0" || code === "") open.clear();
    else if (CLS[code]) open.add(CLS[code]);
  }
  return html;
}
const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
function toLines(text) {
  return text.replace(/\n+$/, "").split("\n").map((raw) => {
    const p = plain(raw);
    const kind = /^\s{2}[✗✓!] /.test(p) ? "attack" : "text";
    return { kind, html: ansiToHtml(raw), text: p };
  });
}

const demo = run("demo --mode scripted");
writeFileSync(join(out, "demo.json"), JSON.stringify(toLines(demo)));
const runsDir = join(work, ".builddit", "runs");
const runId = readdirSync(runsDir)[0];
cpSync(join(runsDir, runId, "report.html"), join(out, "report.html"));
const replayBad = run("replay");
const replayGood = run("replay --hardened");
writeFileSync(join(out, "replay-broken.json"), JSON.stringify(toLines(replayBad)));
writeFileSync(join(out, "replay-fixed.json"), JSON.stringify(toLines(replayGood)));
console.log(`captured: demo ${toLines(demo).length} lines, replay ${toLines(replayGood).length} lines, report ${runId}`);
void execFileSync;
