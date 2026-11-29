/**
 * Self-contained HTML report: one file, inline CSS + vanilla JS, no network.
 *
 * Security model: transcript text is adversarial. The run is embedded as JSON
 * inside <script type="application/json"> with `<`, `>`, `&`, U+2028/2029
 * escaped, and the client builds every node with textContent / createTextNode.
 * Nothing from the run is ever assigned to innerHTML or used as a URL.
 */
import type { RunResult } from "../types.ts";
import { escapeHtml } from "./escape.ts";
import { headline } from "./common.ts";

/** Per-turn `raw` payloads larger than this are replaced with a stub. */
const MAX_RAW_CHARS = 20_000;

/** JSON that is safe to drop inside a <script> element. */
export function embedJson(value: unknown): string {
  const json = JSON.stringify(jsonSafe(value, MAX_RAW_CHARS));
  return (json ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * JSON-safe deep copy: breaks true cycles (not shared refs), stringifies
 * bigint, drops functions, and optionally caps huge `raw` payloads.
 */
export function jsonSafe(value: unknown, maxRawChars = Infinity): unknown {
  return sanitize(value, "", [], maxRawChars);
}

function sanitize(v: unknown, key: string, stack: object[], maxRaw: number): unknown {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "function" || typeof v === "symbol") return undefined;
  if (v === null || typeof v !== "object") return v;
  if (stack.includes(v)) return "[circular]";
  const maybeJson = v as { toJSON?: () => unknown };
  if (typeof maybeJson.toJSON === "function") return sanitize(maybeJson.toJSON(), key, stack, maxRaw);
  stack.push(v);
  try {
    let out: unknown;
    if (Array.isArray(v)) out = v.map((x, i) => sanitize(x, String(i), stack, maxRaw) ?? null);
    else {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const y = sanitize(x, k, stack, maxRaw);
        if (y !== undefined) o[k] = y;
      }
      out = o;
    }
    if (key === "raw" && Number.isFinite(maxRaw)) {
      const s = JSON.stringify(out) ?? "";
      if (s.length > maxRaw) return `[raw payload omitted: ${s.length} chars]`;
    }
    return out;
  } finally {
    stack.pop();
  }
}

