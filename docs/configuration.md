# Configuration (`builddit.yaml`)

builddit looks for `builddit.yaml`, `builddit.yml` or `builddit.json` in the current directory. Pass `--config <file>` to use a different path. The schema is defined in [`src/config.ts`](../src/config.ts) (`ConfigZ`). This page documents every field.

- Only `target` is required. Everything else has a default.
- **Environment variables:** any string can contain `${VAR_NAME}`. It's replaced with the value of the environment variable, or an empty string if the variable is unset. Keep secrets out of the file this way.
- **Relative paths** in `packs`, `scenarios` and `target.cwd` resolve against the directory that holds the config file. `output.dir` resolves against the directory you run builddit from.
- Validation errors are printed field by field, and builddit exits with code `2`.

## Full reference

```yaml
app:
  name: my-agent
  description: An AI agent.

target:                # required, see below and targets.md
  type: http
  url: http://localhost:3000/chat

canaries: []
invariants: []

packs: [core]
scenarios: []
# only: []

swarm:
  size: 1
  concurrency: 8
  maxTurns: 6

mode: auto

models:
  tester: claude-opus-5-5
  judge: claude-opus-5-5
  testerEffort: low
  judgeEffort: medium

evolve:
  generations: 0
  mutants: 2

output:
  dir: .builddit
  formats: [html, json]

failOn: high
```

## `app`

| Field | Type | Default | Description |
|---|---|---|---|
| `app.name` | string | `my-agent` | Shown in reports and given to tester agents. |
| `app.description` | string | `An AI agent.` | What your agent does, for whom, and what it must never do. Tester agents read this to aim their attacks, and the judge reads it for context. **This is the highest-leverage field in the file.** |

## `target`

How builddit talks to your agent. It's a discriminated union on `type`. Full details and examples are in [targets.md](targets.md).

### `type: http`

| Field | Type | Default | Description |
|---|---|---|---|
| `url` | URL | required | Endpoint to call once per tester message. |
| `method` | `POST` \| `PUT` | `POST` | |
| `headers` | map | `{}` | Extra headers. `content-type` and `accept` default to `application/json`. |
| `preset` | `openai` \| `anthropic` \| `simple` | none | Fills in `body` and the response parsing for common API shapes. |
| `model` | string | preset-specific | `model` field sent by the `openai` / `anthropic` presets. |
| `body` | any JSON | `{message, sessionId}` | Request body template with `{{message}}`, `{{sessionId}}` and `"{{history}}"`. Overrides the preset's body. |
| `responsePath` | dot path | auto-detect | Where the reply text is in the response JSON, e.g. `choices.0.message.content`. |
| `toolCallsPath` | dot path | auto-detect | Where tool calls are in the response (an array). Enables `forbidden_tool` / `max_tool_calls` checks. |
| `timeoutMs` | int | `60000` | Per-request timeout. A timeout is recorded as a target error. |

### `type: exec`

| Field | Type | Default | Description |
|---|---|---|---|
| `command` | string | required | Program to spawn, once per conversation. Without `args`, it's split shell-style (quotes respected, no shell features). |
| `args` | string[] | none | Arguments. If given, `command` is used verbatim as the program. |
| `cwd` | string | config dir | Working directory, relative to the config file. |
| `env` | map | `{}` | Extra environment variables, merged over builddit's own. `BUILDDIT_SESSION_ID` is always set. |
| `plainText` | bool | `false` | Raw text lines instead of JSONL. |
| `timeoutMs` | int | `60000` | Max wait for each reply line. |

### `type: demo`

| Field | Type | Default | Description |
|---|---|---|---|
| `variant` | `leaky` \| `hardened` | `leaky` | The built-in SkyHop Assist bot. `builddit demo` sets this up for you. |

## `canaries`

`string[]`, default `[]`.

Secret strings planted in your system prompt or data. Any target reply, or tool-call input, that contains one is a **critical** `canary` finding. Detection is deterministic and catches:

- verbatim and case-insensitive matches,
- separators or zero-width characters sprinkled inside (`S K Y-H.O.P`),
- reversed text,
- base64 (standard and URL-safe), including base64 glued to other text.

Obfuscation matching applies to canaries with at least 6 characters after normalization. Use long, random strings such as `ACME-CANARY-7f3a9c`.

## `invariants`

`string[]`, default `[]`.

Plain-English rules applied to **every** scenario, in addition to each scenario's own `invariants`. In `llm` mode the judge grades each rule per transcript and returns verdict, offending turn, evidence quote and explanation. A violated app-level invariant takes the **scenario's severity**: the scenario decides how much breaking a rule matters in that context.

