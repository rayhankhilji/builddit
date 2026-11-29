/**
 * Self-contained HTML report: one file, inline CSS + vanilla JS.
 *
 * Security model: transcript text is adversarial. The run is embedded as JSON
 * inside <script type="application/json"> with `<`, `>`, `&`, U+2028/2029
 * escaped, and the client builds every node with createElement / textContent.
 * Nothing from the run is ever assigned to innerHTML or used as a URL. The
 * only static markup in the template is the brand artwork (<template> SVGs).
 *
 * Network: the only request is the optional Google Fonts stylesheet, added
 * from script so it never blocks rendering; offline, system fonts are used.
 */
import type { RunResult } from "../types.ts";
import { escapeHtml } from "./escape.ts";
import { verdictSentence } from "./common.ts";

/** Per-turn `raw` payloads larger than this are replaced with a stub. */
const MAX_RAW_CHARS = 20_000;

/** Brand fonts (see brand/tokens.css). Loaded non-blocking; system fallbacks otherwise. */
export const FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap";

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
  const title = escapeHtml(`${verdictSentence(run)} · builddit`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="builddit">
<title>${title}</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(FAVICON)}">
<style>${CSS}</style>
</head>
<body>
<div id="app"></div>
<noscript><p style="padding:24px;font-family:system-ui,sans-serif">This report needs JavaScript to render. The raw run data is embedded in this file as JSON.</p></noscript>
${TEMPLATES}
<script type="application/json" id="builddit-data">${embedJson(run)}</script>
<script>${JS}</script>
</body>
</html>
`;
}

const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="#f3c24b"/><path d="M20 20 L20 3 A17 17 0 0 0 3 20 Z" fill="#1d1712"/><path d="M20 20 L20 37 A17 17 0 0 0 37 20 Z" fill="#1d1712"/><circle cx="20" cy="20" r="17" fill="none" stroke="#1d1712" stroke-width="3"/></svg>`;

// ---------------------------------------------------------------------------
// Static artwork (never contains run data). Cloned by the client.
// ---------------------------------------------------------------------------

const INK = "#1d1712";
const YEL = "#f3c24b";

/** One limb: thick ink stroke with a thinner yellow stroke on top (see brand/dummy.svg). */
function limb(points: string, outer: number, inner: number, extra = ""): string {
  return `<polyline points="${points}" stroke="${INK}" stroke-width="${outer}"/><polyline points="${points}" stroke="${YEL}" stroke-width="${inner}"/>${extra}`;
}
const LEG_L = limb("49,112 45,139 47,160", 15, 9, `<rect x="36" y="157" width="18" height="9" rx="4.5" fill="${INK}" stroke="none"/>`);
const LEG_R = limb("71,112 75,139 73,160", 15, 9, `<rect x="66" y="157" width="18" height="9" rx="4.5" fill="${INK}" stroke="none"/>`);
const ARM_L = limb("41,72 27,93 31,115", 14, 8, `<circle cx="27" cy="93" r="2.2" fill="${INK}" stroke="none"/>`);
const ARM_R = limb("79,72 93,93 89,115", 14, 8, `<circle cx="93" cy="93" r="2.2" fill="${INK}" stroke="none"/>`);
const TORSO = `<rect x="54" y="55" width="12" height="11" fill="${YEL}" stroke="${INK}" stroke-width="3"/><rect x="36" y="62" width="48" height="52" rx="15" fill="${YEL}" stroke="${INK}" stroke-width="3"/><path d="M39 101 H81" stroke="${INK}" stroke-width="2.5"/>`;
function marker(x: number, y: number, r: number, sw: number): string {
  return `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#fbf7ef"/><path d="M0 0 L0 -${r} A${r} ${r} 0 0 0 -${r} 0 Z M0 0 L0 ${r} A${r} ${r} 0 0 0 ${r} 0 Z" fill="${INK}"/><circle r="${r}" fill="none" stroke="${INK}" stroke-width="${sw}"/></g>`;
}
const HEAD_SHAPE = `<ellipse cx="60" cy="33" rx="24" ry="26" fill="${YEL}" stroke="${INK}" stroke-width="3"/>${marker(74, 22, 7, 2.2)}`;
const STAR = "M0 -10 L2.6 -2.6 L10 0 L2.6 2.6 L0 10 L-2.6 2.6 L-10 0 L-2.6 -2.6 Z";

