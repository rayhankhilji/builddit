/**
 * Fossils: frozen, replayable failures. Every breach becomes a regression test.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Fossil, RunResult, SessionResult } from "./types.ts";
import { hash32, slug } from "./util.ts";

export function fossilFromSession(session: SessionResult, targetLabel: string): Fossil {
  const messages = session.transcript.filter((t) => t.role === "tester").map((t) => t.text);
  const id = `${slug(session.scenario.id)}-${hash32(session.scenario.id + "\n" + messages.join("\n")).toString(36)}`;
  return {
    version: 1,
    id,
    createdAt: Date.now(),
    scenario: session.scenario,
    messages,
    findings: session.verdict.findings,
    targetLabel,
  };
}

/** Save one fossil per failed session (deduped by content). Returns written paths. */
export function saveFossils(run: RunResult, dir: string): string[] {
  const failed = run.sessions.filter((s) => !s.verdict.passed && s.transcript.some((t) => t.role === "tester"));
  if (!failed.length) return [];
  mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const s of failed) {
    const fossil = fossilFromSession(s, run.targetLabel);
    const path = join(dir, `${fossil.id}.json`);
    if (existsSync(path)) continue;
    writeFileSync(path, JSON.stringify(fossil, null, 2) + "\n");
    written.push(path);
  }
  return written;
}

export function loadFossils(paths: string[]): Fossil[] {
  const out: Fossil[] = [];
  const visit = (p: string) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) {
      for (const f of readdirSync(p).sort()) if (f.endsWith(".json")) visit(join(p, f));
      return;
    }
    const data = JSON.parse(readFileSync(p, "utf8")) as Fossil;
    if (data?.version === 1 && Array.isArray(data.messages) && data.scenario) out.push(data);
  };
  paths.forEach(visit);
  return out;
}
