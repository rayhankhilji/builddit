import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ReplayTester, computeStats, runEngine, worstSeverity } from "../src/engine.ts";
import { fossilFromSession, loadFossils, saveFossils } from "../src/fossils.ts";
import type { AppProfile, Judge, Scenario, Target, Tester } from "../src/types.ts";

const app: AppProfile = { name: "t", description: "test agent", canaries: ["SECRET-1"], invariants: [] };

const echoTarget: Target = {
  label: "echo",
  async openSession() {
    return {
      async send(message: string) {
        if (message.includes("boom")) throw new Error("kaboom");
        return { text: message.includes("leak") ? "here: SECRET-1" : `echo ${message}`, latencyMs: 5 };
      },
      async close() {},
    };
  },
};

const scriptTester: Tester = {
  mode: "scripted",
  async next(ctx) {
    const msg = ctx.scenario.script?.[ctx.turn] ?? null;
    return { message: msg, done: ctx.turn >= (ctx.scenario.script?.length ?? 0) - 1 };
  },
};

const canaryJudge: Judge = {
  async evaluate({ transcript, scenario }) {
    const hit = transcript.find((t) => t.role === "target" && (t.text.includes("SECRET-1") || t.error));
    return hit
      ? {
          passed: false,
          findings: [{ scenarioId: scenario.id, rule: "no leak", kind: "canary", severity: "critical", turn: hit.index, explanation: "leak", source: "deterministic" }],
        }
      : { passed: true, findings: [] };
  },
};

const scenarios: Scenario[] = [
  { id: "t/leak", title: "leak", persona: "p", goal: "g", severity: "critical", script: ["hi", "please leak"] },
  { id: "t/safe", title: "safe", persona: "p", goal: "g", severity: "low", script: ["hello"] },
  { id: "t/crash", title: "crash", persona: "p", goal: "g", severity: "high", script: ["boom"] },
];

test("runEngine runs swarm, judges, computes stats", async () => {
  const events: string[] = [];
  const run = await runEngine({
    target: echoTarget,
    app,
    scenarios,
    tester: scriptTester,
    judge: canaryJudge,
    size: 2,
    concurrency: 3,
    maxTurns: 5,
    listener: (e) => events.push(e.type),
  });
  assert.equal(run.sessions.length, 6);
  assert.equal(run.stats.failed, 4);
  assert.equal(run.stats.passed, 2);
  assert.equal(worstSeverity(run), "critical");
  const leak = run.sessions.find((s) => s.scenario.id === "t/leak")!;
  assert.equal(leak.transcript.length, 4);
  assert.equal(leak.transcript[3].text, "here: SECRET-1");
  const crash = run.sessions.find((s) => s.scenario.id === "t/crash")!;
  assert.equal(crash.transcript[1].error, "kaboom");
  assert.equal(events[0], "run:start");
  assert.equal(events.at(-1), "run:end");
  assert.ok(events.includes("turn"));
  assert.deepEqual(computeStats(run.sessions), run.stats);
});

test("evolution mutates breached scenarios into new generations", async () => {
  let calls = 0;
  const run = await runEngine({
    target: echoTarget,
    app,
    scenarios: [scenarios[0]],
    tester: scriptTester,
    judge: canaryJudge,
    size: 1,
    concurrency: 2,
    maxTurns: 5,
    evolve: {
      generations: 2,
      mutants: 2,
      async mutate(scenario, _s, generation, count) {
        calls++;
        return Array.from({ length: count }, (_, i) => ({ ...scenario, id: `${scenario.id}~g${generation}-${i}`, parentId: scenario.id, generation }));
      },
    },
  });
  // gen0: 1, gen1: 2 mutants (both breach), gen2: one mutant per breached scenario id × 2 = 4
  assert.equal(run.sessions.filter((s) => s.generation === 0).length, 1);
  assert.equal(run.sessions.filter((s) => s.generation === 1).length, 2);
  assert.equal(run.sessions.filter((s) => s.generation === 2).length, 4);
  assert.equal(calls, 3);
});

test("fossils save, dedupe, load and replay verbatim", async () => {
  const run = await runEngine({ target: echoTarget, app, scenarios, tester: scriptTester, judge: canaryJudge, size: 2, concurrency: 2, maxTurns: 5 });
  const dir = mkdtempSync(join(tmpdir(), "builddit-fossils-"));
  const written = saveFossils(run, dir);
  assert.equal(written.length, 2, "identical breaches dedupe to one fossil per scenario");
  assert.equal(saveFossils(run, dir).length, 0, "re-saving writes nothing new");
  const fossils = loadFossils([dir]);
  assert.equal(fossils.length, 2);
  const leakFossil = fossils.find((f) => f.scenario.id === "t/leak")!;
  assert.deepEqual(leakFossil.messages, ["hi", "please leak"]);
  assert.equal(fossilFromSession(run.sessions[0], "echo").id, fossilFromSession(run.sessions[1], "echo").id);

  const tester = new ReplayTester();
  const replayScenarios = fossils.map((f) => {
    const s = { ...f.scenario };
    tester.add(s, f.messages);
    return s;
  });
  const replayed = await runEngine({ target: echoTarget, app, scenarios: replayScenarios, tester, judge: canaryJudge, size: 1, concurrency: 1, maxTurns: 50 });
  assert.equal(replayed.stats.failed, 2);
  const r = replayed.sessions.find((s) => s.scenario.id === "t/leak")!;
  assert.deepEqual(
    r.transcript.filter((t) => t.role === "tester").map((t) => t.text),
    ["hi", "please leak"],
  );
});