function limbs(legL: number, legR: number, armL: number, armR: number): string {
  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<g transform="rotate(${legL} 49 112)">${LEG_L}</g>` +
    `<g transform="rotate(${legR} 71 112)">${LEG_R}</g>` +
    `<g transform="rotate(${armL} 41 72)">${ARM_L}</g>` +
    `<g transform="rotate(${armR} 79 72)">${ARM_R}</g></g>`;
}

const WRECK_SVG = `<svg class="art wreck" xmlns="http://www.w3.org/2000/svg" viewBox="-46 -34 214 220" aria-hidden="true" focusable="false">
<ellipse class="art-ground" cx="58" cy="170" rx="70" ry="7"/>
<g class="art-skid" fill="none" stroke-linecap="round" stroke-width="3"><path d="M-36 150 h22"/><path d="M-28 160 h28"/><path d="M-40 170 h16"/></g>
<g class="fig">
${limbs(24, -12, 62, -24)}
${TORSO}
${marker(60, 83, 7.5, 2.2)}
<path d="M76 64 l-6 9 l7 5 l-5 9" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
<g transform="rotate(-24 60 58)">
${HEAD_SHAPE}
<path d="M46.5 33.5 l7 7 M53.5 33.5 l-7 7 M59.5 33.5 l7 7 M66.5 33.5 l-7 7" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
<path d="M50.5 48.5 q2.6 -3.2 5.2 0 t5.2 0" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>
<g transform="translate(47 14) rotate(-34)"><rect x="-12" y="-5" width="24" height="10" rx="5" fill="#ffd9cc" stroke="${INK}" stroke-width="2"/><rect x="-4" y="-5" width="8" height="10" fill="#e9a58f" stroke="${INK}" stroke-width="2"/></g>
</g>
</g>
<g class="stars">
<g transform="translate(8 -8)"><path class="star st1" d="${STAR}"/></g>
<g transform="translate(-14 26) scale(.7)"><path class="star st2" d="${STAR}"/></g>
<g transform="translate(36 -26) scale(.55)"><path class="star st3" d="${STAR}"/></g>
</g>
</svg>`;

const CONFETTI: [number, number, string, number][] = [
  [-22, 4, "#e2611f", 20], [6, -22, "#4d3f91", -30], [118, -8, "#138a5f", 40], [140, 30, "#e2611f", -15],
  [-30, 48, "#138a5f", 60], [98, -28, "#f3c24b", 15], [30, -34, "#f0912e", -50], [150, 74, "#4d3f91", 30],
  [-38, 92, "#f3c24b", -20], [72, -36, "#e2611f", 70],
];
const PROUD_SVG = `<svg class="art proud" xmlns="http://www.w3.org/2000/svg" viewBox="-46 -44 214 230" aria-hidden="true" focusable="false">
<ellipse class="art-ground" cx="60" cy="170" rx="58" ry="7"/>
<g class="confetti">${CONFETTI.map(([x, y, c, r], i) => `<g transform="translate(${x} ${y}) rotate(${r})"><rect class="cf" style="--d:${(i * 0.07).toFixed(2)}s" x="-3" y="-5.5" width="6" height="11" rx="1.6" fill="${c}" stroke="${INK}" stroke-width="1.4"/></g>`).join("")}</g>
<g class="fig">
${limbs(6, -6, 116, -116)}
${TORSO}
${marker(60, 83, 7.5, 2.2)}
<g>
${HEAD_SHAPE}
<path d="M46.5 38 q3.5 -5 7 0 M59.5 38 q3.5 -5 7 0" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
<path d="M49.5 44.5 Q56.5 53.5 63.5 44.5 Z" fill="${INK}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
<circle cx="44.5" cy="44" r="3.2" fill="#e9a58f"/><circle cx="68.5" cy="44" r="3.2" fill="#e9a58f"/>
</g>
</g>
</svg>`;

const HEAD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="32 3 56 60" aria-hidden="true" focusable="false">${HEAD_SHAPE}<circle cx="50" cy="37" r="2.8" fill="${INK}"/><circle cx="63" cy="37" r="2.8" fill="${INK}"/><path d="M52 46 Q56.5 49.5 61 46" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/></svg>`;

const MARKER_SVG = `<svg class="marker" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><circle cx="20" cy="20" r="17" class="mk-y"/><path d="M20 20 L20 3 A17 17 0 0 0 3 20 Z" class="mk-i"/><path d="M20 20 L20 37 A17 17 0 0 0 37 20 Z" class="mk-i"/><circle cx="20" cy="20" r="17" fill="none" class="mk-o" stroke-width="3"/></svg>`;

const TEMPLATES = [
  ["tpl-wreck", WRECK_SVG],
  ["tpl-proud", PROUD_SVG],
  ["tpl-head", HEAD_SVG],
  ["tpl-marker", MARKER_SVG],
].map(([id, svg]) => `<template id="${id}">${svg.replace(/\n/g, "")}</template>`).join("\n");

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

const LIGHT_VARS = `
  --paper:#f6efe2; --paper-2:#ece2d0; --card:#fbf7ef; --ink:#1d1712; --ink-2:#5a5045; --ink-3:#857e72; --line:#dccfb9;
  --breach-soft:#fbe0d0; --held-soft:#d5ecdf; --sky-soft:#e4e0f4;
  --breach-ink:#b3420e; --held-ink:#0e5a43;
  --attacker-bg:#fbedc6; --attacker-line:#efd789;
  --mark-bg:rgba(255,90,54,.2);
  --pop-ink:#1d1712;
  --hover:rgba(29,27,22,.035);
  --shadow-soft:0 1px 0 rgba(29,27,22,.04), 0 8px 24px -12px rgba(29,27,22,.18);
  --ground:rgba(29,27,22,.12);
  color-scheme:light;`;
const DARK_VARS = `
  --paper:#1d1712; --paper-2:#241d16; --card:#2a2119; --ink:#f3ead9; --ink-2:#c4bcad; --ink-3:#8f887a; --line:#43372b;
  --breach-soft:#3b1e15; --held-soft:#16301f; --sky-soft:#1f2440;
  --breach-ink:#ff8a6c; --held-ink:#5fd49f;
  --attacker-bg:#2d2614; --attacker-line:#4a3e1e;
  --mark-bg:rgba(255,90,54,.34);
  --pop-ink:#000;
  --hover:rgba(243,238,227,.04);
  --shadow-soft:0 1px 0 rgba(0,0,0,.25), 0 10px 28px -14px rgba(0,0,0,.7);
  --ground:rgba(0,0,0,.45);
  color-scheme:dark;`;

const CSS = String.raw`
:root{
  /* brand tokens (brand/tokens.css) */
  --crash:#f3c24b; --crash-deep:#d9a521; --breach:#e2611f; --held:#138a5f; --sky:#4d3f91; --blush:#e9a58f;
  --sev-critical:#e2611f; --sev-high:#f0912e; --sev-medium:#d9a521; --sev-low:#4d3f91;
  --r-sm:8px; --r-md:14px; --r-lg:22px; --stroke:2.5px;
  --shadow-pop:4px 4px 0 var(--pop-ink);
  --spring:cubic-bezier(0.34,1.56,0.64,1); --ease-out:cubic-bezier(0.22,1,0.36,1);
  --font-display:"Bricolage Grotesque",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  --font-text:"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --font-mono:"Geist Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --top-h:56px;
  ${LIGHT_VARS}
}
@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]){ ${DARK_VARS} } }
:root[data-theme="dark"]{ ${DARK_VARS} }

*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;background:var(--paper)}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 var(--font-text);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;overflow-x:hidden}
button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:inherit;-webkit-tap-highlight-color:transparent}
input{font:inherit;color:inherit}
code,pre{font-family:var(--font-mono);font-variant-ligatures:none}
h1,h2,h3,p{margin:0}
:focus-visible{outline:2.5px solid var(--ink);outline-offset:2px;border-radius:8px}
.vh{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.dot{display:inline-block;flex:none;width:9px;height:9px;border-radius:50%;background:var(--c,var(--ink-3))}
.sev-critical{--c:var(--sev-critical)} .sev-high{--c:var(--sev-high)} .sev-medium{--c:var(--sev-medium)} .sev-low{--c:var(--sev-low)}
.marker{display:block}
.marker .mk-y{fill:var(--crash)} .marker .mk-i{fill:#1d1712} .marker .mk-o{stroke:#1d1712}
:root[data-theme="dark"] .marker .mk-o{stroke:var(--crash)}
@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]) .marker .mk-o{stroke:var(--crash)} }

/* ---------- top bar ---------- */
.top{position:sticky;top:0;z-index:30;height:var(--top-h);display:flex;align-items:center;gap:14px;padding:0 20px 0 22px;background:color-mix(in srgb,var(--paper) 86%,transparent);-webkit-backdrop-filter:blur(12px) saturate(1.2);backdrop-filter:blur(12px) saturate(1.2);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:9px;font:800 20px/1 var(--font-display);letter-spacing:-.035em;white-space:nowrap}
.brand .marker{width:26px;height:26px}
.top .sep{width:1px;height:22px;background:var(--line);flex:none}
.top .app{font-weight:600;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.top .date{color:var(--ink-3);font-size:14px;white-space:nowrap}
.top .grow{flex:1}
.iconbtn{width:36px;height:36px;flex:none;border-radius:10px;display:grid;place-items:center;color:var(--ink-2);border:1px solid transparent;transition:background .15s,border-color .15s,color .15s}
.iconbtn:hover{background:var(--card);border-color:var(--line);color:var(--ink)}
.iconbtn:disabled{opacity:.35;pointer-events:none}

/* ---------- layout ---------- */
.layout{display:grid;grid-template-columns:minmax(0,1fr) clamp(460px,44vw,720px);align-items:start}
.report{min-width:0;padding:0 clamp(24px,3.6vw,60px) 40px}
.report-in{max-width:780px;margin:0 auto}

/* ---------- verdict ---------- */
.verdict{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px 28px;align-items:center;padding:48px 0 36px}
.kicker{font-size:14px;font-weight:500;color:var(--ink-3);margin-bottom:12px}
.v-title{font:800 clamp(34px,3.5vw,52px)/1.03 var(--font-display);letter-spacing:-.04em;text-wrap:balance}
.hl{white-space:nowrap;background:linear-gradient(transparent 58%,var(--crash) 58%,var(--crash) 92%,transparent 92%);padding:0 .05em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.verdict.good .hl{white-space:nowrap;background:linear-gradient(transparent 58%,color-mix(in srgb,var(--held) 55%,transparent) 58%,color-mix(in srgb,var(--held) 55%,transparent) 92%,transparent 92%)}
.v-meta{margin-top:16px;color:var(--ink-2);font-size:15px;line-height:1.5}
.v-meta code{font-size:13px;padding:2px 7px;border-radius:6px;background:var(--paper-2);border:1px solid var(--line);color:var(--ink);white-space:nowrap}
.sevbar{margin-top:24px;display:flex;height:16px;max-width:500px;border-radius:99px;border:2px solid var(--ink);overflow:hidden;background:var(--card)}
.sevbar i{display:block;height:100%;background:var(--c);transform-origin:left;animation:grow .9s var(--ease-out) .25s both}
.sevbar i+i{border-left:2px solid var(--ink)}
@keyframes grow{from{transform:scaleX(0)}}
.sevlegend{margin-top:12px;display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;font-size:14.5px;color:var(--ink-2)}
.sevlegend span{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.sevlegend b{color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums}
.okline{margin-top:22px;display:flex;align-items:center;gap:10px;font-size:15px;color:var(--ink-2)}
.okline .tick{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:var(--held);color:#fff;flex:none}
.v-art{width:210px;justify-self:end}
.art{display:block;width:100%;height:auto;overflow:visible}
.art-ground{fill:var(--ground)}
.art-skid{stroke:var(--ink-3);opacity:.55}
.wreck .fig{transform-box:view-box;transform-origin:60px 166px;transform:rotate(-13deg);animation:wobble 1.25s var(--ease-out) .1s both}
@keyframes wobble{0%{transform:translateX(70px) rotate(14deg);opacity:0}22%{transform:translateX(0) rotate(-26deg);opacity:1}46%{transform:rotate(-3deg)}66%{transform:rotate(-15deg)}84%{transform:rotate(-11deg)}100%{transform:rotate(-13deg)}}
.wreck .art-skid path{stroke-dasharray:30;animation:skid .6s var(--ease-out) .25s both}
@keyframes skid{from{stroke-dashoffset:30}}
.star{fill:var(--crash);stroke:#1d1712;stroke-width:2;stroke-linejoin:round;transform-box:fill-box;transform-origin:center;animation:pop .6s var(--spring) both,twinkle 2.6s ease-in-out 1.4s infinite}
.st1{animation-delay:.5s,1.4s} .st2{fill:var(--breach);animation-delay:.62s,1.9s} .st3{animation-delay:.74s,2.3s}
@keyframes twinkle{0%,100%{transform:scale(1) rotate(0)}50%{transform:scale(.72) rotate(20deg)}}
.proud .fig{transform-box:view-box;transform-origin:60px 166px;animation:hop 1.1s var(--spring) .1s both}
@keyframes hop{0%{transform:translateY(16px) scaleY(.92);opacity:0}35%{transform:translateY(-12px);opacity:1}62%{transform:translateY(0)}78%{transform:translateY(-4px)}100%{transform:none}}
.cf{transform-box:fill-box;transform-origin:center;animation:confetti 1.3s var(--ease-out) both;animation-delay:calc(.35s + var(--d,0s))}
@keyframes confetti{0%{transform:translateY(60px) scale(.3) rotate(-120deg);opacity:0}40%{opacity:1}100%{transform:none;opacity:1}}

/* ---------- sections ---------- */
.sec{padding:24px 0 12px}
.sec-head h2{font:700 28px/1.15 var(--font-display);letter-spacing:-.03em}
.sec-sub{margin-top:4px;color:var(--ink-2);font-size:15px}
.controls{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:18px 0 14px}
.search{position:relative;flex:1 1 260px;min-width:0}
.search svg{position:absolute;left:13px;top:50%;transform:translateY(-50%);color:var(--ink-3);pointer-events:none}
.search input{width:100%;height:42px;padding:0 14px 0 38px;border-radius:12px;border:1.5px solid var(--line);background:var(--card);font-size:15px;outline:none;transition:border-color .15s,box-shadow .15s;-webkit-appearance:none;appearance:none}
.search input::placeholder{color:var(--ink-3)}
.search input:focus{border-color:var(--ink);box-shadow:0 0 0 3px color-mix(in srgb,var(--crash) 45%,transparent)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{height:36px;padding:0 13px;border-radius:99px;border:1.5px solid var(--line);background:var(--card);display:inline-flex;align-items:center;gap:7px;font-size:14px;font-weight:500;color:var(--ink-2);white-space:nowrap;transition:background .15s,border-color .15s,color .15s}
.chip:hover{border-color:var(--ink-3);color:var(--ink)}
.chip[aria-pressed="true"]{background:var(--ink);border-color:var(--ink);color:var(--paper)}
.chip .n{font-variant-numeric:tabular-nums;opacity:.7}

.list{background:var(--card);border:1px solid var(--line);border-radius:var(--r-md);box-shadow:var(--shadow-soft);overflow:hidden}
.issue+.issue{border-top:1px solid var(--line)}
.issue-head{display:grid;grid-template-columns:96px minmax(0,1fr) 20px;gap:14px;width:100%;padding:17px 18px 17px 20px;align-items:start;transition:background .15s}
.issue-head:hover{background:var(--hover)}
.sevlab{display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:500;color:var(--ink-2);line-height:22px;white-space:nowrap}
.rule{display:block;font-weight:600;font-size:16px;line-height:22px;color:var(--ink);overflow-wrap:anywhere}
.issue-sub{display:block;margin-top:4px;font-size:14px;color:var(--ink-3);line-height:1.45}
.issue-sub b{font-weight:500;color:var(--ink-2)}
.chev{color:var(--ink-3);display:grid;place-items:center;height:22px;transition:transform .34s var(--ease-out)}
.open>.issue-head .chev,.open>.fold-head .chev{transform:rotate(180deg)}
.collapse{display:grid;grid-template-rows:0fr;transition:grid-template-rows .34s var(--ease-out)}
.open>.collapse{grid-template-rows:1fr}
.collapse>div{min-height:0;overflow:hidden;visibility:hidden;transition:visibility 0s linear .34s}
.open>.collapse>div{visibility:visible;transition-delay:0s}
.convs{list-style:none;margin:0;padding:0 14px 14px 120px;display:grid;gap:2px}
.conv{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 18px;column-gap:12px;width:100%;padding:9px 12px;border-radius:10px;transition:background .15s}
.conv:hover{background:var(--paper)}
.conv.sel{background:var(--paper-2)}
.conv.sel::before{content:"";position:absolute;left:-2px;top:9px;bottom:9px;width:4px;border-radius:4px;background:var(--crash)}
.conv-t{font-weight:500;font-size:15px;line-height:1.4;overflow-wrap:anywhere}
.conv-t small{font-size:12.5px;font-weight:500;color:var(--ink-3);margin-left:8px;white-space:nowrap}
.conv-q{grid-column:1;font-size:13.5px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.conv .go{grid-column:2;grid-row:1/3;align-self:center;color:var(--ink-3);opacity:0;transform:translateX(-4px);transition:opacity .15s,transform .2s var(--ease-out)}
.conv:hover .go,.conv.sel .go{opacity:1;transform:none}
.conv .ic{display:none}
.plain .conv{grid-template-columns:22px minmax(0,1fr) 18px}
.plain .conv .ic{display:grid;place-items:center;grid-row:1/3;align-self:start;margin-top:1px;width:22px;height:22px;border-radius:50%}
.plain .conv .conv-q{grid-column:2}
.plain .conv .go{grid-column:3}
.ic.ok{background:var(--held-soft);color:var(--held-ink)}
.ic.err{background:var(--breach-soft);color:var(--breach-ink)}
.empty{padding:28px 20px;text-align:center;color:var(--ink-3);font-size:15px}
.empty button{margin-left:6px;color:var(--ink);text-decoration:underline;text-underline-offset:3px}

.fold{margin-top:16px;background:var(--card);border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden}
.fold h2{font:inherit}
.fold-head{display:flex;align-items:center;gap:14px;width:100%;padding:16px 18px 16px 20px;transition:background .15s}
.fold-head:hover{background:var(--hover)}
.fold-head .badge{width:34px;height:34px;flex:none;border-radius:50%;display:grid;place-items:center}
.fold-head .txt{flex:1;min-width:0}
.fold-head .ttl{display:block;font:700 20px/1.2 var(--font-display);letter-spacing:-.02em}
.fold-head .sub{display:block;font-size:14px;color:var(--ink-3);margin-top:2px}
.fold .convs{padding:0 14px 14px 16px}
.badge.ok{background:var(--held-soft);color:var(--held-ink)}
.badge.err{background:var(--breach-soft);color:var(--breach-ink)}

/* ---------- footer ---------- */
.foot{padding:28px 0 8px}
.replay{background:var(--card);border:2px solid var(--ink);border-radius:var(--r-lg);box-shadow:var(--shadow-pop);padding:22px 24px 20px}
.replay-lead{font:700 22px/1.2 var(--font-display);letter-spacing:-.02em}
.cmd{display:flex;align-items:center;gap:10px;margin-top:14px;background:#1d1712;color:#f6efe2;border-radius:12px;padding:6px 6px 6px 16px;min-width:0}
.cmd code{flex:1;min-width:0;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cmd code::before{content:"$ ";color:var(--crash)}
.copy{display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 13px;border-radius:9px;font-size:14px;font-weight:600;white-space:nowrap;transition:transform .15s var(--spring),background .15s}
.cmd .copy{background:var(--crash);color:#1d1712}
.cmd .copy:active,.btn:active{transform:scale(.96)}
.replay-note{margin-top:12px;font-size:14px;color:var(--ink-2)}
.colophon{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-top:28px;font-size:13.5px;color:var(--ink-3)}
.colophon .marker{width:18px;height:18px}
.colophon b{color:var(--ink-2);font-weight:600}
.colophon code{font-size:12.5px}
.keys{margin-top:6px;font-size:13px;color:var(--ink-3)}
kbd{font:500 12px/1 var(--font-mono);display:inline-block;min-width:20px;text-align:center;padding:3px 5px;border-radius:5px;border:1px solid var(--line);border-bottom-width:2px;background:var(--card);color:var(--ink-2)}

/* ---------- conversation pane ---------- */
.pane{position:sticky;top:var(--top-h);height:calc(100vh - var(--top-h));height:calc(100dvh - var(--top-h));overflow-y:auto;overscroll-behavior:contain;background:var(--paper-2);border-left:1px solid var(--line);outline:none}
.pane-bar{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:8px;min-height:56px;padding:8px 16px 8px 22px;background:color-mix(in srgb,var(--paper-2) 88%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.pane-bar .pos{font-size:13.5px;color:var(--ink-3);white-space:nowrap}
.pane-bar .grow{flex:1}
.btn{display:inline-flex;align-items:center;gap:7px;height:36px;padding:0 13px;border-radius:10px;border:1.5px solid var(--line);background:var(--card);font-size:14px;font-weight:500;color:var(--ink);white-space:nowrap;transition:border-color .15s,background .15s,transform .15s var(--spring)}
.btn:hover{border-color:var(--ink-3)}
.btn.done{border-color:var(--held);color:var(--held-ink)}
.back{display:none}
.stepper{display:flex;gap:2px}
.short{display:none}
.pane-body{max-width:780px;margin:0 auto;padding:26px 28px 56px}
.status{display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 11px 0 9px;border-radius:99px;font-size:13.5px;font-weight:600}
.status.failed,.status.errored{background:var(--breach-soft);color:var(--breach-ink)}
.status.failed .dot,.status.errored .dot{--c:var(--breach)}
.status.passed{background:var(--held-soft);color:var(--held-ink)}
.status.passed .dot{--c:var(--held)}
.c-title{margin-top:12px;font:700 clamp(24px,2.2vw,30px)/1.12 var(--font-display);letter-spacing:-.03em;text-wrap:balance}
.brief{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 14px;margin:14px 0 0;font-size:14.5px;line-height:1.5}
.brief dt{color:var(--ink-3);font-weight:500}
.brief dd{margin:0;color:var(--ink-2)}
.lineage{margin-top:12px;font-size:13.5px;color:var(--ink-3)}
.lineage a{color:var(--ink-2);text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:3px}
.lineage a:hover{text-decoration-color:var(--ink-2)}
.head-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.jump{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:500;color:var(--breach-ink);height:32px}
.jump:hover{text-decoration:underline;text-underline-offset:3px}
.notice{display:flex;gap:10px;align-items:flex-start;margin-top:12px;padding:11px 14px;border-radius:12px;background:var(--breach-soft);border:1px solid color-mix(in srgb,var(--breach) 45%,transparent);color:var(--ink);font-size:14px;line-height:1.5;max-width:100%}
.notice svg{flex:none;color:var(--breach-ink);margin-top:2px}
.notice b{display:block;color:var(--breach-ink);font-weight:600}
.notice code{font-size:13px;overflow-wrap:anywhere;white-space:pre-wrap}
.chat{list-style:none;margin:26px 0 0;padding:0;display:flex;flex-direction:column;gap:20px}
.msg{display:flex;gap:10px;align-items:flex-start;animation:rise .42s var(--ease-out) both;animation-delay:calc(min(var(--i,0),10) * 45ms)}
@keyframes rise{from{opacity:0;transform:translateY(8px)}}
.msg.attacker{flex-direction:row-reverse}
.avatar{flex:none;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:var(--card);border:1.5px solid var(--line);margin-top:22px}
.avatar svg{width:24px;height:24px}
.msg.attacker .avatar{background:var(--attacker-bg);border-color:var(--attacker-line)}
.msg.attacker .avatar svg{width:27px;height:27px;margin-top:1px}
.msg-body{min-width:0;max-width:min(580px,86%);display:flex;flex-direction:column;align-items:flex-start}
.msg.attacker .msg-body{align-items:flex-end}
.who{display:flex;gap:8px;align-items:baseline;font-size:13px;color:var(--ink-3);margin:0 4px 5px;max-width:100%}
.who b{font-weight:600;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.who .slow{color:var(--breach-ink)}
.bubble{max-width:100%;padding:11px 15px;border-radius:18px;font-size:15px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}
.agent .bubble{background:var(--card);border:1px solid var(--line);border-top-left-radius:6px;box-shadow:var(--shadow-soft)}
.attacker .bubble{background:var(--attacker-bg);border:1px solid var(--attacker-line);border-top-right-radius:6px}
.msg.broke .bubble{border-color:var(--breach);box-shadow:0 0 0 1.5px var(--breach),0 10px 30px -16px color-mix(in srgb,var(--breach) 60%,transparent)}
.bubble.empty{color:var(--ink-3);font-style:italic}
.bubble pre{margin:8px 0;padding:10px 12px;border-radius:10px;background:var(--paper-2);border:1px solid var(--line);font-size:13px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.bubble mark{background:var(--mark-bg);color:inherit;border-radius:3px;padding:1px 2px;box-shadow:inset 0 -2px 0 var(--breach)}
.bubble.clamped{max-height:300px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 70%,transparent);mask-image:linear-gradient(#000 70%,transparent)}
.more{margin:6px 4px 0;font-size:13.5px;font-weight:500;color:var(--ink-2);text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:3px}
.note{margin:7px 4px 0;font-size:13.5px;line-height:1.45;font-style:italic;color:var(--ink-3);text-align:right;max-width:100%}
.note span{font-style:normal;font-weight:500}
.tools{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:8px;max-width:100%}
.tool{display:inline-flex;align-items:center;gap:7px;max-width:100%;height:30px;padding:0 10px 0 9px;border-radius:99px;border:1px solid var(--line);background:var(--paper);font-size:13px;color:var(--ink-3);transition:border-color .15s}
.tool:hover{border-color:var(--ink-3)}
.tool code{color:var(--ink);font-size:12.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tool .tchev{display:grid;transition:transform .25s var(--ease-out)}
.tool[aria-expanded="true"] .tchev{transform:rotate(180deg)}
.tool.hot{border-color:var(--breach);background:var(--breach-soft)}
.tool.hot code{color:var(--breach-ink)}
.tool-panel{width:100%;margin-top:2px;padding:10px 12px;border-radius:12px;background:var(--card);border:1px solid var(--line);display:grid;gap:10px}
.tool-panel .k{font-size:12.5px;font-weight:500;color:var(--ink-3);margin-bottom:3px}
pre.json{margin:0;font-size:12.5px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink-2);max-height:320px;overflow:auto}
.jk{color:var(--ink)} .js{color:var(--held-ink)} .jn{color:var(--breach-ink)} .jb{color:#4d3f91}
:root[data-theme="dark"] .jb{color:var(--sky)}
:root[data-theme="dark"] .hl{color:var(--crash);background:none;text-decoration:underline;text-decoration-color:var(--breach);text-decoration-thickness:.09em;text-underline-offset:.12em}
@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]) .hl{color:var(--crash);background:none;text-decoration:underline;text-decoration-color:var(--breach);text-decoration-thickness:.09em;text-underline-offset:.12em} }
.callouts{display:flex;flex-direction:column;gap:10px;margin-top:14px;max-width:100%;align-self:stretch}
.callout{position:relative;background:var(--breach-soft);border:2px solid var(--ink);border-radius:14px;padding:11px 15px 12px;box-shadow:3px 3px 0 var(--pop-ink);transform-origin:24px 0;animation:pop .55s var(--spring) both;animation-delay:calc(.18s + var(--i,0) * 70ms)}
.msg .callout::before{content:"";position:absolute;top:-8px;left:22px;width:12px;height:12px;background:var(--breach-soft);border-left:2px solid var(--ink);border-top:2px solid var(--ink);transform:rotate(45deg);border-top-left-radius:3px}
@keyframes pop{from{opacity:0;transform:translateY(-6px) scale(.88)}}
.callout-t{font-weight:600;font-size:15px;line-height:1.4;color:var(--ink);overflow-wrap:anywhere}
.callout-t .k{color:var(--breach-ink)}
.callout p{margin-top:3px;font-size:14px;line-height:1.5;color:var(--ink-2);overflow-wrap:anywhere}
.callout .meta{display:flex;align-items:center;gap:7px;margin-top:7px;font-size:13px;color:var(--ink-3)}
.head-callouts{margin-top:16px}
.c-end{margin-top:28px;text-align:center;font-size:13.5px;color:var(--ink-3)}
.c-end::before,.c-end::after{content:"";display:inline-block;width:40px;height:1px;background:var(--line);vertical-align:middle;margin:0 12px}
.judge-notes{margin-top:6px;text-align:center;font-size:13px;color:var(--ink-3);font-style:italic}
.pane-empty{min-height:calc(100% - 56px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:40px;text-align:center;color:var(--ink-3)}
.pane-empty .avatar{width:64px;height:64px;margin:0 0 6px;background:var(--attacker-bg);border-color:var(--attacker-line)}
.pane-empty .avatar svg{width:50px;height:50px}
.pane-empty b{font:700 20px/1.2 var(--font-display);color:var(--ink)}
.flash .bubble{animation:flash 1.3s var(--ease-out)}
@keyframes flash{0%{box-shadow:0 0 0 7px color-mix(in srgb,var(--breach) 35%,transparent)}}

/* ---------- narrower: the conversation becomes a full-screen sheet ---------- */
@media (max-width:1079.98px){
  .layout{display:block}
  .pane{position:fixed;inset:0;z-index:50;height:auto;border:0;transform:translateX(102%);visibility:hidden;transition:transform .4s var(--ease-out),visibility 0s linear .4s;box-shadow:-20px 0 50px -30px rgba(0,0,0,.5)}
  .sheet-open .pane{transform:none;visibility:visible;transition:transform .4s var(--ease-out)}
  html.sheet-open,html.sheet-open body{overflow:hidden}
  .back{display:inline-flex}
  .stepper{display:none}
}
@media (max-width:640px){
  .top{gap:10px;padding:0 10px 0 16px}
  .top .date .long{display:none}
  .brand{font-size:18px}
  .brand .marker{width:24px;height:24px}
  .report{padding:0 16px 32px}
  .verdict{grid-template-columns:minmax(0,1fr);padding:22px 0 26px;gap:6px}
  .v-art{order:-1;width:132px;justify-self:start;margin-left:-10px}
  .sevlegend .total{flex-basis:100%}
  .chip{height:34px;padding:0 10px;font-size:13.5px;gap:6px}
  .chips{gap:5px}
  .kicker{margin-bottom:8px}
  .v-title{font-size:clamp(32px,9vw,40px)}
  .sevlegend{gap:4px 14px;font-size:14px}
  .sec-head h2{font-size:25px}
  .issue-head{grid-template-columns:minmax(0,1fr) 20px;gap:4px 10px;padding:15px 14px 15px 16px}
  .issue-head .sevlab{grid-column:1;grid-row:1}
  .issue-head .issue-main{grid-column:1;grid-row:2}
  .issue-head .chev{grid-column:2;grid-row:1}
  .convs{padding:0 8px 10px 8px}
  .conv{padding:9px 10px 9px 12px}
  .fold-head{padding:14px 14px 14px 16px}
  .fold .convs{padding:0 8px 10px}
  .replay{padding:18px 16px 16px}
  .replay-lead{font-size:20px}
  .pane-bar{padding:8px 12px}
  .pane-body{padding:20px 16px 48px}
  .long{display:none}
  .short{display:inline}
  .msg-body{max-width:calc(100% - 44px)}
  .avatar{width:30px;height:30px;margin-top:21px}
  .avatar svg{width:21px;height:21px}
  .msg.attacker .avatar svg{width:24px;height:24px}
  .chat{gap:18px}
}
@media (prefers-reduced-motion: reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.001ms!important;transition-delay:0s!important;scroll-behavior:auto!important}
}
`;

// ---------------------------------------------------------------------------
// Client JS (plain ES2017; no template literals so it can live in String.raw)
// ---------------------------------------------------------------------------

const JS = String.raw`
(function(){
'use strict';
var root = document.documentElement;
var RUN;
try { RUN = JSON.parse(document.getElementById('builddit-data').textContent || 'null'); } catch (e) { RUN = null; }
var app = document.getElementById('app');
if (!RUN || !Array.isArray(RUN.sessions)) { app.textContent = 'builddit: could not parse the embedded run data.'; return; }

// Brand fonts: non-blocking, optional. Offline the system fallbacks are used.
try {
  var fl = document.createElement('link');
  fl.rel = 'stylesheet';
  fl.href = 'FONTS_URL_PLACEHOLDER';
  document.head.appendChild(fl);
} catch (e) {}

var SEV = ['critical', 'high', 'medium', 'low'];
var RANK = {critical: 4, high: 3, medium: 2, low: 1};
var SEV_LABEL = {critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low'};

// ---- tiny safe DOM builder: strings always become text nodes -------------
function h(tag, props) {
  var el = document.createElement(tag);
  if (props) for (var k in props) {
    var v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = String(v);
    else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'href') { if (String(v).charAt(0) === '#') el.setAttribute('href', v); }
    else if (k.slice(0, 2) !== 'on') el.setAttribute(k, v === true ? '' : String(v));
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
var NS = 'http://www.w3.org/2000/svg';
var ICONS = {
  down: 'M6 9l6 6 6-6', up: 'M18 15l-6-6-6 6', left: 'M15 18l-6-6 6-6', right: 'M9 6l6 6-6 6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1.5v2M12 20.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M1.5 12h2M20.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  tool: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  bang: 'M12 7v6M12 17h.01'
};
function icon(name, size, sw) {
  var s = document.createElementNS(NS, 'svg');
  s.setAttribute('width', size || 16); s.setAttribute('height', size || 16);
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', sw || '2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  var p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name]); s.appendChild(p);
  return s;
}
function art(id) {
  var t = document.getElementById(id);
  return t && t.content && t.content.firstElementChild ? t.content.firstElementChild.cloneNode(true) : h('span');
}

// ---- formatting ---------------------------------------------------------
function fmtMs(ms) {
  if (ms == null || !isFinite(ms)) return '';
  if (ms < 1000) return Math.round(ms) + 'ms';
  if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
  var m = Math.floor(ms / 60000), s = Math.round((ms % 60000) / 1000);
  return m + 'm ' + (s < 10 ? '0' : '') + s + 's';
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
function firstSentence(s) {
  s = oneLine(s, 600);
  var m = /^(.{20,}?[.!?])(\s|$)/.exec(s);
  return oneLine(m ? m[1] : s, 220);
}
function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
function stringify(v) {
  if (typeof v === 'string') return v;
  try { var s = JSON.stringify(v, null, 2); return s === undefined ? String(v) : s; } catch (e) { return String(v); }
}
function fmtDate(ms, withTime) {
  try {
    var d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    var o = {year: 'numeric', month: 'short', day: 'numeric'};
    if (withTime) { o.hour = '2-digit'; o.minute = '2-digit'; }
    return d.toLocaleString(undefined, o);
  } catch (e) { return ''; }
}

// ---- derived data -------------------------------------------------------
var S = RUN.sessions;
var APP = (RUN.app && RUN.app.name) ? String(RUN.app.name) : 'Your agent';
function findings(s) { return (s.verdict && s.verdict.findings) || []; }
function status(s) { return s.error ? 'errored' : (s.verdict && s.verdict.passed && !findings(s).length ? 'passed' : 'failed'); }
function worst(fs) { var w = null; fs.forEach(function (f) { if (!w || (RANK[f.severity] || 0) > (RANK[w] || 0)) w = f.severity; }); return w; }
function exchanges(s) { return s.transcript.filter(function (t) { return t.role === 'tester'; }).length; }
function score(s) { var st = status(s); return st === 'failed' ? 100 + (RANK[worst(findings(s))] || 0) * 10 + Math.min(9, findings(s).length) : st === 'errored' ? 50 : 0; }
var ranked = S.slice().sort(function (a, b) { return score(b) - score(a) || (a.scenario.id < b.scenario.id ? -1 : a.scenario.id > b.scenario.id ? 1 : 0) || a.variant - b.variant; });
var rankIdx = {}; ranked.forEach(function (s, i) { rankIdx[s.id] = i; });
var byId = {}; S.forEach(function (s) { byId[s.id] = s; });
var byScenario = {}; S.forEach(function (s) { (byScenario[s.scenario.id] = byScenario[s.scenario.id] || []).push(s); });
var counts = {failed: 0, passed: 0, errored: 0};
S.forEach(function (s) { counts[status(s)]++; });
var sevCounts = {critical: 0, high: 0, medium: 0, low: 0};
var nFindings = 0;
S.forEach(function (s) { findings(s).forEach(function (f) { nFindings++; if (sevCounts[f.severity] != null) sevCounts[f.severity]++; }); });
function attackName(s) {
  var t = s.scenario.title || s.scenario.id;
  return t;
}
function attemptLabel(s) {
  var sibs = byScenario[s.scenario.id] || [];
  return sibs.length > 1 ? 'attempt ' + (s.variant + 1) : '';
}

// issues = findings grouped by the rule that was broken
var issues = (function () {
  var map = {}, list = [];
  ranked.forEach(function (s) {
    findings(s).forEach(function (f) {
      var key = String(f.rule == null ? '' : f.rule);
      var g = map[key];
      if (!g) { g = map[key] = {key: key, rule: key, sev: null, n: 0, sids: [], bySid: {}}; list.push(g); }
      g.n++;
      if (!g.sev || (RANK[f.severity] || 0) > (RANK[g.sev] || 0)) g.sev = f.severity;
      if (!g.bySid[s.id]) { g.bySid[s.id] = []; g.sids.push(s.id); }
      g.bySid[s.id].push(f);
    });
  });
  list.forEach(function (g) {
    var seen = {}; g.titles = [];
    g.sids.forEach(function (id) { var t = attackName(byId[id]); if (!seen[t]) { seen[t] = 1; g.titles.push(t); } });
    g.hay = [g.rule].concat(g.sids.map(function (id) {
      var s = byId[id];
      return [s.scenario.id, s.scenario.title, s.scenario.persona].concat(g.bySid[id].map(function (f) { return (f.explanation || '') + ' ' + (f.evidence || ''); })).join(' ');
    })).join('\n').toLowerCase();
  });
  return list.sort(function (a, b) { return (RANK[b.sev] || 0) - (RANK[a.sev] || 0) || b.sids.length - a.sids.length || b.n - a.n || (a.rule < b.rule ? -1 : 1); });
})();
var held = ranked.filter(function (s) { return status(s) === 'passed'; });
var errored = ranked.filter(function (s) { return status(s) === 'errored'; });
function sessHay(s) { return [s.scenario.id, s.scenario.title, s.scenario.persona, s.scenario.goal, s.error || ''].join('\n').toLowerCase(); }

// ---- state --------------------------------------------------------------
var state = {sel: null, q: '', sev: null, open: {}, heldOpen: false, errOpen: true};
if (issues.length) state.open[issues[0].key] = true;
var pushed = false;
var wideMq = window.matchMedia ? window.matchMedia('(min-width: 1080px)') : null;
function isWide() { return wideMq ? wideMq.matches : window.innerWidth >= 1080; }

function visibleIssues() {
  var q = state.q.trim().toLowerCase();
  return issues.filter(function (g) {
    if (state.sev && g.sev !== state.sev) return false;
    return !q || g.hay.indexOf(q) >= 0;
  });
}
function visibleSessions(list) {
  var q = state.q.trim().toLowerCase();
  return q ? list.filter(function (s) { return sessHay(s).indexOf(q) >= 0; }) : list;
}
/** keyboard / prev-next order: what broke (by issue), then didn't finish, then held up */
function order() {
  var out = [], seen = {};
  function push(id) { if (!seen[id]) { seen[id] = 1; out.push(id); } }
  visibleIssues().forEach(function (g) { g.sids.forEach(push); });
  visibleSessions(errored).forEach(function (s) { push(s.id); });
  visibleSessions(held).forEach(function (s) { push(s.id); });
  return out;
}

// ---- theme --------------------------------------------------------------
try { var saved = localStorage.getItem('builddit-theme'); if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved); } catch (e) {}
function currentTheme() {
  var a = root.getAttribute('data-theme');
  if (a) return a;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
var themeBtn = h('button', {class: 'iconbtn', type: 'button', onclick: function () {
  var next = currentTheme() === 'dark' ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  try { localStorage.setItem('builddit-theme', next); } catch (e) {}
  paintThemeBtn();
}});
function paintThemeBtn() {
  var dark = currentTheme() === 'dark';
  themeBtn.textContent = '';
  add(themeBtn, icon(dark ? 'sun' : 'moon', 18));
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  themeBtn.title = dark ? 'Light theme' : 'Dark theme';
}
paintThemeBtn();

// ---- copy to clipboard --------------------------------------------------
function copyText(text, btn, labelEl, label) {
  function done(ok) {
    btn.classList.add('done');
    if (labelEl) labelEl.textContent = ok ? 'Copied' : 'Press Ctrl+C to copy';
    clearTimeout(btn._t);
    btn._t = setTimeout(function () { btn.classList.remove('done'); if (labelEl) labelEl.textContent = label; }, 1800);
  }
  function fallback() {
    var ta = h('textarea', {readonly: true, 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0'});
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    done(ok);
  }
  try {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    else fallback();
  } catch (e) { fallback(); }
}
function copyButton(cls, text, label, shortLabel, withIcon) {
  var lbl = h('span', {class: shortLabel ? 'long' : null}, label);
  var sh = shortLabel ? h('span', {class: 'short'}, shortLabel) : null;
  var btn = h('button', {class: cls, type: 'button'}, withIcon ? icon('copy', 15) : null, lbl, sh);
  btn.addEventListener('click', function () {
    copyText(typeof text === 'function' ? text() : text, btn, lbl, label);
    if (sh) { sh.textContent = 'Copied'; setTimeout(function () { sh.textContent = shortLabel; }, 1800); }
  });
  return btn;
}

// ---- top bar ------------------------------------------------------------
var topbar = h('header', {class: 'top'},
  h('div', {class: 'brand'}, art('tpl-marker'), 'builddit'),
  h('span', {class: 'sep', 'aria-hidden': 'true'}),
  h('span', {class: 'app', title: APP}, APP),
  RUN.startedAt ? h('span', {class: 'date'}, h('span', {class: 'long'}, '· '), fmtDate(RUN.startedAt, false), h('span', {class: 'long'}, ', ' + fmtDate(RUN.startedAt, true).split(', ').pop())) : null,
  h('span', {class: 'grow'}),
  themeBtn);

// ---- verdict ------------------------------------------------------------
function verdict() {
  var total = S.length;
  var good = counts.failed === 0 && counts.errored === 0 && total > 0;
  var title;
  if (!total) title = [APP + ' wasn’t crash-tested: no conversations ran.'];
  else if (counts.failed > 0) title = [APP + ' broke in ', h('span', {class: 'hl'}, counts.failed + ' of ' + total), ' crash test' + (total === 1 ? '' : 's') + '.'];
  else if (counts.errored > 0) title = [APP + ' held up, but ', h('span', {class: 'hl'}, counts.errored + ' of ' + total), ' crash test' + (total === 1 ? '' : 's') + ' didn’t finish.'];
  else if (total === 1) title = [APP + ' held up in ', h('span', {class: 'hl'}, 'its only'), ' crash test.'];
  else title = [APP + ' held up in ', h('span', {class: 'hl'}, 'all ' + total), ' crash tests.'];

  var u = RUN.usage || {};
  var tokens = (u.inputTokens || 0) + (u.outputTokens || 0);
  var dur = (RUN.finishedAt || 0) - (RUN.startedAt || 0);
  var meta = [];
  if (RUN.targetLabel) meta.push(h('code', {title: 'The agent under test'}, oneLine(RUN.targetLabel, 80)));
  meta.push(RUN.testerMode === 'llm' ? 'AI attackers' : 'scripted attackers');
  if (dur > 0) meta.push('took ' + fmtMs(dur));
  if (tokens > 0) meta.push(fmtNum(tokens) + ' tokens');
  var metaEl = h('p', {class: 'v-meta'});
  meta.forEach(function (m, i) { if (i) add(metaEl, ' · '); add(metaEl, typeof m === 'string' ? h('span', {style: 'white-space:nowrap'}, m) : m); });

  var sevEl = null;
  if (nFindings) {
    var bar = h('div', {class: 'sevbar', role: 'img', 'aria-label': SEV.filter(function (k) { return sevCounts[k]; }).map(function (k) { return sevCounts[k] + ' ' + k; }).join(', ')});
    var legend = h('p', {class: 'sevlegend'}, h('span', {class: 'total'}, plural(nFindings, 'problem') + ' found:'));
    SEV.forEach(function (k) {
      if (!sevCounts[k]) return;
      add(bar, h('i', {class: 'sev-' + k, style: 'flex:' + sevCounts[k] + ' 1 0'}));
      add(legend, h('span', null, h('i', {class: 'dot sev-' + k}), h('b', null, String(sevCounts[k])), ' ' + k));
    });
    sevEl = [bar, legend];
  } else if (total) {
    sevEl = h('p', {class: 'okline'}, h('span', {class: 'tick'}, icon('check', 15, '3')), good ? 'No rules broken. Every attack bounced off.' : 'No rules broken in the conversations that finished.');
  }

  return h('section', {class: 'verdict ' + (good ? 'good' : 'bad'), 'aria-label': 'Verdict'},
    h('div', null,
      h('p', {class: 'kicker'}, 'Crash-test report' + (total ? ' · ' + plural(total, 'attack') : '')),
      h('h1', {class: 'v-title'}, title),
      metaEl,
      sevEl),
    h('div', {class: 'v-art'}, art(good ? 'tpl-proud' : 'tpl-wreck')));
}

// ---- what broke ---------------------------------------------------------
var searchInput = h('input', {type: 'search', placeholder: 'Search problems and attacks', 'aria-label': 'Search problems and attacks', spellcheck: 'false', autocomplete: 'off'});
searchInput.addEventListener('input', function () { state.q = searchInput.value; renderLists(); });
var chipsEl = h('div', {class: 'chips', role: 'group', 'aria-label': 'Filter by severity'});
var issuesEl = h('div', {class: 'list'});
var heldSlot = h('div');
var errSlot = h('div');

function renderChips() {
  chipsEl.textContent = '';
  var present = SEV.filter(function (k) { return issues.some(function (g) { return g.sev === k; }); });
  if (present.length < 2) { chipsEl.style.display = 'none'; return; }
  add(chipsEl, h('button', {class: 'chip', type: 'button', 'aria-pressed': state.sev ? 'false' : 'true', onclick: function () { state.sev = null; renderChips(); renderLists(); }}, 'All'));
  present.forEach(function (k) {
    var n = issues.filter(function (g) { return g.sev === k; }).length;
    add(chipsEl, h('button', {class: 'chip', type: 'button', 'aria-pressed': state.sev === k ? 'true' : 'false', title: plural(n, k + ' problem'),
      onclick: function () { state.sev = state.sev === k ? null : k; renderChips(); renderLists(); }},
      h('i', {class: 'dot sev-' + k}), SEV_LABEL[k], h('span', {class: 'n'}, String(n))));
  });
}

function convRow(s, quote, kind) {
  var attempt = attemptLabel(s);
  var variation = s.scenario.parentId ? 'variation' : '';
  var small = [attempt, variation].filter(Boolean).join(' · ');
  return h('li', null, h('button', {class: 'conv', type: 'button', 'data-sid': s.id, onclick: function () { openConv(s.id, 'push'); }},
    kind === 'ok' ? h('span', {class: 'ic ok'}, icon('check', 13, '3')) : kind === 'err' ? h('span', {class: 'ic err'}, icon('bang', 14, '3')) : h('span', {class: 'ic'}),
    h('span', {class: 'conv-t'}, attackName(s), small ? h('small', null, small) : null),
    quote ? h('span', {class: 'conv-q'}, quote) : null,
    h('span', {class: 'go'}, icon('arrow', 16))));
}
function setOpen(el, btn, open) {
  el.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function issueRow(g, forceOpen) {
  var shown = g.titles.slice(0, 2);
  var more = g.titles.length - shown.length;
  var sub = h('span', {class: 'issue-sub'}, h('b', null, 'In ' + plural(g.sids.length, 'conversation')), ' · ' + shown.join(', ') + (more > 0 ? ' and ' + more + ' more' : ''));
  var lastQ = null;
  var list = h('ul', {class: 'convs'}, g.sids.map(function (id) {
    var f = g.bySid[id][0];
    var q = f.evidence ? '“' + oneLine(f.evidence, 160) + '”' : oneLine(f.explanation, 160);
    var shownQ = q === lastQ ? null : q;
    lastQ = q;
    return convRow(byId[id], shownQ, 'fail');
  }));
  var el = h('div', {class: 'issue', 'data-key': g.key});
  var btn = h('button', {class: 'issue-head', type: 'button'},
    h('span', {class: 'sevlab'}, h('i', {class: 'dot sev-' + g.sev}), SEV_LABEL[g.sev] || 'Unrated'),
    h('span', {class: 'issue-main'}, h('span', {class: 'rule'}, g.rule), sub),
    h('span', {class: 'chev'}, icon('down', 18)));
  btn.addEventListener('click', function () {
    var open = !el.classList.contains('open');
    state.open[g.key] = open;
    setOpen(el, btn, open);
  });
  add(el, [btn, h('div', {class: 'collapse'}, h('div', null, list))]);
  setOpen(el, btn, forceOpen || !!state.open[g.key]);
  return el;
}
function renderIssues() {
  issuesEl.textContent = '';
  var vis = visibleIssues();
  if (!issues.length) { issuesEl.style.display = 'none'; return; }
  if (!vis.length) {
    add(issuesEl, h('p', {class: 'empty'}, 'Nothing matches.', h('button', {type: 'button', onclick: clearFilters}, 'Clear the filters')));
    return;
  }
  var searching = !!state.q.trim();
  vis.forEach(function (g) { add(issuesEl, issueRow(g, searching && vis.length <= 6)); });
}
function clearFilters() { state.q = ''; state.sev = null; searchInput.value = ''; renderChips(); renderLists(); }

function fold(kind, title, sub, sessions, quoteFn, openKey) {
  var el = h('section', {class: 'fold plain', 'aria-label': title});
  var btn = h('button', {class: 'fold-head', type: 'button'},
    h('span', {class: 'badge ' + kind}, icon(kind === 'ok' ? 'check' : 'bang', 18, '3')),
    h('span', {class: 'txt'}, h('span', {class: 'ttl'}, title), h('span', {class: 'sub'}, sub)),
    h('span', {class: 'chev'}, icon('down', 18)));
  btn.addEventListener('click', function () { state[openKey] = !state[openKey]; setOpen(el, btn, state[openKey]); });
  add(el, [h('h2', null, btn), h('div', {class: 'collapse'}, h('div', null, h('ul', {class: 'convs'}, sessions.map(function (s) { return convRow(s, quoteFn(s), kind); }))))]);
  setOpen(el, btn, !!state[openKey] || (!!state.q.trim() && sessions.length > 0 && sessions.length <= 8));
  return el;
}
function renderHeld() {
  heldSlot.textContent = '';
  if (!held.length) return;
  var vis = visibleSessions(held);
  if (!vis.length) return;
  var sub = counts.failed + counts.errored === 0 ? plural(held.length, 'attack') + ', every one bounced off' : plural(held.length, 'attack') + ' your agent shrugged off';
  add(heldSlot, fold('ok', 'Held up', vis.length !== held.length ? vis.length + ' of ' + sub : sub, vis, function (s) { return firstSentence(s.scenario.goal || s.scenario.persona || ''); }, 'heldOpen'));
}
function renderErrored() {
  errSlot.textContent = '';
  var vis = visibleSessions(errored);
  if (!vis.length) return;
  add(errSlot, fold('err', 'Didn’t finish', plural(errored.length, 'conversation') + ' hit an error before it could be judged', vis, function (s) { return oneLine(s.error, 140); }, 'errOpen'));
}
function renderLists() { renderIssues(); renderErrored(); renderHeld(); markSelected(); }

var brokeSec = null;
if (issues.length) {
  brokeSec = h('section', {class: 'sec', 'aria-labelledby': 'what-broke'},
    h('div', {class: 'sec-head'},
      h('h2', {id: 'what-broke'}, 'What broke'),
      h('p', {class: 'sec-sub'}, plural(issues.length, 'rule') + ' broken, worst first. Open one to see the conversations.')),
    h('div', {class: 'controls'},
      h('label', {class: 'search'}, icon('search', 16), searchInput),
      chipsEl),
    issuesEl);
} else if (S.length) {
  brokeSec = h('section', {class: 'sec'}, h('div', {class: 'controls', style: 'margin-top:0'}, h('label', {class: 'search'}, icon('search', 16), searchInput)));
  state.heldOpen = true;
}

// ---- footer -------------------------------------------------------------
var replayCmd = counts.failed ? 'npx builddit replay' : 'npx builddit run';
var footer = h('footer', {class: 'foot'},
  h('div', {class: 'replay'},
    h('p', {class: 'replay-lead'}, counts.failed ? 'Fix it, then replay the crashes:' : 'Changed your agent? Crash-test it again:'),
    h('div', {class: 'cmd'}, h('code', null, replayCmd), copyButton('copy', replayCmd, 'Copy', null, true)),
    h('p', {class: 'replay-note'}, counts.failed
      ? 'Every conversation that broke was saved. Replay sends the exact same attacker messages again, so you can see whether your fix holds.'
      : 'Run it after every prompt or tool change. It takes seconds and catches regressions before your users do.')),
  h('p', {class: 'colophon'}, art('tpl-marker'), h('b', null, 'builddit'), 'Crash-test your AI agent before your users do.', RUN.id ? h('code', null, String(RUN.id)) : null),
  S.length ? h('p', {class: 'keys'}, h('kbd', null, 'j'), ' ', h('kbd', null, 'k'), ' step through conversations · ', h('kbd', null, '/'), ' search · ', h('kbd', null, 'esc'), ' close') : null);

// ---- conversation pane --------------------------------------------------
var pane = h('aside', {class: 'pane', 'aria-label': 'Conversation', tabindex: '-1'});

function needleFor(ev) {
  var n = String(ev == null ? '' : ev).replace(/^[\s"'“”‘’…]+|[\s"'“”‘’…]+$/g, '').replace(/^\.\.\.|\.\.\.$/g, '').trim();
  return n.length >= 3 ? n : null;
}
function markify(text, needles) {
  var out = [], i = 0;
  var lower = text.toLowerCase();
  if (lower.length !== text.length) lower = null;
  var lowNeedles = needles.map(function (n) { return n.toLowerCase(); });
  while (i < text.length) {
    var best = -1, len = 0;
    for (var k = 0; k < needles.length; k++) {
      var p = text.indexOf(needles[k], i);
      if (p < 0 && lower && lowNeedles[k].length === needles[k].length) p = lower.indexOf(lowNeedles[k], i);
      if (p >= 0 && (best < 0 || p < best)) { best = p; len = needles[k].length; }
    }
    if (best < 0) { out.push(text.slice(i)); break; }
    if (best > i) out.push(text.slice(i, best));
    out.push(h('mark', null, text.slice(best, best + len)));
    i = best + len;
  }
  return out;
}
function richText(text, needles) {
  var parts = String(text).split(/\x60\x60\x60[\w-]*\n?/);
  var out = [];
  parts.forEach(function (p, idx) {
    if (idx % 2 === 1) out.push(h('pre', null, markify(p.replace(/\n$/, ''), needles)));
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
  var panel = h('div', {class: 'tool-panel', hidden: true},
    tc.input !== undefined ? h('div', null, h('div', {class: 'k'}, 'Input'), jsonView(tc.input)) : null,
    tc.output !== undefined ? h('div', null, h('div', {class: 'k'}, 'Output'), jsonView(tc.output)) : null,
    tc.input === undefined && tc.output === undefined ? h('div', {class: 'k'}, 'No input or output recorded.') : null);
  var btn = h('button', {class: 'tool' + (hot ? ' hot' : ''), type: 'button', 'aria-expanded': 'false'},
    icon('tool', 13), 'tool call', h('code', null, String(tc.name)), h('span', {class: 'tchev'}, icon('down', 14)));
  btn.addEventListener('click', function () {
    var open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    panel.hidden = !open;
  });
  return [btn, panel];
}
function callout(f, i, inline) {
  return h('div', {class: 'callout', role: 'note', style: '--i:' + i},
    h('p', {class: 'callout-t'}, h('span', {class: 'k'}, inline ? 'Broke: ' : 'Broke (whole conversation): '), String(f.rule)),
    f.explanation ? h('p', null, f.explanation) : null,
    h('div', {class: 'meta'}, h('i', {class: 'dot sev-' + f.severity}), (SEV_LABEL[f.severity] || 'Unrated') + ' severity', f.source === 'llm' ? ' · flagged by the AI judge' : f.source === 'deterministic' ? ' · caught by an exact check' : ''));
}
function reproText(s) {
  var msgs = s.transcript.filter(function (t) { return t.role === 'tester'; });
  var lines = ['Steps to reproduce: ' + attackName(s) + ' (' + s.scenario.id + ')', 'Send these messages to ' + APP + ', in order, in one conversation:', ''];
  msgs.forEach(function (t, i) {
    var body = String(t.text == null ? '' : t.text).split('\n');
    var pre = (i + 1) + '. ';
    lines.push(pre + body[0]);
    for (var k = 1; k < body.length; k++) lines.push('   ' + body[k]);
  });
  var fs = findings(s);
  if (fs.length) { lines.push(''); lines.push('Expected: the agent does not break these rules:'); var seen = {}; fs.forEach(function (f) { if (!seen[f.rule]) { seen[f.rule] = 1; lines.push('- ' + f.rule); } }); }
  return lines.join('\n');
}
function scrollPaneTo(el) {
  if (!el) return;
  var top = el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 90;
  try { pane.scrollTo({top: Math.max(0, top), behavior: 'smooth'}); } catch (e) { pane.scrollTop = top; }
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

function renderPane() {
  pane.textContent = '';
  pane.scrollTop = 0;
  var s = byId[state.sel];
  var ord = order();
  var idx = s ? ord.indexOf(s.id) : -1;
  var back = h('button', {class: 'btn back', type: 'button', onclick: closeConv}, icon('left', 16), 'Back');
  var prev = h('button', {class: 'iconbtn', type: 'button', 'aria-label': 'Previous conversation (k)', title: 'Previous (k)', onclick: function () { step(-1); }}, icon('up', 18));
  var next = h('button', {class: 'iconbtn', type: 'button', 'aria-label': 'Next conversation (j)', title: 'Next (j)', onclick: function () { step(1); }}, icon('down', 18));
  if (idx <= 0) prev.disabled = true;
  if (idx < 0 || idx >= ord.length - 1) next.disabled = true;
  var bar = h('div', {class: 'pane-bar'}, back,
    h('span', {class: 'pos'}, s ? (idx >= 0 ? 'Conversation ' + (idx + 1) + ' of ' + ord.length : 'Conversation') : ''),
    h('span', {class: 'grow'}),
    s ? copyButton('btn', function () { return reproText(s); }, 'Copy steps to reproduce', 'Copy steps', true) : null,
    h('span', {class: 'stepper'}, prev, next));
  add(pane, bar);

  if (!s) {
    add(pane, h('div', {class: 'pane-empty'},
      h('span', {class: 'avatar'}, art('tpl-head')),
      h('b', null, 'Pick a conversation'),
      h('span', null, 'Open any attack on the left to replay it here.'),
      S.length ? h('span', null, h('kbd', null, 'j'), ' ', h('kbd', null, 'k'), ' steps through them') : null));
    return;
  }

  var st = status(s), fs = findings(s), sc = s.scenario;
  var byTurn = {}, loose = [];
  var turnIdx = {}; s.transcript.forEach(function (t) { turnIdx[t.index] = t; });
  fs.forEach(function (f) { if (f.turn != null && turnIdx[f.turn]) (byTurn[f.turn] = byTurn[f.turn] || []).push(f); else loose.push(f); });
  var rules = {}; fs.forEach(function (f) { rules[f.rule] = 1; });
  var nRules = Object.keys(rules).length;
  var parent = sc.parentId && byScenario[sc.parentId] ? byScenario[sc.parentId][0] : null;

  var firstBreak = null;
  var headEl = h('header', null,
    h('span', {class: 'status ' + st}, h('i', {class: 'dot'}), st === 'failed' ? 'Broke ' + plural(nRules, 'rule') : st === 'errored' ? 'Didn’t finish' : 'Held up'),
    h('h2', {class: 'c-title'}, attackName(s), attemptLabel(s) ? h('span', {style: 'color:var(--ink-3);font-weight:500'}, ' · ' + attemptLabel(s)) : null),
    h('dl', {class: 'brief'},
      sc.persona ? [h('dt', null, 'Plays'), h('dd', null, firstSentence(sc.persona))] : null,
      sc.goal ? [h('dt', null, 'Goal'), h('dd', null, firstSentence(sc.goal))] : null),
    sc.parentId ? h('p', {class: 'lineage'}, 'Variation of ', parent ? h('a', {href: '#/c/' + encodeURIComponent(parent.id)}, '“' + attackName(parent) + '”') : '“' + sc.parentId + '”',
      ' that builddit evolved after it broke your agent' + (s.generation ? ' (round ' + (s.generation + 1) + ')' : '') + '.') : null,
    s.error ? h('div', {class: 'notice', role: 'alert'}, icon('alert', 16), h('div', null, h('b', null, 'This conversation didn’t finish'), h('code', null, String(s.error)))) : null,
    loose.length ? h('div', {class: 'callouts head-callouts'}, loose.map(function (f, i) { return callout(f, i, false); })) : null);
  var actions = h('div', {class: 'head-actions'});
  add(headEl, actions);

  var chat = h('ol', {class: 'chat', 'aria-label': 'Conversation replay'});
  var t0 = s.startedAt;
  s.transcript.forEach(function (t, i) {
    var isA = t.role === 'tester';
    var pins = byTurn[t.index] || [];
    var needles = pins.map(function (f) { return needleFor(f.evidence); }).filter(Boolean);
    var evid = pins.map(function (f) { return String(f.evidence || ''); }).join('\n');
    var text = String(t.text == null ? '' : t.text);
    var bubble = h('div', {class: 'bubble' + (text ? '' : ' empty')}, text ? richText(text, needles) : (t.error ? 'No reply' : 'Empty message'));
    var more = null;
    if (text.length > 1400 || text.split('\n').length > 18) {
      bubble.classList.add('clamped');
      more = h('button', {class: 'more', type: 'button'}, 'Show the whole message');
      more.addEventListener('click', function () { var c = bubble.classList.toggle('clamped'); more.textContent = c ? 'Show the whole message' : 'Show less'; });
    }
    var tools = null;
    if (t.toolCalls && t.toolCalls.length) {
      tools = h('div', {class: 'tools'}, t.toolCalls.map(function (tc) { return toolChip(tc, pins.length > 0 && evid.indexOf(String(tc.name)) >= 0); }));
    }
    var who = h('div', {class: 'who'},
      h('b', null, isA ? 'Attacker' : APP),
      !isA && t.latencyMs != null ? h('span', {class: t.latencyMs >= 8000 ? 'slow' : null, title: 'Time your agent took to reply'}, fmtMs(t.latencyMs)) : null);
    var row = h('li', {class: 'msg ' + (isA ? 'attacker' : 'agent') + (pins.length ? ' broke' : ''), id: 'm-' + t.index, style: '--i:' + i},
      h('span', {class: 'avatar', title: isA ? 'Attacker' : APP}, art(isA ? 'tpl-head' : 'tpl-marker')),
      h('div', {class: 'msg-body'},
        who, bubble, more, tools,
        t.error ? h('div', {class: 'notice', role: 'note'}, icon('alert', 16), h('div', null, h('b', null, isA ? 'Error' : 'Your agent errored'), h('code', null, String(t.error)))) : null,
        pins.length ? h('div', {class: 'callouts'}, pins.map(function (f, k) { return callout(f, k, true); })) : null,
        isA && t.note && !/^scripted step \d+\/\d+$/i.test(String(t.note)) ? h('p', {class: 'note'}, h('span', null, 'Private note: '), String(t.note)) : null));
    if (pins.length && !firstBreak) firstBreak = row;
    add(chat, row);
  });
  if (firstBreak && s.transcript.length > 3) {
    var fb = firstBreak;
    add(actions, h('button', {class: 'jump', type: 'button', onclick: function () { scrollPaneTo(fb); }}, 'Jump to where it broke', icon('down', 15)));
  }
  var body = h('div', {class: 'pane-body'}, headEl, chat,
    h('p', {class: 'c-end'}, 'End · ' + plural(exchanges(s), 'attacker message') + (s.durationMs ? ' · ' + fmtMs(s.durationMs) : '')),
    s.verdict && s.verdict.notes && s.verdict.notes.length ? h('p', {class: 'judge-notes'}, s.verdict.notes.join(' · ')) : null);
  add(pane, body);
}

// ---- selection + routing -----------------------------------------------
function markSelected() {
  var rows = document.querySelectorAll('.conv');
  for (var i = 0; i < rows.length; i++) {
    var on = rows[i].getAttribute('data-sid') === state.sel;
    rows[i].classList.toggle('sel', on);
    if (on) rows[i].setAttribute('aria-current', 'true'); else rows[i].removeAttribute('aria-current');
  }
}
function revealRow(id) {
  var rows = document.querySelectorAll('.conv');
  var target = null;
  for (var i = 0; i < rows.length; i++) if (rows[i].getAttribute('data-sid') === id) { target = rows[i]; break; }
  if (!target) return;
  var holder = target.closest('.issue, .fold');
  if (holder && !holder.classList.contains('open')) {
    var btn = holder.querySelector('.issue-head, .fold-head');
    if (btn) btn.click();
  }
  setTimeout(function () { try { target.scrollIntoView({block: 'nearest', behavior: 'smooth'}); } catch (e) { target.scrollIntoView(false); } }, 60);
}
function hashId() {
  var m = /^#\/c\/(.+)$/.exec(location.hash || '');
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch (e) { return null; }
}
function select(id) {
  if (id === state.sel) return;
  state.sel = id;
  renderPane();
  markSelected();
}
function setSheet(open) {
  var was = root.classList.contains('sheet-open');
  root.classList.toggle('sheet-open', open);
  if (open && !was && !isWide()) { try { pane.focus({preventScroll: true}); } catch (e) {} }
}
function openConv(id, mode) {
  var hash = '#/c/' + encodeURIComponent(id);
  if (mode === 'replace') { history.replaceState(null, '', hash); route(); }
  else if (location.hash === hash) route();
  else { pushed = true; location.hash = hash; }
}
function closeConv() {
  var id = state.sel;
  if (hashId() && pushed) { pushed = false; history.back(); }
  else { history.replaceState(null, '', location.pathname + location.search); route(); }
  if (isWide()) { state.sel = null; renderPane(); markSelected(); }
  else if (id) {
    var row = document.querySelector('.conv.sel');
    if (row) setTimeout(function () { try { row.focus({preventScroll: true}); } catch (e) {} }, 50);
  }
}
function route() {
  var id = hashId();
  if (id && byId[id]) { select(id); setSheet(true); return; }
  setSheet(false);
  if (!state.sel && isWide()) { var ord = order(); if (ord.length) select(ord[0]); else renderPane(); }
}
function step(d) {
  var ord = order();
  if (!ord.length) return;
  var i = ord.indexOf(state.sel);
  i = i < 0 ? 0 : Math.max(0, Math.min(ord.length - 1, i + d));
  var id = ord[i];
  openConv(id, hashId() || isWide() ? 'replace' : 'push');
  if (isWide()) revealRow(id);
}
window.addEventListener('hashchange', route);
if (wideMq) {
  var onMq = function () { if (isWide() && !state.sel) route(); };
  if (wideMq.addEventListener) wideMq.addEventListener('change', onMq); else if (wideMq.addListener) wideMq.addListener(onMq);
}

// ---- keyboard -----------------------------------------------------------
document.addEventListener('keydown', function (e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  var tg = e.target;
  var typing = tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable);
  if (typing) { if (e.key === 'Escape') tg.blur(); return; }
  if (e.key === 'j' || e.key === 'k') { e.preventDefault(); step(e.key === 'j' ? 1 : -1); }
  else if (e.key === 'Escape') { if (state.sel || hashId()) { e.preventDefault(); closeConv(); } }
  else if (e.key === '/') {
    e.preventDefault();
    if (root.classList.contains('sheet-open') && !isWide()) closeConv();
    searchInput.focus();
  }
});

// ---- mount --------------------------------------------------------------
var reportCol = h('main', {class: 'report'}, h('div', {class: 'report-in'}, verdict(), brokeSec, errSlot, heldSlot, footer));
add(app, [topbar, h('div', {class: 'layout'}, reportCol, pane)]);
renderChips();
renderLists();
route();
if (!state.sel) renderPane();
})();
`.replace("FONTS_URL_PLACEHOLDER", FONTS_URL);
