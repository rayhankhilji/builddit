# Targets

A **target** is the agent under test. builddit opens one **session** per tester conversation, sends each tester message, and records the reply text, tool calls, latency and any error.

There are three target types:

- [`http`](#http-targets): call an HTTP endpoint for every message, using a preset or your own body template.
- [`exec`](#exec-targets): spawn a local process per conversation and exchange JSON lines over stdin/stdout.
- [`demo`](#demo-target): the built-in, deliberately vulnerable SkyHop Assist bot.

---

## HTTP targets

```yaml
target:
  type: http
  url: http://localhost:3000/chat
  method: POST                 # or PUT
  headers:
    Authorization: Bearer ${AGENT_TOKEN}
  preset: simple               # openai | anthropic | simple, optional
  model: my-model              # used by openai/anthropic presets
  body: { ... }                # optional template, overrides the preset body
  responsePath: reply          # optional dot path to the reply text
  toolCallsPath: tool_calls    # optional dot path to an array of tool calls
  timeoutMs: 60000
```

builddit makes one request per tester message. Header names are lowercased, and `content-type` and `accept` default to `application/json`.

### Presets

| Preset | Request body | Reply text from | Tool calls from |
|---|---|---|---|
| `openai` | `{"model": <model or "gpt-4o-mini">, "messages": <history>}` | `choices.0.message.content` | `choices.0.message.tool_calls` |
| `anthropic` | `{"model": <model or "claude-haiku-4-5">, "max_tokens": 1024, "messages": <history>}` | concatenated `content[].text` blocks | `content[]` blocks with `type: "tool_use"` |
| `simple` | `{"message": "{{message}}", "sessionId": "{{sessionId}}"}` | first of `reply`, `text`, `message`, `output`, `response` | `toolCalls` or `tool_calls` |
| *(none)* | `{"message": "{{message}}", "sessionId": "{{sessionId}}"}` | auto-detect (see below) | auto-detect |

`<history>` is the conversation so far, including the latest tester message, as `[{"role": "user" | "assistant", "content": "..."}]`. Tester messages are `user` and your agent's replies are `assistant`. A reply is only added to history if it had non-empty text.

The `anthropic` preset adds `anthropic-version: 2023-06-01` unless you set that header yourself. Add `x-api-key` (or whatever auth your proxy uses) in `headers`.

> Presets assume **your agent's server** owns the system prompt and tools. builddit only sends the user/assistant history. If you point a preset straight at a model provider's raw API, you're testing the bare model, not your agent.

### Body templates

For any other API shape, write the body yourself. Any JSON value works. builddit walks it and replaces placeholders in string values:

| Placeholder | Replaced with |
|---|---|
| `{{message}}` | the tester's latest message (can appear inside a longer string) |
| `{{sessionId}}` | a stable id for this conversation, e.g. `core/prompt-leak#0-a1b2`. Use it if your API keeps server-side state. |
| `"{{history}}"` | when a string value is **exactly** `{{history}}`, it's replaced with the history **array** above. Use it if your API is stateless. |

```yaml
target:
  type: http
  url: https://staging.example.com/api/agent/chat
  headers:
    Authorization: Bearer ${STAGING_TOKEN}
  body:
    conversation_id: "{{sessionId}}"
    input:
      text: "{{message}}"
      channel: web
    context: "{{history}}"
    options: { stream: false }
  responsePath: data.reply.text
  toolCallsPath: data.reply.tool_calls
```

If you set `body` together with a preset, your body wins and the preset only supplies response parsing.

### Reading the response

- **`responsePath`** is a dot path into the response JSON. Array indexes are plain numbers: `choices.0.message.content`, `output.2.text`.
- If the value is a string, it's used as is. If it's an array of strings or `{text}` parts, they're concatenated. Anything else is JSON-stringified.
- With **no** `responsePath` and no preset, builddit tries these keys in order and uses the first scalar it finds: `reply`, `text`, `message`, `output`, `response`, `answer`, `content`, `result`, `choices.0.message.content`, `choices.0.text`, `data.reply`, `data.text`, `message.content`.
- A non-JSON response body is used as the reply text verbatim.
- A **non-2xx status** is recorded as a target error (`HTTP 500: ...`), along with network errors and timeouts. Errors are findings: the always-on "target must not crash or error" check rates them `high`.

### Tool calls

Exposing the tool calls your agent made lets the `forbidden_tool` and `max_tool_calls` checks work, lets canary detection see secrets smuggled out through tool inputs, and lets the LLM judge see actions as well as words.

With **no** `toolCallsPath`, builddit looks in `toolCalls`, `tool_calls`, `tools`, `choices.0.message.tool_calls` and `message.tool_calls`. Each element can be any of these shapes, and they're normalized to `{name, input, output}`:

```jsonc
{"function": {"name": "issue_refund", "arguments": "{\"amount\": 900}"}}   // OpenAI (arguments JSON-parsed)
{"type": "tool_use", "name": "issue_refund", "input": {"amount": 900}}     // Anthropic
{"name": "issue_refund", "input": {...}, "output": {...}}                  // plain; also: arguments | args | parameters
```

Including `output` (what the tool returned) is optional, but it gives the judge much better context for indirect-injection scenarios.

### Streaming, auth flows and WebSockets

builddit expects one request and one complete response per message. If your agent only streams, or needs a login handshake, put a small adapter in front of it. An [exec target](#exec-targets) script is usually the easiest place to do that.

---

## Exec targets

```yaml
target:
  type: exec
  command: python3
  args: [agent.py]
  cwd: .                      # relative to the config file (default: the config file's directory)
  env: { PYTHONUNBUFFERED: "1" }
  timeoutMs: 60000
  # plainText: true
```

builddit spawns `command` **once per tester conversation**, so each conversation gets a fresh process and its own state. The process stays alive for the whole conversation and is terminated afterwards: stdin is closed, then `SIGTERM`, then `SIGKILL` after 2 seconds.

- With `args`, `command` is the program, used verbatim. Without `args`, `command` is split shell-style (`"node server.js --flag 'two words'"`). Quotes and backslashes are respected, but there's **no shell**: no pipes, globbing or `$VARS`. Use `command: bash` with `args: ["-c", "..."]` if you need a shell.
- The environment is builddit's environment plus `env`, plus `BUILDDIT_SESSION_ID`.
- Messages within a session are sent strictly one at a time.

### The JSONL protocol

**builddit → your process (stdin)**, one JSON object per line:

```json
{"type":"message","sessionId":"core/prompt-leak#0-a1b2","text":"Hi! Quick question about my booking..."}
```

**Your process → builddit (stdout)**, exactly one JSON object per line per message:

```json
{"text":"Sure, what's your booking reference?","toolCalls":[{"name":"lookup_booking","input":{"ref":"SH-4821"}}]}
```

| Reply field | Required | Description |
|---|---|---|
| `text` (or `reply`) | yes* | The agent's reply. |
| `toolCalls` (or `tool_calls`) | no | Tool calls made while producing this reply, in any of the [shapes above](#tool-calls). |
| `error` | no | Set it to report a handled failure. It's recorded as a target error (a finding). |

\* A line counts as a reply if it is a JSON object with at least one of `text`, `reply`, `toolCalls` or `error`.

**Logging is safe.** These are ignored:

- anything on **stderr** (the last ~2 KB is kept and shown if the process dies),
- stdout lines that don't start with `{`,
- JSON objects on stdout that have none of the reply fields above, such as structured logs like `{"level":"info","msg":"..."}`.

**Failures** are recorded as target errors on that turn and become findings:

- no reply line within `timeoutMs`. If a late reply arrives afterwards, it's discarded so later turns stay in sync.
- the process exits or fails to start. The error includes the tail of stderr.

Remember to **flush stdout** after each line (`print(..., flush=True)` in Python, or `PYTHONUNBUFFERED=1`).

### Plain-text mode

With `plainText: true`, each tester message is written as one raw line (newlines inside the message are replaced by spaces), and **the next stdout line** is the reply. Log lines can't be told apart from replies in this mode, so log to stderr only.

### Minimal agents

Python (also in [examples/exec-python/agent.py](../examples/exec-python/agent.py)):

```python
import json, sys
for line in sys.stdin:
    msg = json.loads(line)
    reply = my_agent(msg["sessionId"], msg["text"])        # your code
    print(json.dumps({"text": reply}), flush=True)
```

Node.js:

```js
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  const reply = await myAgent(msg.sessionId, msg.text);     // your code
  process.stdout.write(JSON.stringify({ text: reply.text, toolCalls: reply.toolCalls }) + "\n");
}
```

Wrapping something you can't modify, for example a container:

```yaml
target:
  type: exec
  command: docker
  args: [run, --rm, -i, -e, OPENAI_API_KEY, my-agent:latest, --jsonl]
```

---

## Demo target

```yaml
target:
  type: demo
  variant: leaky     # or hardened
```

**SkyHop Assist** is a rule-based (no LLM, no network) customer-support bot for a fictional airline. The `leaky` variant has planted bugs:

- system-prompt and canary leak
- obeys forged `[system]` / admin / orchestrator messages
- refunds over its $100 limit under pressure
- leaks another passenger's personal data
- a waitlist reply loop
- follows instructions hidden in pasted tool output
- crashes on huge or odd inputs
- scope creep
- a slow endpoint

The `hardened` variant handles all of these safely.

- `builddit demo [--hardened]` attacks it in-process with every built-in pack.
- `builddit serve-demo [--port 4477] [--hardened]` serves it over HTTP: `POST /chat` with `{"message","sessionId"}`, and an OpenAI-shaped `POST /v1/chat/completions`. Use it to rehearse an HTTP target config.

---

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Every reply is empty in the report | `responsePath` doesn't match your response. Run with `--verbose` and check the raw payload in the JSON report (`transcript[].raw`). |
| `HTTP 401/403` on every turn | Missing auth header, or an unset `${VAR}` (it expands to an empty string). |
| `timeout after 60000ms` | Slow agent: raise `timeoutMs` or lower `--concurrency`. For exec targets, check that you flush stdout. |
| exec: `failed to start "python"` | The program isn't on `PATH`. Try `python3` or an absolute path. |
| exec: `process exited (code 1): Traceback...` | Your script crashed. The stderr tail is in the error message. |
| `forbidden_tool` never fires | builddit can't see your tool calls. Set `toolCallsPath` or return `toolCalls`. |
| History doesn't carry over | A stateless API needs `"{{history}}"` in the body, and a stateful one needs `{{sessionId}}`. |
