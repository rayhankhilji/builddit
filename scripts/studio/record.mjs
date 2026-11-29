// Films a studio scene frame by frame and encodes it.
//   node scripts/studio/record.mjs demo report loop        -> site/media/<scene>.mp4 + .jpg poster
//   node scripts/studio/record.mjs demo --still 9.5 out.png  -> one frame (for checking)
// Requires ffmpeg on PATH. Run scripts/studio/capture.mjs first.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const FPS = 30;

const types = { ".html": "text/html", ".json": "application/json", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(here, path);
  if (!file.startsWith(here) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const args = process.argv.slice(2);
const stillAt = args.includes("--still") ? Number(args[args.indexOf("--still") + 1]) : null;
const stillOut = stillAt !== null ? args[args.indexOf("--still") + 2] : null;
const scenes = args.filter((a, i) => !a.startsWith("--") && !(stillAt !== null && i > args.indexOf("--still")));
const outDir = join(root, "site", "media");
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
for (const scene of scenes) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error(`[${scene}] page error:`, e.message));
  page.on("console", (m) => { if (m.type() === "warning" || m.type() === "error") console.error(`[${scene}] ${m.text()}`); });
  await page.goto(`${base}/studio.html?scene=${scene}`);
  await page.waitForFunction("window.READY === true", null, { timeout: 30000 });
  const duration = await page.evaluate("window.DURATION");
  const frames = Math.ceil(duration * FPS);
  const clip = { x: 0, y: 0, width: 1600, height: 1000 };

  if (stillAt !== null) {
    for (let f = 0; f <= Math.round(stillAt * FPS); f++) await page.evaluate((t) => window.seek(t), f / FPS);
    await page.screenshot({ path: stillOut, clip });
    console.log(`${scene}: still at ${stillAt}s of ${duration.toFixed(1)}s -> ${stillOut}`);
    await ctx.close();
    continue;
  }

  const mp4 = join(outDir, `${scene}.mp4`);
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
    "-c:v", "libx264", "-preset", "slow", "-tune", "animation", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-g", "60", mp4], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((res, rej) => ff.on("close", (c) => (c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`)))));
  for (let f = 0; f < frames; f++) {
    await page.evaluate((t) => window.seek(t), f / FPS);
    const png = await page.screenshot({ clip, type: "png", optimizeForSpeed: true });
    if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once("drain", r));
    if (f % 60 === 0) process.stdout.write(`\r${scene}: frame ${f}/${frames}`);
  }
  ff.stdin.end();
  await done;
  await page.screenshot({ path: join(outDir, `${scene}.jpg`), clip, type: "jpeg", quality: 88 });
  console.log(`\r${scene}: ${frames} frames, ${duration.toFixed(1)}s -> ${mp4} (${(statSync(mp4).size / 1e6).toFixed(2)} MB)`);
  await ctx.close();
}
await browser.close();
server.close();
