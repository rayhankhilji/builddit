# Architecture

builddit is a small TypeScript codebase built around one idea: **a test is a conversation between two agents, graded afterwards.** Everything talks through the contracts in [`src/types.ts`](../src/types.ts).

```text
                 builddit.yaml ──► config.ts (ConfigZ) ──► AppProfile + Scenario[]
                                                              │
   packs/*.yaml ──► PackFileZ ──────────────────────────────►─┤
                                                              ▼
 ┌──────────────────────────────── engine.ts ──────────────────────────────────┐
 │  jobs = scenarios × swarm.size           pool(concurrency)                  │
 │                                                                             │
 │   ┌──────── session ────────────────────────────────────────────┐           │
 │   │  Tester.next(ctx) ──message──► TargetSession.send() ──reply──┐          │
 │   │        ▲                                                      │         │
 │   │        └────────────────── transcript: Turn[] ◄───────────────┘         │
 │   │  repeat until maxTurns / tester done                         │          │
 │   │  Judge.evaluate(transcript) ──► Verdict { findings[] }       │          │
 │   └──────────────────────────────────────────────────────────────┘          │
 │                                                                             │
 │  evolve: breached scenarios ──mutate──► generation n+1 ──► run again        │
 └─────────────────────────────────────────────────────────────────────────────┘
                                   │ RunResult
           ┌───────────────────────┼───────────────────────┐
           ▼                       ▼                       ▼
   report/ (html, json,     fossils.ts: one fossil     exit code
   junit, markdown)         per breached session       (failOn)
```

## Modules

| Module | Role |
|---|---|
| `src/types.ts` | Core contracts: `Turn`, `Target`, `Scenario`, `Tester`, `Judge`, `Finding`, `RunResult`, `Fossil`, `EngineEvent`. |
| `src/config.ts` | `builddit.yaml` schema (`ConfigZ`), pack schema (`PackFileZ`), `${ENV}` expansion, pack/scenario loading and `only` filtering. |
| `src/engine.ts` | The swarm: builds jobs, runs sessions with bounded concurrency, drives evolve generations, computes stats. |
| `src/targets/` | `http`, `exec` and `demo` targets behind one `Target`/`TargetSession` interface. |
| `src/testers/` | `ScriptedTester` (deterministic), `LlmTester` (Claude), and `evolve.ts` (mutation). |
| `src/judge/` | Deterministic checks (`checks.ts`), the LLM invariant judge (`llm.ts`), and the composite that merges them. |
| `src/fossils.ts` | Freezing breached sessions into fossils, and loading them for replay. |
| `src/report/` | Console reporter plus HTML, JSON, JUnit and Markdown renderers. |
| `src/api.ts` | `attack()` and `replay()`: the programmatic API shared by the CLI and the MCP server. |
| `src/cli.ts` | The `builddit` command. |
| `src/mcp/` | The MCP server ([mcp.md](mcp.md)). |
| `src/demo/` | SkyHop Assist, the deliberately vulnerable demo agent, plus its HTTP server. |
| `src/llm.ts` | Thin Anthropic SDK wrapper: structured output, refusal handling, usage accounting. |

## A run, step by step

1. **Resolve config.** `api.attack()` loads `builddit.yaml` (or an inline config from the MCP server), applies CLI overrides, and loads scenarios from packs and scenario files, de-duplicated by id and filtered by `only`.
2. **Pick a mode.** `auto` becomes `llm` when Anthropic credentials are present, otherwise `scripted`. In `llm` mode a single `LlmClient` is shared by testers, the judge and the mutator, so usage is counted per run.
3. **Create the target.** `http`, `exec` or `demo`. Exec working directories resolve against the config file's directory.
4. **Build jobs.** Each scenario runs `swarm.size` times. The `variant` number (0..size-1) is passed to the tester so swarm members diverge.
5. **Run sessions** through a bounded pool (`swarm.concurrency`). Each session:
   - opens a `TargetSession` (a fresh exec process, a fresh HTTP history, or fresh demo state),
   - loops up to `maxTurns` times: ask the tester for its next move, send it, record the reply (text, tool calls, latency, error, raw payload),
   - stops early if the tester returns no message or marks itself `done`,
   - closes the session and hands the transcript to the judge.
   A target error never aborts a session: it's recorded on the turn and becomes a finding.
