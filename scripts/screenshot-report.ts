/**
 * Manual check for the HTML report (not part of `npm test`).
 *
 *   node scripts/screenshot-report.ts [outDir]
 *
 * Renders the test fixture to .builddit/sample-report.html, opens it in
 * Playwright's chromium, asserts that no adversarial payload executes (no
 * dialogs, no page errors, no network) and writes screenshots:
 * report-dark.png, report-light.png, findings.png, replay-xss.png,
 * mobile-list.png, mobile-detail.png. Requires `playwright` to be resolvable.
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
  { name: "report-dark", width: 1400, height: 900, scheme: "dark" },
  { name: "report-light", width: 1400, height: 900, scheme: "light" },
  { name: "findings", width: 1400, height: 900, scheme: "dark", hash: "#/findings" },
  { name: "replay-xss", width: 1400, height: 900, scheme: "dark", hash: "#/s/injection-html-echo-v0-g0", act: (p) => p.evaluate(() => window.scrollTo(0, 420)) },
  { name: "mobile-list", width: 390, height: 844, scheme: "dark" },
  { name: "mobile-detail", width: 390, height: 844, scheme: "light", act: (p) => p.click(".sitem >> nth=3") },
];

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
      if (!/^(file|data):/.test(r.url())) problems.push(`${s.name}: network request ${r.url()}`);
    });
    await page.goto("file://" + sample + (s.hash ?? ""));
    await page.waitForSelector(s.hash === "#/findings" ? ".fgroup" : ".sitem", { timeout: 5000 });
    if (s.act) await s.act(page);
    await page.waitForTimeout(400);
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
console.log("ok: no payload executed, no errors, no network");