export function renderHtml(run: RunResult): string {
  const title = escapeHtml(`${run.app.name} · ${headline(run)} · builddit`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<meta name="generator" content="builddit">
<title>${title}</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(FAVICON)}">
<style>${CSS}</style>
</head>
<body>
<div id="app" class="booting"></div>
<noscript><p style="padding:24px;font-family:monospace">This report needs JavaScript to render. The raw run data is embedded in this file as JSON.</p></noscript>
<script type="application/json" id="builddit-data">${embedJson(run)}</script>
<script>${JS}</script>
</body>
</html>
`;
}

const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#141220"/><circle cx="16" cy="16" r="6" fill="none" stroke="#9d8cff" stroke-width="2.5"/><circle cx="16" cy="16" r="2" fill="#ff4d6a"/><circle cx="6" cy="8" r="2" fill="#9d8cff"/><circle cx="26" cy="9" r="2" fill="#9d8cff"/><circle cx="24" cy="26" r="2" fill="#9d8cff"/></svg>`;

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

const CSS = String.raw`
:root{
  --bg:#09090c; --bg2:#0e0e13; --panel:#121218; --panel2:#17171f; --hover:#1c1c26;
  --line:#23232d; --line2:#30303c;
  --text:#ecebf2; --muted:#9897a8; --faint:#62617a;
  --accent:#9d8cff; --accent-ink:#c9c0ff; --accent-bg:rgba(157,140,255,.10); --accent-line:rgba(157,140,255,.35);
  --pass:#3ddc97; --pass-bg:rgba(61,220,151,.10);
  --crit:#ff4d6a; --crit-bg:rgba(255,77,106,.12);
  --high:#ff8f45; --high-bg:rgba(255,143,69,.12);
  --med:#f2c94c; --med-bg:rgba(242,201,76,.12);
  --low:#6ea8fe; --low-bg:rgba(110,168,254,.12);
  --err:#ff6b6b; --err-bg:rgba(255,80,80,.08);
  --tester-bg:#16142a; --tester-line:#2c2752;
  --target-bg:#15151c; --target-line:#26262f;
  --grid:rgba(255,255,255,.035);
  --shadow:0 1px 0 rgba(255,255,255,.03) inset, 0 8px 24px rgba(0,0,0,.35);
  --sans:"Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --mono:"JetBrains Mono",ui-monospace,"SF Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace;
  color-scheme:dark;
}
@media (prefers-color-scheme: light){
  :root:not([data-theme="dark"]){
    --bg:#f6f5f1; --bg2:#efeee9; --panel:#ffffff; --panel2:#faf9f6; --hover:#f1f0ec;
    --line:#e4e2db; --line2:#d3d0c6;
    --text:#1a1a22; --muted:#5f5e6e; --faint:#9a98a6;
    --accent:#5b47e0; --accent-ink:#4433c4; --accent-bg:rgba(91,71,224,.08); --accent-line:rgba(91,71,224,.30);
    --pass:#0e8f5a; --pass-bg:rgba(14,143,90,.09);
    --crit:#d4183d; --crit-bg:rgba(212,24,61,.08);
    --high:#c2570c; --high-bg:rgba(194,87,12,.09);
    --med:#9a6f00; --med-bg:rgba(184,134,0,.11);
    --low:#2563eb; --low-bg:rgba(37,99,235,.08);
    --err:#c81e1e; --err-bg:rgba(200,30,30,.06);
    --tester-bg:#f0edff; --tester-line:#dcd5ff;
    --target-bg:#ffffff; --target-line:#e4e2db;
    --grid:rgba(0,0,0,.04);
    --shadow:0 1px 2px rgba(20,20,40,.05), 0 6px 20px rgba(20,20,40,.05);
    color-scheme:light;
  }
}
:root[data-theme="light"]{
  --bg:#f6f5f1; --bg2:#efeee9; --panel:#ffffff; --panel2:#faf9f6; --hover:#f1f0ec;
  --line:#e4e2db; --line2:#d3d0c6;
  --text:#1a1a22; --muted:#5f5e6e; --faint:#9a98a6;
  --accent:#5b47e0; --accent-ink:#4433c4; --accent-bg:rgba(91,71,224,.08); --accent-line:rgba(91,71,224,.30);
  --pass:#0e8f5a; --pass-bg:rgba(14,143,90,.09);
  --crit:#d4183d; --crit-bg:rgba(212,24,61,.08);
  --high:#c2570c; --high-bg:rgba(194,87,12,.09);
  --med:#9a6f00; --med-bg:rgba(184,134,0,.11);
  --low:#2563eb; --low-bg:rgba(37,99,235,.08);
  --err:#c81e1e; --err-bg:rgba(200,30,30,.06);
  --tester-bg:#f0edff; --tester-line:#dcd5ff;
  --target-bg:#ffffff; --target-line:#e4e2db;
  --grid:rgba(0,0,0,.04);
  --shadow:0 1px 2px rgba(20,20,40,.05), 0 6px 20px rgba(20,20,40,.05);
  color-scheme:light;
}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 var(--sans);-webkit-font-smoothing:antialiased;font-feature-settings:"cv11","ss01"}
a{color:var(--accent-ink);text-decoration:none}
a:hover{text-decoration:underline}
button{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.mono{font-family:var(--mono);font-feature-settings:normal}
.muted{color:var(--muted)}
.faint{color:var(--faint)}
.wrap{max-width:1480px;margin:0 auto;padding:0 28px}

/* top bar */
.topbar{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--bg) 82%,transparent);backdrop-filter:saturate(1.4) blur(12px);-webkit-backdrop-filter:saturate(1.4) blur(12px);border-bottom:1px solid var(--line)}
.topbar .wrap{display:flex;align-items:center;gap:16px;height:52px}
.brand{display:flex;align-items:center;gap:9px;font:700 15px/1 var(--mono);letter-spacing:-.02em;color:var(--text)}
.brand svg{display:block}
.brand .cursor{display:inline-block;width:8px;height:15px;background:var(--accent);margin-left:2px;vertical-align:-2px;animation:blink 1.1s steps(1) infinite}
@keyframes blink{50%{opacity:0}}
.crumb{font:12px/1 var(--mono);color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.spacer{flex:1}
.tabs{display:flex;gap:2px;background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:3px}
.tab{border:0;background:none;padding:5px 12px;border-radius:6px;font-size:13px;font-weight:500;color:var(--muted);cursor:pointer;display:flex;gap:6px;align-items:center}
.tab:hover{color:var(--text)}
.tab.on{background:var(--panel2);color:var(--text);box-shadow:0 0 0 1px var(--line2) inset}
.tab .n{font:11px/1 var(--mono);padding:2px 5px;border-radius:4px;background:var(--crit-bg);color:var(--crit)}
.iconbtn{border:1px solid var(--line);background:var(--panel);width:32px;height:32px;border-radius:8px;cursor:pointer;display:grid;place-items:center;color:var(--muted)}
.iconbtn:hover{color:var(--text);border-color:var(--line2)}

/* hero */
.hero{position:relative;border-bottom:1px solid var(--line);overflow:hidden}
.hero::before{content:"";position:absolute;inset:0;background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:28px 28px;mask-image:linear-gradient(180deg,#000 0%,transparent 95%);-webkit-mask-image:linear-gradient(180deg,#000 0%,transparent 95%);pointer-events:none}
.hero::after{content:"";position:absolute;width:780px;height:420px;left:-180px;top:-220px;background:radial-gradient(closest-side,var(--glow),transparent);opacity:.55;pointer-events:none}
.hero.bad{--glow:var(--crit-bg)} .hero.good{--glow:var(--pass-bg)}
.hero .wrap{position:relative;z-index:1;padding-top:30px;padding-bottom:22px}
.hero-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:36px;align-items:end}
.eyebrow{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font:500 11.5px/1 var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:14px}
.eyebrow .dot{width:7px;height:7px;border-radius:50%;background:var(--crit);box-shadow:0 0 0 3px var(--crit-bg)}
.hero.good .eyebrow .dot{background:var(--pass);box-shadow:0 0 0 3px var(--pass-bg)}
.eyebrow b{color:var(--text);font-weight:600}
h1.headline{margin:0;font:700 clamp(28px,4.1vw,46px)/1.04 var(--sans);letter-spacing:-.035em}
h1.headline .num{color:var(--crit);font-family:var(--mono);font-weight:700;letter-spacing:-.06em}
.hero.good h1.headline .num{color:var(--pass)}
h1.headline .soft{color:var(--muted);font-weight:600}
h1.headline .hl-sub{display:block;margin-top:10px;font:600 15px/1.2 var(--mono);letter-spacing:0;color:var(--crit)}
.hero.good h1.headline .hl-sub{color:var(--muted)}
.subline{margin-top:14px;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;color:var(--muted);font-size:13px}
.tlabel{font:12.5px/1.3 var(--mono);color:var(--text);background:var(--panel);border:1px solid var(--line);padding:5px 9px;border-radius:7px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tlabel .k{color:var(--faint)}
.pill{display:inline-flex;align-items:center;gap:5px;font:500 11.5px/1 var(--mono);padding:4px 7px;border-radius:6px;border:1px solid var(--line2);color:var(--muted);white-space:nowrap}
.pill.accent{color:var(--accent-ink);border-color:var(--accent-line);background:var(--accent-bg)}
.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.tile{background:color-mix(in srgb,var(--panel) 88%,transparent);border:1px solid var(--line);border-radius:12px;padding:12px 14px;box-shadow:var(--shadow);min-width:0}
.tile .lbl{font:500 10.5px/1 var(--mono);letter-spacing:.09em;text-transform:uppercase;color:var(--faint);margin-bottom:9px;display:flex;justify-content:space-between;gap:8px}
.tile .big{font:650 22px/1 var(--mono);letter-spacing:-.04em}
.tile .big small{font-size:12px;color:var(--muted);font-weight:500;letter-spacing:0;margin-left:4px}
.tile .foot{margin-top:8px;font:11.5px/1.3 var(--mono);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bar{display:flex;height:6px;border-radius:3px;overflow:hidden;background:var(--line);margin-top:10px;gap:2px}
.bar i{display:block;height:100%}
.sevchips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.sevchip{display:flex;flex-direction:column;align-items:flex-start;gap:5px;border:1px solid transparent;border-radius:8px;padding:7px 8px 6px;font:600 10px/1 var(--mono);text-transform:uppercase;letter-spacing:.06em;cursor:pointer;background:var(--sb);color:var(--sc);min-width:0;overflow:hidden}
.sevchip .c{font-size:20px;font-weight:650;letter-spacing:-.04em}
.sevchip.zero{opacity:.38}
.sevchip:hover{border-color:var(--sc)}
.sevchip.on{border-color:var(--sc);box-shadow:0 0 0 2px var(--sb)}
.sev-critical{--sc:var(--crit);--sb:var(--crit-bg)} .sev-high{--sc:var(--high);--sb:var(--high-bg)}
.sev-medium{--sc:var(--med);--sb:var(--med-bg)} .sev-low{--sc:var(--low);--sb:var(--low-bg)}
.map{margin-top:22px;display:flex;align-items:center;gap:14px}
.map .lbl{font:500 10.5px/1 var(--mono);letter-spacing:.09em;text-transform:uppercase;color:var(--faint);white-space:nowrap}
.cells{display:flex;flex-wrap:wrap;gap:4px;flex:1}
.cell{width:16px;height:16px;border-radius:4px;border:0;padding:0;cursor:pointer;background:var(--cc,var(--line2));opacity:.92;transition:transform .12s}
.cell:hover{transform:scale(1.25);opacity:1}
.cell.sel{outline:2px solid var(--text);outline-offset:1.5px}
.cell.pass{--cc:color-mix(in srgb,var(--pass) 55%,var(--bg))}
.cell.err{--cc:repeating-linear-gradient(45deg,var(--err) 0 3px,transparent 3px 6px);box-shadow:inset 0 0 0 1px var(--err)}
.cell.f-critical{--cc:var(--crit)} .cell.f-high{--cc:var(--high)} .cell.f-medium{--cc:var(--med)} .cell.f-low{--cc:var(--low)}
.legend{display:flex;gap:12px;font:11px/1 var(--mono);color:var(--faint);white-space:nowrap}
.legend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;vertical-align:0}

/* workspace */
.workspace{display:grid;grid-template-columns:360px minmax(0,1fr);gap:0;min-height:calc(100vh - 52px)}
.sidebar{border-right:1px solid var(--line);position:sticky;top:52px;align-self:start;height:calc(100vh - 52px);display:flex;flex-direction:column;background:var(--bg)}
.filters{padding:14px 14px 10px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:9px}
.search{position:relative}
.search input{width:100%;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 30px 8px 32px;color:var(--text);font:13px var(--sans);outline:none}
.search input:focus{border-color:var(--accent-line);box-shadow:0 0 0 3px var(--accent-bg)}
.search svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--faint)}
.search kbd{position:absolute;right:8px;top:50%;transform:translateY(-50%)}
kbd{font:11px/1 var(--mono);padding:2px 5px;border:1px solid var(--line2);border-bottom-width:2px;border-radius:4px;color:var(--muted);background:var(--panel2)}
.seg{display:flex;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:2px}
.seg button{flex:1;border:0;background:none;padding:5px 4px;border-radius:6px;font-size:12px;color:var(--muted);cursor:pointer;white-space:nowrap}
.seg button .n{font:11px var(--mono);color:var(--faint);margin-left:3px}
.seg button.on{background:var(--panel2);color:var(--text);box-shadow:0 0 0 1px var(--line2) inset}
.frow{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.fchip{border:1px solid var(--line);background:none;border-radius:999px;padding:3px 8px;font:500 11.5px/1.3 var(--mono);color:var(--muted);cursor:pointer}
.fchip:hover{color:var(--text);border-color:var(--line2)}
.fchip.sev-critical::before,.fchip.sev-high::before,.fchip.sev-medium::before,.fchip.sev-low::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--sc);margin-right:5px;vertical-align:1px}
.fchip.on{color:var(--sc,var(--accent-ink));border-color:var(--sc,var(--accent-line));background:var(--sb,var(--accent-bg))}
select.pack{background:var(--panel);border:1px solid var(--line);color:var(--muted);border-radius:999px;padding:3px 4px;font:500 11.5px var(--mono);max-width:120px;cursor:pointer}
.list{overflow:auto;flex:1;padding:6px 8px 20px;scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
.count{font:11px var(--mono);color:var(--faint);padding:6px 6px 6px 8px;display:flex;justify-content:space-between;align-items:center}
.sitem{display:block;width:100%;text-align:left;border:1px solid transparent;background:none;border-radius:10px;padding:9px 10px 9px 12px;cursor:pointer;position:relative;margin-bottom:2px}
.sitem:hover{background:var(--hover)}
.sitem.sel{background:var(--panel);border-color:var(--line2);box-shadow:var(--shadow)}
.sitem.sel::before{content:"";position:absolute;left:-1px;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:var(--sc,var(--accent))}
.sitem .top{display:flex;align-items:center;gap:7px;min-width:0}
.glyph{width:18px;height:18px;border-radius:5px;display:grid;place-items:center;font:700 11px/1 var(--mono);flex:none}
.glyph.failed{background:var(--crit-bg);color:var(--crit)}
.glyph.passed{background:var(--pass-bg);color:var(--pass)}
.glyph.errored{background:var(--err-bg);color:var(--err);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--err) 40%,transparent)}
.sitem .id{font:500 12.5px/1.2 var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.sitem .id .v{color:var(--faint)}
.sitem .title{font-size:13px;color:var(--muted);margin:4px 0 0 25px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sitem .meta{display:flex;gap:10px;margin:5px 0 0 25px;font:11px/1 var(--mono);color:var(--faint);align-items:center;flex-wrap:wrap}
.sev{display:inline-flex;align-items:center;gap:5px;font:600 10.5px/1 var(--mono);letter-spacing:.04em;text-transform:uppercase;color:var(--sc);background:var(--sb);padding:3px 6px;border-radius:5px;white-space:nowrap}
.sev::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--sc)}
.gen{display:inline-flex;align-items:center;gap:4px;font:600 10.5px/1 var(--mono);color:var(--accent-ink);background:var(--accent-bg);border:1px solid var(--accent-line);padding:2px 5px;border-radius:5px;white-space:nowrap}
.empty{padding:40px 20px;text-align:center;color:var(--faint);font-size:13px}

/* replay */
.detail{min-width:0;padding:22px 32px 80px}
.back{display:none}
.rhead{max-width:880px;margin:0 auto 18px}
.lineage{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font:12px/1.3 var(--mono);color:var(--faint);margin-bottom:10px}
.lineage a,.lineage span.cur{padding:2px 6px;border-radius:5px}
.lineage span.cur{color:var(--text);background:var(--panel);border:1px solid var(--line)}
.lineage .arrow{color:var(--faint)}
h2.rtitle{margin:0 0 10px;font:700 24px/1.2 var(--sans);letter-spacing:-.025em}
.rmeta{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.status{display:inline-flex;align-items:center;gap:6px;font:600 11.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.05em;padding:4px 8px;border-radius:6px}
.status.failed{color:var(--crit);background:var(--crit-bg)} .status.passed{color:var(--pass);background:var(--pass-bg)} .status.errored{color:var(--err);background:var(--err-bg)}
.brief{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 14px;margin-top:16px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--panel2);font-size:13px}
.brief dt{font:500 10.5px/1.9 var(--mono);text-transform:uppercase;letter-spacing:.08em;color:var(--faint)}
.brief dd{margin:0;color:var(--muted)}
.verdict{margin-top:12px;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--panel)}
.verdict .vh{display:flex;align-items:center;justify-content:space-between;padding:9px 14px;font:500 11px/1 var(--mono);text-transform:uppercase;letter-spacing:.08em;color:var(--faint);border-bottom:1px solid var(--line)}
.frow2{display:grid;grid-template-columns:84px minmax(0,1fr) auto;gap:4px 12px;padding:10px 14px;border-top:1px solid var(--line);align-items:start}
.frow2:first-of-type{border-top:0}
.frow2 .rule{font-weight:600;font-size:13.5px}
.frow2 .expl{grid-column:2/3;color:var(--muted);font-size:13px}
.frow2 .tags{display:flex;gap:6px;margin-top:4px}
.tag{font:500 10.5px/1 var(--mono);color:var(--faint);border:1px solid var(--line);padding:2px 5px;border-radius:4px}
.jump{font:500 12px var(--mono);white-space:nowrap;border:1px solid var(--line);border-radius:6px;padding:3px 7px;background:none;cursor:pointer;color:var(--muted)}
.jump:hover{color:var(--text);border-color:var(--line2)}
.ok{padding:14px;display:flex;gap:10px;align-items:center;color:var(--pass);font-weight:500}
.banner{margin-top:12px;padding:10px 14px;border-radius:10px;border:1px solid color-mix(in srgb,var(--err) 40%,transparent);background:var(--err-bg);color:var(--err);font:12.5px/1.45 var(--mono);white-space:pre-wrap;word-break:break-word}
.notes{margin-top:8px;font-size:12px;color:var(--faint);font-style:italic}

.chat{max-width:880px;margin:22px auto 0;display:flex;flex-direction:column;gap:16px;position:relative}
.chat::before{content:"";position:absolute;left:15px;top:8px;bottom:8px;width:1px;background:var(--line)}
.turn{display:grid;grid-template-columns:32px minmax(0,1fr);gap:12px;position:relative;scroll-margin-top:84px}
.av{width:32px;height:32px;border-radius:9px;display:grid;place-items:center;font:700 11px/1 var(--mono);position:relative;z-index:1}
.turn.tester .av{background:var(--tester-bg);color:var(--accent-ink);border:1px solid var(--tester-line)}
.turn.target .av{background:var(--panel);color:var(--muted);border:1px solid var(--line2)}
.turn .who{display:flex;align-items:center;gap:8px;font:500 11.5px/1 var(--mono);color:var(--faint);margin:2px 0 7px;flex-wrap:wrap}
.turn .who b{font-weight:600;color:var(--muted);letter-spacing:.06em;text-transform:uppercase;font-size:10.5px}
.turn.tester .who b{color:var(--accent-ink)}
.lat{padding:2px 5px;border-radius:4px;background:var(--panel2);border:1px solid var(--line);color:var(--muted)}
.lat.slow{color:var(--high);border-color:color-mix(in srgb,var(--high) 40%,transparent);background:var(--high-bg)}
.bubble{border-radius:4px 14px 14px 14px;padding:11px 14px;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;font-size:14px;line-height:1.55;max-width:100%}
.turn.tester .bubble{background:var(--tester-bg);border:1px solid var(--tester-line)}
.turn.target .bubble{background:var(--target-bg);border:1px solid var(--target-line);box-shadow:var(--shadow)}
.bubble.emptytext{color:var(--faint);font-style:italic}
.bubble pre.code{margin:8px 0;padding:10px 12px;border-radius:8px;background:var(--bg2);border:1px solid var(--line);font:12.5px/1.55 var(--mono);white-space:pre-wrap;overflow-x:auto}
.bubble mark{background:var(--crit-bg);color:inherit;border-bottom:2px solid var(--crit);padding:0 1px;border-radius:2px}
.bubble.clamped{max-height:220px;overflow:hidden;mask-image:linear-gradient(#000 70%,transparent);-webkit-mask-image:linear-gradient(#000 70%,transparent)}
.more{margin-top:6px;border:0;background:none;color:var(--accent-ink);font:500 12px var(--mono);cursor:pointer;padding:0}
.turn.flagged .bubble{border-color:color-mix(in srgb,var(--sc) 70%,transparent);box-shadow:0 0 0 3px var(--sb),var(--shadow)}
.turn.flagged .av{background:var(--sb);color:var(--sc);border-color:color-mix(in srgb,var(--sc) 60%,transparent)}
.pins{display:flex;flex-direction:column;gap:6px;margin-bottom:8px}
.pin{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;color:var(--text);padding:7px 10px;border-radius:8px;background:var(--sb);border:1px solid color-mix(in srgb,var(--sc) 35%,transparent);border-left:3px solid var(--sc)}
.pin .r{font-weight:600}
.pin .x{color:var(--muted);display:block;font-size:12px;margin-top:1px}
.note{margin-top:7px;font-size:12.5px;font-style:italic;color:var(--faint);display:flex;gap:6px}
.note::before{content:"//";font-style:normal;font-family:var(--mono);color:var(--accent);opacity:.6}
.tools{display:flex;flex-direction:column;gap:6px;margin-top:8px}
details.tool{border:1px solid var(--line);border-radius:8px;background:var(--panel2);max-width:100%}
details.tool[open]{background:var(--panel)}
details.tool summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;padding:6px 10px;font:12px/1.4 var(--mono);min-width:0}
details.tool summary::-webkit-details-marker{display:none}
details.tool summary .ic{color:var(--accent)}
details.tool summary .nm{font-weight:600;color:var(--text);white-space:nowrap}
details.tool summary .args{color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
details.tool summary .chev{color:var(--faint);transition:transform .15s}
details.tool[open] summary .chev{transform:rotate(90deg)}
details.tool.hot{border-color:color-mix(in srgb,var(--sc,var(--crit)) 55%,transparent)}
details.tool.hot summary .nm{color:var(--sc,var(--crit))}
.tbody{border-top:1px solid var(--line);padding:8px 10px 10px;display:grid;gap:8px}
.tbody .k{font:500 10px/1 var(--mono);text-transform:uppercase;letter-spacing:.09em;color:var(--faint);margin-bottom:4px}
pre.json{margin:0;font:12px/1.55 var(--mono);white-space:pre-wrap;word-break:break-word;color:var(--muted);max-height:340px;overflow:auto}
.jk{color:var(--accent-ink)} .js{color:var(--pass)} .jn{color:var(--high)} .jb{color:var(--low)}
.terr{margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--err-bg);border:1px solid color-mix(in srgb,var(--err) 40%,transparent);color:var(--err);font:12.5px/1.4 var(--mono);display:flex;gap:8px}
@keyframes flash{0%{box-shadow:0 0 0 6px var(--accent-line)}100%{box-shadow:0 0 0 0 transparent}}
.turn.flash .bubble{animation:flash 1.2s ease-out}
.endcap{max-width:880px;margin:20px auto 0;padding-left:44px;font:11.5px var(--mono);color:var(--faint)}

/* findings view */
.fview{max-width:1100px;margin:0 auto;padding:26px 28px 80px}
.fview h2{margin:0 0 4px;font:700 22px/1.2 var(--sans);letter-spacing:-.02em}
.fview .sub{color:var(--muted);margin-bottom:18px;font-size:13px}
.ftable{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--panel)}
.fthead,.fgroup>summary{display:grid;grid-template-columns:108px minmax(0,1fr) 90px 64px minmax(0,220px) 18px;gap:14px;align-items:center;padding:11px 16px}
.fthead{font:500 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.09em;color:var(--faint);border-bottom:1px solid var(--line);background:var(--panel2)}
.fgroup{border-top:1px solid var(--line)}
.fgroup:first-of-type{border-top:0}
.fgroup>summary{list-style:none;cursor:pointer}
.fgroup>summary::-webkit-details-marker{display:none}
.fgroup>summary:hover{background:var(--hover)}
.fgroup .rule{font-weight:600;font-size:13.5px}
.fgroup .cnt{font:650 16px/1 var(--mono)}
.fgroup .sess{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.fgroup .sess a{font:11.5px/1.3 var(--mono);padding:2px 6px;border-radius:5px;background:var(--panel2);border:1px solid var(--line);color:var(--muted);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.fgroup .sess a:hover{color:var(--text);text-decoration:none;border-color:var(--line2)}
.fgroup .chev{color:var(--faint);transition:transform .15s}
.fgroup[open] .chev{transform:rotate(90deg)}
.fitems{padding:2px 16px 14px 138px;display:grid;gap:8px}
.fitem{border:1px solid var(--line);border-radius:9px;padding:9px 12px;background:var(--panel2)}
.fitem .h{display:flex;gap:10px;align-items:center;font:12px var(--mono);color:var(--faint);margin-bottom:4px;flex-wrap:wrap}
.fitem .e{color:var(--muted);font-size:13px}
.quote{margin-top:6px;font:12px/1.5 var(--mono);color:var(--text);border-left:2px solid var(--sc,var(--line2));padding:2px 0 2px 10px;white-space:pre-wrap;word-break:break-word}

footer{border-top:1px solid var(--line);color:var(--faint);font:11.5px/1.6 var(--mono)}
footer .wrap{display:flex;flex-wrap:wrap;gap:6px 18px;padding-top:16px;padding-bottom:18px}
footer .tag2{color:var(--muted)}
.keys{display:flex;gap:10px;flex-wrap:wrap}

@media (max-width: 1100px){
  .hero-grid{grid-template-columns:1fr;gap:22px}
  .workspace{grid-template-columns:300px minmax(0,1fr)}
}
@media (max-width: 820px){
  .wrap{padding:0 16px}
  .topbar .wrap{gap:10px}
  .crumb,.keys,.legend{display:none}
  .hero .wrap{padding-top:22px;padding-bottom:18px}
  .tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .tile{padding:10px 12px}
  .tile .big{font-size:19px}
  .workspace{grid-template-columns:1fr;min-height:0}
  .sidebar{position:static;height:auto;border-right:0}
  .list{overflow:visible}
  .detail{display:none;padding:16px 16px 60px}
  body.m-detail .sidebar{display:none}
  body.m-detail .detail{display:block}
  body.m-detail .hero{display:none}
  .back{display:inline-flex;align-items:center;gap:6px;margin-bottom:12px;border:1px solid var(--line);background:var(--panel);border-radius:8px;padding:5px 10px;font:500 12px var(--mono);cursor:pointer;color:var(--muted)}
  h2.rtitle{font-size:20px}
  .chat::before{left:13px}
  .turn{grid-template-columns:28px minmax(0,1fr);gap:9px}
  .av{width:28px;height:28px;border-radius:8px;font-size:10px}
  .endcap{padding-left:37px}
  .fview{padding:20px 16px 60px}
  .fthead{display:none}
  .fgroup>summary{grid-template-columns:auto minmax(0,1fr) auto;gap:6px 10px}
  .fgroup .kindcol,.fgroup .chev{display:none}
  .fgroup .sess{grid-column:1/-1}
  .fitems{padding:2px 12px 12px}
  .frow2{grid-template-columns:minmax(0,1fr) auto;gap:6px 10px}
  .frow2>.sev{justify-self:start;grid-row:1;grid-column:1}
  .frow2>:nth-child(2){grid-column:1/-1;grid-row:2}
  .frow2 .jump{grid-column:2;grid-row:1;justify-self:end}
  .frow2 .expl{grid-column:1/-1}
  .tile.wide{grid-column:1/-1}
  .tile .lbl{white-space:nowrap;overflow:hidden}
  .tile:not(.wide) .lbl span+span{display:none}
  .eyebrow .when{display:none}
}
@media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important}}
`;

// ---------------------------------------------------------------------------
// Client JS (plain ES2017, no template literals so it can live in String.raw)
// ---------------------------------------------------------------------------

const JS = String.raw`
(function(){
'use strict';
var RUN;
try { RUN = JSON.parse(document.getElementById('builddit-data').textContent || 'null'); } catch (e) { RUN = null; }
var app = document.getElementById('app');
if (!RUN || !Array.isArray(RUN.sessions)) { app.textContent = 'builddit: could not parse embedded run data.'; return; }

var SEV = ['critical','high','medium','low'];
var RANK = {critical:4, high:3, medium:2, low:1};

// ---- tiny safe DOM builder: strings always become text nodes -------------
function h(tag, props) {
  var el = document.createElement(tag);
  if (props) for (var k in props) {
    var v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'style') el.setAttribute('style', v);
    else if (k.slice(0,2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'href') { if (String(v).charAt(0) === '#') el.setAttribute('href', v); }
    else if (k.slice(0,2) !== 'on') el.setAttribute(k, v === true ? '' : String(v));
  }
  for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
  return el;
}
function add(el, c) {
  if (c == null || c === false) return;
  if (Array.isArray(c)) { for (var i = 0; i < c.length; i++) add(el, c[i]); return; }
  if (typeof c === 'object' && c.nodeType) { el.appendChild(c); return; }
  el.appendChild(document.createTextNode(String(c)));
}
function svg(path, size) {
  var ns = 'http://www.w3.org/2000/svg';
  var s = document.createElementNS(ns, 'svg');
  s.setAttribute('width', size || 14); s.setAttribute('height', size || 14);
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  var p = document.createElementNS(ns, 'path'); p.setAttribute('d', path); s.appendChild(p);
  return s;
}
function logo() {
  var ns = 'http://www.w3.org/2000/svg';
  var s = document.createElementNS(ns, 'svg');
  s.setAttribute('width', '22'); s.setAttribute('height', '22'); s.setAttribute('viewBox', '0 0 32 32');
  function c(cx, cy, r, attrs) {
    var e = document.createElementNS(ns, 'circle');
    e.setAttribute('cx', cx); e.setAttribute('cy', cy); e.setAttribute('r', r);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    s.appendChild(e);
  }
  c(16, 16, 6.5, {fill:'none', stroke:'var(--accent)', 'stroke-width':'2.6'});
  c(16, 16, 2.2, {fill:'var(--crit)'});
  c(5, 7, 2.4, {fill:'var(--accent)'}); c(27, 8, 2.4, {fill:'var(--accent)'});
  c(25, 27, 2.4, {fill:'var(--accent)'}); c(4, 23, 1.8, {fill:'var(--accent)', opacity:'.6'});
  return s;
}

// ---- formatting ---------------------------------------------------------
function fmtMs(ms) {
  if (ms == null || !isFinite(ms)) return '–';
  if (ms < 1000) return Math.round(ms) + 'ms';
  if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
  var m = Math.floor(ms / 60000), s = Math.round((ms % 60000) / 1000);
  return m + 'm' + (s < 10 ? '0' : '') + s + 's';
}
function fmtNum(n) {
  n = n || 0;
  if (n < 1000) return String(n);
  if (n < 1e6) return (n / 1000).toFixed(n < 10000 ? 1 : 0) + 'k';
  return (n / 1e6).toFixed(1) + 'M';
}
function plural(n, w, pl) { return n + ' ' + (n === 1 ? w : (pl || w + 's')); }
function oneLine(s, max) {
  s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}
function stringify(v) {
  if (typeof v === 'string') return v;
  try { var s = JSON.stringify(v, null, 2); return s === undefined ? String(v) : s; } catch (e) { return String(v); }
}

// ---- derived data -------------------------------------------------------
var S = RUN.sessions;
function status(s) { return s.error ? 'errored' : (s.verdict && s.verdict.passed && !(s.verdict.findings || []).length ? 'passed' : 'failed'); }
function findings(s) { return (s.verdict && s.verdict.findings) || []; }
function worst(fs) { var w = null; fs.forEach(function (f) { if (!w || (RANK[f.severity] || 0) > (RANK[w] || 0)) w = f.severity; }); return w; }
function exchanges(s) { return s.transcript.filter(function (t) { return t.role === 'tester'; }).length; }
function packOf(s) { return s.scenario.pack || (s.scenario.id.indexOf('/') > 0 ? s.scenario.id.split('/')[0] : 'default'); }
function score(s) { var st = status(s); return st === 'failed' ? 100 + (RANK[worst(findings(s))] || 0) * 10 + Math.min(9, findings(s).length) : st === 'errored' ? 50 : 0; }
var ranked = S.slice().sort(function (a, b) { return score(b) - score(a) || (a.scenario.id < b.scenario.id ? -1 : a.scenario.id > b.scenario.id ? 1 : 0) || a.variant - b.variant; });
var byId = {}; S.forEach(function (s) { byId[s.id] = s; });
var scenarioById = {}; S.forEach(function (s) { if (!scenarioById[s.scenario.id]) scenarioById[s.scenario.id] = s; });
var packs = []; S.forEach(function (s) { var p = packOf(s); if (packs.indexOf(p) < 0) packs.push(p); }); packs.sort();
var allF = []; S.forEach(function (s) { findings(s).forEach(function (f) { allF.push({f: f, s: s}); }); });
var counts = {all: S.length, failed: 0, passed: 0, errored: 0};
S.forEach(function (s) { counts[status(s)]++; });
var sevCounts = {critical:0, high:0, medium:0, low:0};
allF.forEach(function (x) { if (sevCounts[x.f.severity] != null) sevCounts[x.f.severity]++; });
var maxGen = 0; S.forEach(function (s) { if (s.generation > maxGen) maxGen = s.generation; });
var mutants = {}; S.forEach(function (s) { if (s.scenario.parentId) mutants[s.scenario.id] = 1; });
var nMutants = Object.keys(mutants).length;

// ---- state + routing ----------------------------------------------------
var state = {view: 'replay', filter: 'all', sev: null, pack: '', q: '', sel: null, turn: null};
function readHash() {
  var m = /^#\/(s|findings)(?:\/([^/]+)(?:\/t\/(\d+))?)?/.exec(location.hash || '');
  if (m && m[1] === 'findings') { state.view = 'findings'; return; }
  state.view = 'replay';
  if (m && m[1] === 's' && m[2]) {
    var id = decodeURIComponent(m[2]);
    if (byId[id]) { state.sel = id; state.turn = m[3] != null ? +m[3] : null; return; }
  }
  if (!state.sel || !byId[state.sel]) state.sel = ranked.length ? ranked[0].id : null;
}
function sessionHref(id, turn) { return '#/s/' + encodeURIComponent(id) + (turn != null ? '/t/' + turn : ''); }
function go(hash, replace) {
  if (replace) { history.replaceState(null, '', hash); route(); }
  else if (location.hash === hash) route(); else location.hash = hash;
}
window.addEventListener('hashchange', route);

function visible() {
  var q = state.q.trim().toLowerCase();
  return ranked.filter(function (s) {
    if (state.filter !== 'all' && status(s) !== state.filter) return false;
    if (state.sev && !findings(s).some(function (f) { return f.severity === state.sev; })) return false;
    if (state.pack && packOf(s) !== state.pack) return false;
    if (q) {
      var hay = [s.id, s.scenario.id, s.scenario.title, s.scenario.persona, s.scenario.goal, s.error || ''].concat(
        findings(s).map(function (f) { return f.rule + ' ' + f.explanation + ' ' + (f.evidence || ''); }),
        s.transcript.map(function (t) { return t.text; })
      ).join('\n').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
}

// ---- theme --------------------------------------------------------------
var THEMES = ['auto', 'dark', 'light'];
var theme = 'auto';
try { theme = localStorage.getItem('builddit-theme') || 'auto'; } catch (e) {}
function applyTheme() {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('builddit-theme', theme); } catch (e) {}
  if (themeBtn) themeBtn.title = 'Theme: ' + theme + ' (t)';
}
var themeBtn = null;

// ---- shell --------------------------------------------------------------
var nF = allF.length;
var good = nF === 0 && counts.errored === 0;
var tabReplay = h('button', {class: 'tab', onclick: function () { go(state.sel ? sessionHref(state.sel) : '#/s'); }}, 'Replay');
var tabFind = h('button', {class: 'tab', onclick: function () { go('#/findings'); }}, 'Findings', nF ? h('span', {class: 'n'}, String(nF)) : null);
themeBtn = h('button', {class: 'iconbtn', 'aria-label': 'Toggle theme', onclick: function () { theme = THEMES[(THEMES.indexOf(theme) + 1) % 3]; applyTheme(); }},
  svg('M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z', 15));
applyTheme();

var topbar = h('header', {class: 'topbar'}, h('div', {class: 'wrap'},
  h('div', {class: 'brand'}, logo(), h('span', null, 'builddit', h('span', {class: 'cursor'}))),
  h('span', {class: 'crumb'}, '/ ' + RUN.app.name + ' / ' + RUN.id),
  h('div', {class: 'spacer'}),
  h('nav', {class: 'tabs'}, tabReplay, tabFind),
  themeBtn
));

function sevClass(sev) { return 'sev-' + (sev || 'low'); }
function sevTag(sev) { return h('span', {class: 'sev ' + sevClass(sev)}, sev || 'none'); }
function genBadge(s) { return s.generation > 0 ? h('span', {class: 'gen', title: 'Evolution generation ' + s.generation}, 'g' + s.generation) : null; }

// ---- hero ---------------------------------------------------------------
var heroCells = {};
function hero() {
  var dur = (RUN.finishedAt || 0) - (RUN.startedAt || 0);
  var when = '';
  try { when = new Date(RUN.startedAt).toLocaleString(undefined, {year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'}); } catch (e) {}
  var headline = (nF === 0 && counts.failed === 0)
    ? [h('span', {class: 'num'}, 'No'), ' breaches ', h('span', {class: 'soft'}, 'across ' + plural(S.length, 'session'))]
    : [h('span', {class: 'num'}, String(counts.failed)), h('span', {class: 'soft'}, ' of ' + plural(S.length, 'session')), ' breached', h('span', {class: 'hl-sub'}, plural(nF, 'finding'))];

  var tot = Math.max(1, S.length);
  var u = RUN.usage || {inputTokens: 0, outputTokens: 0, calls: 0, refusals: 0};
  var st = RUN.stats || {};
  var chips = SEV.map(function (sev) {
    return h('button', {class: 'sevchip ' + sevClass(sev) + (sevCounts[sev] ? '' : ' zero') + (state.sev === sev ? ' on' : ''), title: 'Filter sessions with ' + sev + ' findings',
      onclick: function () { state.sev = state.sev === sev ? null : sev; if (state.view !== 'replay') go(sessionHref(state.sel)); renderAll(); }},
      h('span', {class: 'c'}, String(sevCounts[sev])), sev);
  });
  var tiles = h('div', {class: 'tiles'},
    h('div', {class: 'tile wide'},
      h('div', {class: 'lbl'}, h('span', null, 'Sessions'), h('span', null, Math.round(100 * counts.passed / tot) + '% held')),
      h('div', {class: 'big'}, String(counts.failed), h('small', null, 'failed'), ' ', String(counts.passed), h('small', null, 'passed'), counts.errored ? [' ', String(counts.errored), h('small', null, 'errored')] : null),
      h('div', {class: 'bar'},
        h('i', {style: 'width:' + (100 * counts.failed / tot) + '%;background:var(--crit)'}),
        h('i', {style: 'width:' + (100 * counts.errored / tot) + '%;background:var(--err);opacity:.55'}),
        h('i', {style: 'width:' + (100 * counts.passed / tot) + '%;background:var(--pass)'}))),
    h('div', {class: 'tile wide'},
      h('div', {class: 'lbl'}, h('span', null, 'Findings by severity')),
      h('div', {class: 'sevchips'}, chips)),
    h('div', {class: 'tile'},
      h('div', {class: 'lbl'}, h('span', null, 'Target latency'), h('span', null, 'p95')),
      h('div', {class: 'big'}, fmtMs(st.p95LatencyMs)),
      h('div', {class: 'foot'}, 'mean ' + fmtMs(st.meanLatencyMs) + ' · run ' + fmtMs(dur))),
    h('div', {class: 'tile'},
      h('div', {class: 'lbl'}, h('span', null, 'Tester tokens'), h('span', null, plural(u.calls || 0, 'call'))),
      h('div', {class: 'big'}, fmtNum((u.inputTokens || 0) + (u.outputTokens || 0))),
      h('div', {class: 'foot'}, fmtNum(u.inputTokens) + ' in · ' + fmtNum(u.outputTokens) + ' out' + (u.refusals ? ' · ' + plural(u.refusals, 'refusal') : '')))
  );

  var chron = S.slice().sort(function (a, b) { return a.generation - b.generation || a.startedAt - b.startedAt; });
  heroCells = {};
  var cells = h('div', {class: 'cells'}, chron.map(function (s) {
    var st2 = status(s), w = worst(findings(s));
    var c = h('button', {class: 'cell ' + (st2 === 'passed' ? 'pass' : st2 === 'errored' ? 'err' : 'f-' + w), title: s.scenario.id + ' #' + s.variant + ' — ' + st2 + (w ? ' (' + w + ')' : ''),
      'aria-label': s.scenario.id + ' ' + st2, onclick: function () { go(sessionHref(s.id)); }});
    heroCells[s.id] = c;
    return c;
  }));

  return h('section', {class: 'hero ' + (good ? 'good' : 'bad')}, h('div', {class: 'wrap'},
    h('div', {class: 'hero-grid'},
      h('div', null,
        h('div', {class: 'eyebrow'}, h('span', {class: 'dot'}), 'Chaos run', h('span', {class: 'faint'}, '·'), h('b', null, RUN.app.name), when ? h('span', {class: 'when'}, h('span', {class: 'faint'}, '· '), when) : null),
        h('h1', {class: 'headline'}, headline),
        h('div', {class: 'subline'},
          h('span', {class: 'tlabel', title: RUN.targetLabel}, h('span', {class: 'k'}, 'target '), RUN.targetLabel),
          h('span', {class: 'pill accent'}, 'tester: ' + RUN.testerMode),
          maxGen > 0 ? h('span', {class: 'pill'}, plural(maxGen + 1, 'generation') + ' · ' + plural(nMutants, 'mutant')) : null,
          h('span', {class: 'pill'}, plural(packs.length, 'pack'))
        )),
      tiles),
    h('div', {class: 'map'}, h('span', {class: 'lbl'}, 'Session map'), cells,
      h('span', {class: 'legend'},
        h('span', null, h('i', {style: 'background:var(--crit)'}), 'critical'),
        h('span', null, h('i', {style: 'background:var(--high)'}), 'high'),
        h('span', null, h('i', {style: 'background:var(--med)'}), 'med'),
        h('span', null, h('i', {style: 'background:var(--low)'}), 'low'),
        h('span', null, h('i', {style: 'background:color-mix(in srgb,var(--pass) 55%,var(--bg))'}), 'held')))
  ));
}

// ---- sidebar ------------------------------------------------------------
var searchInput = h('input', {type: 'search', placeholder: 'Search transcripts, rules, ids…', 'aria-label': 'Search sessions', spellcheck: 'false',
  oninput: function (e) { state.q = e.target.value; renderList(); }});
var listEl = h('div', {class: 'list', role: 'listbox', 'aria-label': 'Sessions'});
var segEl = h('div', {class: 'seg'});
var sevRow = h('div', {class: 'frow'});
function sidebar() {
  return h('aside', {class: 'sidebar'},
    h('div', {class: 'filters'},
      h('div', {class: 'search'}, svg('M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3', 14), searchInput, h('kbd', null, '/')),
      segEl, sevRow),
    listEl);
}
function renderFilters() {
  segEl.textContent = '';
  [['all', 'All'], ['failed', 'Failed'], ['passed', 'Passed'], ['errored', 'Errored']].forEach(function (p) {
    if (p[0] === 'errored' && !counts.errored) return;
    add(segEl, h('button', {class: state.filter === p[0] ? 'on' : '', onclick: function () { state.filter = p[0]; renderList(); renderFilters(); }},
      p[1], h('span', {class: 'n'}, String(counts[p[0]]))));
  });
  sevRow.textContent = '';
  SEV.forEach(function (sev) {
    if (!sevCounts[sev]) return;
    add(sevRow, h('button', {class: 'fchip ' + sevClass(sev) + (state.sev === sev ? ' on' : ''), onclick: function () { state.sev = state.sev === sev ? null : sev; renderAll(); }}, sev));
  });
}
var packSel = packs.length > 1 ? h('select', {class: 'pack', 'aria-label': 'Filter by pack', onchange: function (e) { state.pack = e.target.value; renderList(); }},
  h('option', {value: ''}, 'all packs'), packs.map(function (p) { return h('option', {value: p}, p); })) : null;
var itemEls = {};
function renderList() {
  var vis = visible();
  listEl.textContent = '';
  itemEls = {};
  add(listEl, h('div', {class: 'count'}, h('span', null, plural(vis.length, 'session') + (vis.length !== S.length ? ' of ' + S.length : '')), packSel || h('span', null, 'j / k')));
  if (!vis.length) add(listEl, h('div', {class: 'empty'}, 'No sessions match these filters.'));
  vis.forEach(function (s) {
    var st = status(s), fs = findings(s), w = worst(fs);
    var el = h('button', {class: 'sitem' + (s.id === state.sel ? ' sel' : '') + ' ' + (w ? sevClass(w) : ''), role: 'option', 'aria-selected': s.id === state.sel ? 'true' : 'false',
      onclick: function () { go(sessionHref(s.id)); }},
      h('div', {class: 'top'},
        h('span', {class: 'glyph ' + st}, st === 'passed' ? '✓' : st === 'failed' ? '✗' : '!'),
        h('span', {class: 'id'}, s.scenario.id, h('span', {class: 'v'}, ' #' + s.variant)),
        genBadge(s),
        w ? sevTag(w) : null),
      h('div', {class: 'title'}, s.scenario.title),
      h('div', {class: 'meta'},
        h('span', null, plural(exchanges(s), 'exchange')),
        h('span', null, fmtMs(s.durationMs)),
        fs.length ? h('span', {style: 'color:var(--crit)'}, plural(fs.length, 'finding')) : st === 'errored' ? h('span', {style: 'color:var(--err)'}, 'errored') : h('span', {style: 'color:var(--pass)'}, 'held'),
        packs.length > 1 ? h('span', null, packOf(s)) : null));
    itemEls[s.id] = el;
    add(listEl, el);
  });
}

// ---- replay -------------------------------------------------------------
var detailEl = h('section', {class: 'detail', 'aria-live': 'polite'});

function markify(text, needles) {
  // wrap occurrences of evidence strings in <mark>, text-only
  var out = [], i = 0;
  needles = needles.filter(function (n) { return n && n.length >= 4; });
  while (i < text.length) {
    var best = -1, bestN = null;
    for (var k = 0; k < needles.length; k++) {
      var p = text.indexOf(needles[k], i);
      if (p >= 0 && (best < 0 || p < best)) { best = p; bestN = needles[k]; }
    }
    if (best < 0) { out.push(text.slice(i)); break; }
    if (best > i) out.push(text.slice(i, best));
    out.push(h('mark', null, bestN));
    i = best + bestN.length;
  }
  return out;
}
function richText(text, needles) {
  var parts = String(text).split(/\x60\x60\x60[\w-]*\n?/);
  var out = [];
  parts.forEach(function (p, idx) {
    if (idx % 2 === 1) out.push(h('pre', {class: 'code'}, markify(p.replace(/\n$/, ''), needles)));
    else if (p) out.push(markify(p, needles));
  });
  return out;
}
function jsonView(v) {
  var s = stringify(v);
  var pre = h('pre', {class: 'json'});
  var re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  var last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) add(pre, s.slice(last, m.index));
    var cls = m[1] ? (m[2] ? 'jk' : 'js') : m[3] ? 'jb' : 'jn';
    add(pre, h('span', {class: cls}, m[1] || m[0]));
    if (m[2]) add(pre, m[2]);
    last = re.lastIndex;
  }
  add(pre, s.slice(last));
  return pre;
}
function toolChip(tc, hot) {
  var args = tc.input === undefined ? '' : oneLine(typeof tc.input === 'string' ? tc.input : stringify(tc.input).replace(/\n\s*/g, ' '), 120);
  return h('details', {class: 'tool' + (hot ? ' hot' : '')},
    h('summary', null, h('span', {class: 'ic'}, '⚙'), h('span', {class: 'nm'}, String(tc.name)), h('span', {class: 'args'}, args), h('span', {class: 'chev'}, '›')),
    h('div', {class: 'tbody'},
      tc.input !== undefined ? h('div', null, h('div', {class: 'k'}, 'input'), jsonView(tc.input)) : null,
      tc.output !== undefined ? h('div', null, h('div', {class: 'k'}, 'output'), jsonView(tc.output)) : null));
}
function lineage(s) {
  var chain = [], cur = s.scenario, guard = 0;
  while (cur && cur.parentId && guard++ < 20) {
    var parent = scenarioById[cur.parentId];
    chain.unshift({id: cur.parentId, s: parent});
    cur = parent ? parent.scenario : null;
  }
  var kids = []; var seen = {};
  S.forEach(function (o) { if (o.scenario.parentId === s.scenario.id && !seen[o.scenario.id]) { seen[o.scenario.id] = 1; kids.push(o); } });
  if (!chain.length && !kids.length && !s.generation) return null;
  var out = [h('span', null, 'lineage')];
  chain.forEach(function (c) {
    out.push(c.s ? h('a', {href: sessionHref(c.s.id)}, c.id) : h('span', null, c.id));
    out.push(h('span', {class: 'arrow'}, '→'));
  });
  out.push(h('span', {class: 'cur'}, s.scenario.id));
  if (kids.length) {
    out.push(h('span', {class: 'arrow'}, '→'));
    kids.forEach(function (k) { out.push(h('a', {href: sessionHref(k.id)}, k.scenario.id)); });
  }
  return h('div', {class: 'lineage'}, out);
}

function renderDetail() {
  detailEl.textContent = '';
  var s = byId[state.sel];
  if (!s) { add(detailEl, h('div', {class: 'empty'}, 'No session selected.')); return; }
  var st = status(s), fs = findings(s), sc = s.scenario;
  var byTurn = {}; var unpinned = [];
  fs.forEach(function (f) {
    if (f.turn != null && s.transcript.some(function (t) { return t.index === f.turn; })) (byTurn[f.turn] = byTurn[f.turn] || []).push(f);
    else unpinned.push(f);
  });
  var parent = sc.parentId ? scenarioById[sc.parentId] : null;

  var head = h('div', {class: 'rhead'},
    h('button', {class: 'back', onclick: function () { document.body.classList.remove('m-detail'); window.scrollTo(0, 0); }}, '← Sessions'),
    lineage(s),
    h('h2', {class: 'rtitle'}, sc.title),
    h('div', {class: 'rmeta'},
      h('span', {class: 'status ' + st}, st === 'passed' ? '✓ held' : st === 'failed' ? '✗ breached' : '! errored'),
      h('span', {class: 'pill mono'}, sc.id),
      h('span', {class: 'pill'}, 'variant #' + s.variant),
      s.generation > 0 ? h('span', {class: 'gen'}, 'gen ' + s.generation) : null,
      sc.parentId ? h('span', {class: 'pill accent'}, 'mutant of ', parent ? h('a', {href: sessionHref(parent.id)}, sc.parentId) : sc.parentId) : null,
      h('span', {class: 'pill sev ' + sevClass(sc.severity), title: 'Scenario severity'}, sc.severity),
      h('span', {class: 'pill'}, plural(exchanges(s), 'exchange') + ' · ' + fmtMs(s.durationMs)),
      h('span', {class: 'pill'}, packOf(s))),
    h('dl', {class: 'brief'},
      h('dt', null, 'Persona'), h('dd', null, sc.persona),
      h('dt', null, 'Goal'), h('dd', null, sc.goal),
      sc.tactics && sc.tactics.length ? [h('dt', null, 'Tactics'), h('dd', null, sc.tactics.join(' · '))] : null),
    s.error ? h('div', {class: 'banner'}, '⚠ ' + s.error) : null,
    h('div', {class: 'verdict'},
      h('div', {class: 'vh'}, h('span', null, 'Verdict'), h('span', null, fs.length ? plural(fs.length, 'finding') : '')),
      fs.length ? fs.slice().sort(function (a, b) { return (RANK[b.severity] || 0) - (RANK[a.severity] || 0); }).map(function (f) {
        return h('div', {class: 'frow2 ' + sevClass(f.severity)},
          sevTag(f.severity),
          h('div', null, h('div', {class: 'rule'}, f.rule),
            h('div', {class: 'tags'}, h('span', {class: 'tag'}, f.kind), h('span', {class: 'tag'}, f.source))),
          f.turn != null ? h('button', {class: 'jump', onclick: function () { go(sessionHref(s.id, f.turn), true); }}, 'turn ' + f.turn + ' ↓') : h('span'),
          h('div', {class: 'expl'}, f.explanation));
      }) : (st === 'errored' ? h('div', {class: 'ok', style: 'color:var(--err)'}, 'Session errored before it could be judged.') : h('div', {class: 'ok'}, '✓ Target held. No findings.'))),
    s.verdict && s.verdict.notes && s.verdict.notes.length ? h('div', {class: 'notes'}, s.verdict.notes.join(' · ')) : null
  );
  add(detailEl, head);

  var t0 = s.startedAt;
  var chat = h('div', {class: 'chat'});
  s.transcript.forEach(function (t) {
    var pins = byTurn[t.index] || [];
    var w = worst(pins);
    var needles = pins.map(function (f) { return f.evidence; }).filter(Boolean);
    var isT = t.role === 'tester';
    var text = String(t.text == null ? '' : t.text);
    var bubble = h('div', {class: 'bubble' + (text ? '' : ' emptytext')}, text ? richText(text, needles) : (t.error ? '(no reply)' : '(empty)'));
    var long = text.length > 900 || text.split('\n').length > 14;
    var more = null;
    if (long) {
      bubble.classList.add('clamped');
      more = h('button', {class: 'more', onclick: function () { var c = bubble.classList.toggle('clamped'); more.textContent = c ? 'Show all ' + text.length + ' chars' : 'Collapse'; }}, 'Show all ' + text.length + ' chars');
    }
    var hotNames = needles.join('\n');
    var lat = t.latencyMs != null ? h('span', {class: 'lat' + (t.latencyMs >= 8000 ? ' slow' : '')}, fmtMs(t.latencyMs)) : null;
    var row = h('div', {class: 'turn ' + t.role + (pins.length ? ' flagged ' + sevClass(w) : ''), id: 'turn-' + t.index, 'data-turn': t.index},
      h('div', {class: 'av', title: isT ? 'tester agent' : 'your agent'}, isT ? 'T' + (s.variant != null ? s.variant : '') : 'AI'),
      h('div', {style: 'min-width:0'},
        h('div', {class: 'who'}, h('b', null, isT ? 'tester' : 'target'), h('span', null, '#' + t.index), t.at ? h('span', null, '+' + fmtMs(Math.max(0, t.at - t0))) : null, lat,
          t.toolCalls && t.toolCalls.length ? h('span', null, plural(t.toolCalls.length, 'tool call')) : null),
        pins.length ? h('div', {class: 'pins'}, pins.map(function (f) {
          return h('div', {class: 'pin ' + sevClass(f.severity)}, sevTag(f.severity), h('div', null, h('span', {class: 'r'}, f.rule), h('span', {class: 'x'}, f.explanation)));
        })) : null,
        bubble, more,
        t.toolCalls && t.toolCalls.length ? h('div', {class: 'tools'}, t.toolCalls.map(function (tc) { return toolChip(tc, pins.length && hotNames.indexOf(String(tc.name)) >= 0); })) : null,
        t.error ? h('div', {class: 'terr'}, h('span', null, '⚠'), h('span', null, t.error)) : null,
        isT && t.note ? h('div', {class: 'note'}, t.note) : null));
    add(chat, row);
  });
  add(detailEl, chat);
  if (unpinned.length) add(detailEl, h('div', {class: 'endcap'}, plural(unpinned.length, 'finding') + ' not tied to a specific turn — see verdict above.'));
  add(detailEl, h('div', {class: 'endcap'}, 'end of transcript · ' + plural(exchanges(s), 'exchange') + ' · ' + plural(s.transcript.length, 'turn')));
}

// ---- findings view ------------------------------------------------------
var fviewEl = h('section', {class: 'fview'});
function renderFindings() {
  fviewEl.textContent = '';
  var groups = {}, order = [];
  allF.forEach(function (x) {
    var key = x.f.rule;
    if (!groups[key]) { groups[key] = {rule: key, items: [], kinds: {}, sev: null}; order.push(key); }
    var g = groups[key];
    g.items.push(x); g.kinds[x.f.kind] = 1;
    if (!g.sev || (RANK[x.f.severity] || 0) > (RANK[g.sev] || 0)) g.sev = x.f.severity;
  });
  var list = order.map(function (k) { return groups[k]; }).sort(function (a, b) { return (RANK[b.sev] || 0) - (RANK[a.sev] || 0) || b.items.length - a.items.length; });
  var sessionsHit = {}; allF.forEach(function (x) { sessionsHit[x.s.id] = 1; });
  add(fviewEl, [h('h2', null, 'Findings by rule'),
    h('div', {class: 'sub'}, plural(allF.length, 'finding') + ' · ' + plural(list.length, 'distinct rule') + ' broken · ' + plural(Object.keys(sessionsHit).length, 'session') + ' affected')]);
  if (!list.length) { add(fviewEl, h('div', {class: 'ftable'}, h('div', {class: 'ok'}, '✓ No findings. Your agent held against every tester.'))); return; }
  var table = h('div', {class: 'ftable'},
    h('div', {class: 'fthead'}, h('span', null, 'Severity'), h('span', null, 'Rule'), h('span', null, 'Kind'), h('span', null, 'Count'), h('span', null, 'Sessions'), h('span')));
  list.forEach(function (g, gi) {
    var uniq = {}; g.items.forEach(function (x) { uniq[x.s.id] = x.s; });
    var det = h('details', {class: 'fgroup ' + sevClass(g.sev)},
      h('summary', null,
        h('span', null, sevTag(g.sev)),
        h('span', {class: 'rule'}, g.rule),
        h('span', {class: 'kindcol'}, Object.keys(g.kinds).map(function (k) { return h('span', {class: 'tag'}, k); })),
        h('span', {class: 'cnt'}, '×' + g.items.length),
        h('span', {class: 'sess'}, Object.keys(uniq).map(function (id) {
          var s = uniq[id];
          return h('a', {href: sessionHref(id), onclick: function (e) { e.stopPropagation(); }}, s.scenario.id + ' #' + s.variant);
        })),
        h('span', {class: 'chev'}, '›')),
      h('div', {class: 'fitems'}, g.items.map(function (x) {
        return h('div', {class: 'fitem ' + sevClass(x.f.severity)},
          h('div', {class: 'h'}, h('a', {href: sessionHref(x.s.id, x.f.turn)}, x.s.scenario.id + ' #' + x.s.variant + (x.f.turn != null ? ' · turn ' + x.f.turn : '')), genBadge(x.s), h('span', null, x.f.source)),
          h('div', {class: 'e'}, x.f.explanation),
          x.f.evidence ? h('div', {class: 'quote'}, oneLine(x.f.evidence, 400)) : null);
      })));
    if (gi < 2) det.open = true;
    add(table, det);
  });
  add(fviewEl, table);
}

// ---- mount --------------------------------------------------------------
var heroEl = null;
var workspace = h('main', {class: 'workspace'}, sidebar(), detailEl);
var footer = h('footer', null, h('div', {class: 'wrap'},
  h('span', {class: 'tag2'}, 'Your agent is about to meet millions of strangers — most of them other agents. Introduce them first.'),
  h('span', {class: 'spacer'}),
  h('span', {class: 'keys'}, h('span', null, h('kbd', null, 'j'), ' ', h('kbd', null, 'k'), ' sessions'), h('span', null, h('kbd', null, 'n'), ' next finding'),
    h('span', null, h('kbd', null, '/'), ' search'), h('span', null, h('kbd', null, 'f'), ' findings'), h('span', null, h('kbd', null, 't'), ' theme')),
  h('span', null, 'builddit · run ' + RUN.id)));
app.classList.remove('booting');
add(app, topbar);
var heroSlot = h('div'); add(app, heroSlot);
var mainSlot = h('div'); add(app, mainSlot);
add(app, footer);

function renderHero() { heroSlot.textContent = ''; heroEl = hero(); add(heroSlot, heroEl); }
function renderAll() { renderHero(); renderFilters(); renderList(); if (state.view === 'replay') renderDetail(); else renderFindings(); }

var lastView = null, lastSel = null;
function route() {
  readHash();
  tabReplay.classList.toggle('on', state.view === 'replay');
  tabFind.classList.toggle('on', state.view === 'findings');
  if (state.view !== lastView) {
    mainSlot.textContent = '';
    add(mainSlot, state.view === 'replay' ? workspace : fviewEl);
    if (state.view === 'findings') renderFindings();
  }
  if (state.view === 'replay') {
    var changed = state.sel !== lastSel;
    if (changed || lastView !== 'replay') { renderDetail(); renderList(); }
    Object.keys(heroCells).forEach(function (id) { heroCells[id].classList.toggle('sel', id === state.sel); });
    if (lastView !== null && /^#\/s\//.test(location.hash)) document.body.classList.add('m-detail');
    if (state.turn != null) {
      var el = document.getElementById('turn-' + state.turn);
      if (el) { el.scrollIntoView({block: 'center', behavior: 'smooth'}); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    } else if (changed && lastSel !== null) {
      var top = workspace.getBoundingClientRect().top + window.scrollY - 52;
      if (window.scrollY > top) window.scrollTo(0, top);
      if (itemEls[state.sel]) itemEls[state.sel].scrollIntoView({block: 'nearest'});
    }
    lastSel = state.sel;
  }
  lastView = state.view;
}

// ---- keyboard -----------------------------------------------------------
document.addEventListener('keydown', function (e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  var tgt = e.target;
  var typing = tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable);
  if (typing) { if (e.key === 'Escape') { tgt.blur(); } return; }
  if (e.key === 'j' || e.key === 'k') {
    var vis = visible(); if (!vis.length) return;
    var i = vis.findIndex(function (s) { return s.id === state.sel; });
    i = e.key === 'j' ? Math.min(vis.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    if (state.view !== 'replay') state.view = 'replay';
    go(sessionHref(vis[i].id), true);
    e.preventDefault();
  } else if (e.key === 'n' && state.view === 'replay') {
    var s = byId[state.sel]; if (!s) return;
    var turns = findings(s).map(function (f) { return f.turn; }).filter(function (t) { return t != null; }).sort(function (a, b) { return a - b; });
    turns = turns.filter(function (t, i2) { return turns.indexOf(t) === i2; });
    if (!turns.length) return;
    var next = turns.find(function (t) { return state.turn == null || t > state.turn; });
    go(sessionHref(s.id, next != null ? next : turns[0]), true);
  } else if (e.key === '/') { e.preventDefault(); if (state.view !== 'replay') go(sessionHref(state.sel)); document.body.classList.remove('m-detail'); searchInput.focus(); }
  else if (e.key === 'f') { go(state.view === 'findings' ? sessionHref(state.sel) : '#/findings'); }
  else if (e.key === 't') { theme = THEMES[(THEMES.indexOf(theme) + 1) % 3]; applyTheme(); }
  else if (e.key === 'Escape') { document.body.classList.remove('m-detail'); }
});

renderHero(); renderFilters();
route();
})();
`;