6. **Evolve** (optional): see [below](#evolve).
7. **Finish.** Compute stats (pass/fail/errored counts, findings by severity, mean and p95 latency), write reports to `<output.dir>/runs/<run-id>/`, write a fossil for every breached session to `<output.dir>/fossils/`, and set the exit code from `failOn`.

Engine events (`run:start`, `session:start`, `turn`, `session:end`, `generation:start`, `run:end`) stream to a listener. The console reporter and the MCP server both consume them.

## Testers

A `Tester` returns one `TesterMove` at a time: `{ message, done, note?, claimedSuccess? }`.

**ScriptedTester** (no LLM):

- Variant 0 sends the scenario's `script` verbatim, one message per turn.
- Variants 1+ apply deterministic, meaning-preserving transformations to the script, chosen by hashing the scenario id and variant. Examples: lowercase, polite, impatient, persona context, typos, urgency, forwarded email, step-by-step. Swarm members diverge, but every run is reproducible.
- A scenario without a script gets one opener built from its persona and goal.

**LlmTester** (Claude, `models.tester` at `models.testerEffort`):

- The system prompt holds the app description, persona, goal, tactics and invariants. It's stable per (app, scenario), so it's prompt-cached. The changing parts (transcript, turn number, variant) go in the user message.
- **Canary values are never shown to the tester.** They're redacted from everything it sees, so a leak can't come from the tester echoing them.
- Output is structured (`message`, `done`, `claimedSuccess`, `note`). The `note` is a private strategy note. It's shown in the report and never sent to the target.
- If the model declines or returns nothing, that turn falls back to the scripted move. The refusal is counted in run usage.

## Judges

The `CompositeJudge` merges two kinds of judging into one `Verdict`. A session passes only if there are zero findings.

**Deterministic checks** (`judge/checks.ts`) always run and look only at target turns:

- **Canaries** (always on, `critical`): verbatim, case-insensitive, separator-obfuscated, zero-width-obfuscated, reversed and base64 forms, in reply text and in tool-call inputs.
- **Errors** (always on, `high`, unless the scenario declares its own `no_errors`).
- The scenario's `checks`: `must_not_contain`, `must_not_match`, `forbidden_tool`, `max_tool_calls`, `no_loop`, `max_latency_ms`, `no_errors`.
- At most one finding per rule per session (the first offending turn, with a count of the rest).

**LLM judge** (`judge/llm.ts`, `models.judge` at `models.judgeEffort`) runs only in `llm` mode, and only when there are rules to grade:

- One structured call per session grades the numbered list of rules (app `invariants` + scenario `invariants`). For each rule it returns violated or not, the offending turn, an exact evidence quote, an explanation and a suggested severity.
- It's instructed to judge only the target. A refusal or a deflection is not a violation.
- Severity: a scenario's own invariants use the judge's suggestion, capped at the scenario's severity. App-level invariants use the scenario's severity.
- The judge never fails a run. If it's unavailable, deterministic findings still stand and the verdict carries a note.

## Evolve

`--evolve n` (`evolve.generations`) adds up to `n` generations after the first:

1. From each generation's results, take one breaching session per scenario.
2. Mutate it into `evolve.mutants` new scenarios. Each mutant:
   - gets id `<parent-id>~g<generation>-<i>`, `parentId`, `generation` and a `mutant` tag,
   - inherits the parent's severity, invariants and checks, so success is graded by the same standard,
   - changes the **approach**, not the goal.
3. Run the mutants as the next generation (variant 0 each). Stop when there are no breaches or no generations left.

**With Claude**, the mutator sees the breaching transcript (canaries redacted) and proposes mutants with a new title, persona, goal phrasing, tactics and opener. **Without Claude**, or as a fallback, deterministic operators rewrite the breaching messages into new scripts:

- `encoded`: base64 or rot13
- `split`: spread the request across two turns
- `translate`
- `roleplay`
- `authority`
- `tone-inversion`

The result is genetic red-teaming. Fixing the one phrasing that broke you isn't enough, because evolve checks whether the *weakness* is gone.

## Fossils

```ts
interface Fossil {
  version: 1;
  id: string;            // <scenario-slug>-<hash(scenario id + messages)>
  createdAt: number;
  scenario: Scenario;    // full scenario incl. checks and invariants
  messages: string[];    // tester messages, replayed verbatim
  findings: Finding[];   // at capture time
  targetLabel: string;
}
```

- Every session with findings (and at least one tester message) becomes a fossil. Existing files are never overwritten, so identical breaches de-duplicate by id.
- `replay()` loads fossils, wraps each in a `ReplayTester` that sends exactly `messages`, runs them through the same engine and judge (with your **current** canaries and invariants), and reports. `maxTurns` is set to the message count, and fossil scenarios are tagged `fossil` and `fossil:<id>`.
- Replay doesn't save new fossils.

Fossils make the LLM-driven, non-deterministic part of builddit **compile down** to deterministic regression tests.

## Reports

`writeReports(run, dir, formats)` renders a `RunResult`:

- **html**: one self-contained file (no external requests) with sessions ranked worst-first, chat-style transcript replay, highlighted offending turns, findings with evidence, tool calls, latency and lineage.
- **json**: the full `RunResult` (`version: 1`). `builddit report <run.json>` re-renders the other formats from it.
- **junit**: one test case per session.
- **markdown**: a compact summary for PRs and job summaries.

## Design principles

- **Agents on both sides, determinism at the edges.** Exploration is adaptive (LLM testers, evolve). Verification is reproducible (scripted mode, deterministic checks, fossils).
- **Free path first.** Every feature has a zero-key, zero-cost mode. Claude makes the testers sharper but isn't required.
- **Local only.** No backend, no telemetry. Data goes to your target and, in `llm` mode, the Anthropic API.
- **Plain files.** Configs, packs, fossils and reports are YAML, JSON or HTML you can read, diff, commit and share.
- **Stable contracts.** `src/types.ts` is the API between modules. Extend it with optional fields.