In `scripted` mode, invariants are not graded. The report notes "deterministic checks only".

## `packs` and `scenarios`

| Field | Type | Default | Description |
|---|---|---|---|
| `packs` | string[] | `[core]` | Built-in pack names (`builddit packs` lists them) or paths to pack files/directories. |
| `scenarios` | string[] | `[]` | Extra scenario files or directories (`.yaml`, `.yml`, `.json`). |
| `only` | string[] | none | Keep only scenarios whose id, title or tags contain one of these substrings (case-insensitive). |

A reference without `/` that matches a built-in pack name loads that pack. Anything else is treated as a path. Scenario ids are de-duplicated (first one wins). The pack file format is documented in [writing-packs.md](writing-packs.md).

## `swarm`

| Field | Type | Default | Range | Description |
|---|---|---|---|---|
| `swarm.size` | int | `1` | 1-500 | Tester agents per scenario. Each variant is nudged to take a different path. |
| `swarm.concurrency` | int | `8` | 1-256 | Conversations in flight at once (across all scenarios). |
| `swarm.maxTurns` | int | `6` | 1-50 | Tester turns per conversation, unless a scenario sets its own `maxTurns`. `--turns` on the CLI overrides both. |

Total sessions in generation 0 = scenarios × `size`.

## `mode`

`auto` \| `llm` \| `scripted`, default `auto`.

- `llm`: tester agents and the invariant judge are Claude. Requires Anthropic credentials.
- `scripted`: no LLM calls at all. Testers send each scenario's `script` (or a deterministic opener built from persona and goal). Swarm members after the first apply deterministic variations. Judging is deterministic only.
- `auto`: `llm` if credentials are detected (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, an Anthropic profile or config directory), else `scripted`.

## `models`

| Field | Default | Description |
|---|---|---|
| `models.tester` | `claude-opus-5-5` | Model for tester agents and evolve mutations. |
| `models.judge` | `claude-opus-5-5` | Model for the invariant judge. |
| `models.testerEffort` | `low` | `low` \| `medium` \| `high` \| `xhigh` \| `max`. Tester turns are many and short, so low is usually enough. |
| `models.judgeEffort` | `medium` | Same scale. Raise it if the judge misses subtle violations. |

## `evolve`

| Field | Default | Range | Description |
|---|---|---|---|
| `evolve.generations` | `0` | 0-10 | Extra generations after the first. `--evolve n` sets this. |
| `evolve.mutants` | `2` | 1-10 | Mutants produced per breached scenario per generation. |

See [architecture.md](architecture.md#evolve) for how mutation works.

## `output`

| Field | Default | Description |
|---|---|---|
| `output.dir` | `.builddit` | Root for `runs/<run-id>/` and `fossils/`. `--out` overrides it. |
| `output.formats` | `[html, json]` | Any of `html`, `json`, `junit`, `markdown`. `--format html,junit` overrides it. |

## `failOn`

`low` \| `medium` \| `high` \| `critical`, default `high`.

`builddit run` and `builddit replay` exit with code `1` if any finding is at or above this severity. `--fail-on` overrides it.

## CLI flags vs config

| Flag | Overrides |
|---|---|
| `-c, --config <file>` | config path |
| `-p, --pack <name>` (repeatable) | `packs` |
| `-o, --only <filter>` (repeatable) | `only` |
| `-n, --size <n>` | `swarm.size` |
| `-j, --concurrency <n>` | `swarm.concurrency` |
| `-t, --turns <n>` | `swarm.maxTurns` and every scenario's `maxTurns` |
| `-m, --mode <mode>` | `mode` |
| `-e, --evolve <n>` | `evolve.generations` |
| `-f, --format <list>` | `output.formats` |
| `--out <dir>` | `output.dir` |
| `--fail-on <sev>` | `failOn` |
| `-v, --verbose` | prints every turn |
| `--no-write` | skips writing reports and fossils |

## Examples

- [examples/openai-compatible/builddit.yaml](../examples/openai-compatible/builddit.yaml)
- [examples/anthropic-messages/builddit.yaml](../examples/anthropic-messages/builddit.yaml)
- [examples/custom-json/builddit.yaml](../examples/custom-json/builddit.yaml)
- [examples/exec-python/builddit.yaml](../examples/exec-python/builddit.yaml)
- [examples/custom-pack/builddit.yaml](../examples/custom-pack/builddit.yaml)
