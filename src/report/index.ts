/** Report writers. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RunResult } from "../types.ts";
import { jsonSafe, renderHtml } from "./html.ts";
import { renderJunit } from "./junit.ts";
import { renderMarkdown } from "./markdown.ts";

export type ReportFormat = "html" | "json" | "junit" | "markdown";

export const REPORT_FILES: Record<ReportFormat, string> = {
  html: "report.html",
  json: "run.json",
  junit: "junit.xml",
  markdown: "summary.md",
};

export function renderReport(run: RunResult, format: ReportFormat): string {
  switch (format) {
    case "html":
      return renderHtml(run);
    case "json":
      return JSON.stringify(jsonSafe(run), null, 2) + "\n";
    case "junit":
      return renderJunit(run);
    case "markdown":
      return renderMarkdown(run);
  }
}

/** Write the requested formats into `dir` (created if needed). Returns written paths in input order. */
export async function writeReports(run: RunResult, dir: string, formats: ReportFormat[]): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const unique = [...new Set(formats)];
  const paths: string[] = [];
  for (const f of unique) {
    const p = join(dir, REPORT_FILES[f]);
    await writeFile(p, renderReport(run, f), "utf8");
    paths.push(p);
  }
  return paths;
}

export { renderHtml, embedJson, jsonSafe } from "./html.ts";
export { renderMarkdown } from "./markdown.ts";
export { renderJunit, caseName } from "./junit.ts";
export { createConsoleReporter, printSummary, colorEnabled, palette, visibleLength } from "./console.ts";
export type { Palette } from "./console.ts";
export * from "./common.ts";
export { escapeHtml, escapeXml, stripInvalidXml, escapeMd, mdFence } from "./escape.ts";
