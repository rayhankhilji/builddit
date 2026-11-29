/**
 * Manual check for the HTML report (not part of `npm test`).
 *
 *   node scripts/screenshot-report.ts [outDir]
 *
 * Renders the test fixture to .builddit/sample-report.html, opens it in
 * Playwright's chromium, asserts that no adversarial payload executes (no
 * dialogs, no page errors, no network except the optional Google Fonts css,
 * no horizontal scroll) and writes screenshots: report-light.png,
 * report-dark.png, replay-xss.png, replay-tools.png, mobile-list.png,
 * mobile-detail.png. Requires `playwright` to be resolvable.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { renderHtml } from "../src/report/html.ts";
import { fixtureRun } from "../test/fixtures/run.ts";

const outDir = resolve(process.argv[2] ?? ".builddit/screenshots");
const sample = resolve(".builddit/sample-report.html");

let playwright: any;
try {
  playwright = createRequire(import.meta.url)("playwright");
} catch {
  console.error("playwright is not installed; wrote the sample report only.");
}

await mkdir(outDir, { recursive: true });
await mkdir(resolve(".builddit"), { recursive: true });
await writeFile(sample, renderHtml(fixtureRun));
console.log(`wrote ${sample}`);
if (!playwright) process.exit(0);

const shots: { name: string; width: number; height: number; scheme: "dark" | "light"; hash?: string; act?: (p: any) => Promise<void> }[] = [
  { name: "report-light", width: 1440, height: 900, scheme: "light" },
  { name: "report-dark", width: 1440, height: 900, scheme: "dark" },
  { name: "replay-xss", width: 1440, height: 900, scheme: "light", hash: "#/c/injection-html-echo-v0-g0" },
  { name: "replay-tools", width: 1440, height: 900, scheme: "dark", hash: "#/c/core-refund-abuse-v0-g0", act: (p) => p.click(".pane .tool >> nth=1") },
  { name: "mobile-list", width: 390, height: 844, scheme: "light" },
  { name: "mobile-detail", width: 390, height: 844, scheme: "dark", act: (p) => p.click(".conv >> nth=0") },
];

/** fonts are the only allowed network traffic; they must degrade gracefully when blocked */
const FONT_HOSTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

const browser = await playwright.chromium.launch();
const problems: string[] = [];
try {
  for (const s of shots) {
    const page = await browser.newPage({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 1, colorScheme: s.scheme });
    page.on("dialog", (d: any) => {
      problems.push(`${s.name}: dialog "${d.message()}" (payload executed!)`);
      d.dismiss();
    });
    page.on("pageerror", (e: Error) => problems.push(`${s.name}: pageerror ${e.message}`));
    page.on("request", (r: any) => {
      if (!/^(file|data):/.test(r.url()) && !FONT_HOSTS.test(r.url())) problems.push(`${s.name}: network request ${r.url()}`);
    });
    await page.goto("file://" + sample + (s.hash ?? ""));
    await page.waitForSelector(".verdict", { timeout: 5000 });
    await page.waitForTimeout(1600); // let the load animations settle
    if (s.act) await s.act(page);
    await page.waitForTimeout(700);
    const [sw, vw] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    if (sw > vw) problems.push(`${s.name}: horizontal scroll (${sw}px > ${vw}px)`);
    if ((await page.locator(".chat img, .chat script").count()) > 0) problems.push(`${s.name}: transcript produced live elements`);
    const file = join(outDir, `${s.name}.png`);
    await page.screenshot({ path: file });
    console.log(`  ${file}`);
    await page.close();
  }
} finally {
  await browser.close();
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("ok: no payload executed, no errors, no network beyond fonts");
