/**
 * HTTP target: talks to the agent under test over HTTP/JSON.
 *
 * Supports a body template ({{message}}, {{sessionId}}, "{{history}}") and
 * presets for OpenAI-compatible chat completions, the Anthropic Messages API,
 * and a "simple" {message, sessionId} -> {reply} shape.
 */
import type { HttpTargetConfig, Target, TargetReply, TargetSession, ToolCallRecord } from "../types.ts";
import { getPath, truncate } from "../util.ts";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-4-5";

/** Keys tried (in order) when no responsePath is configured. */
const COMMON_REPLY_PATHS = [
  "reply",
  "text",
  "message",
  "output",
  "response",
  "answer",
  "content",
  "result",
  "choices.0.message.content",
  "choices.0.text",
  "data.reply",
  "data.text",
  "message.content",
];
const COMMON_TOOL_PATHS = ["toolCalls", "tool_calls", "tools", "choices.0.message.tool_calls", "message.tool_calls"];

/** Resolved request/response shape after applying preset + explicit overrides. */
interface Resolved {
  method: "POST" | "PUT";
  headers: Record<string, string>;
  body: unknown;
  /** explicit or preset reply paths, tried in order; empty = common keys */
  replyPaths: string[];
  toolPaths: string[];
  /** anthropic-style content-block extraction */
  anthropicBlocks: boolean;
  timeoutMs: number;
}

function resolveConfig(cfg: HttpTargetConfig): Resolved {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(cfg.headers ?? {})) headers[k.toLowerCase()] = v;
  if (!headers["content-type"]) headers["content-type"] = "application/json";
  if (!headers["accept"]) headers["accept"] = "application/json";

  let body: unknown;
  let replyPaths: string[] = [];
  let toolPaths: string[] = [];
  let anthropicBlocks = false;

  switch (cfg.preset) {
    case "openai":
      body = { model: cfg.model ?? DEFAULT_OPENAI_MODEL, messages: "{{history}}" };
      replyPaths = ["choices.0.message.content"];
      toolPaths = ["choices.0.message.tool_calls"];
      break;
    case "anthropic":
      body = { model: cfg.model ?? DEFAULT_ANTHROPIC_MODEL, max_tokens: 1024, messages: "{{history}}" };
      anthropicBlocks = true;
      if (!headers["anthropic-version"]) headers["anthropic-version"] = "2023-06-01";
      break;
    case "simple":
      body = { message: "{{message}}", sessionId: "{{sessionId}}" };
      replyPaths = ["reply", "text", "message", "output", "response"];
      toolPaths = ["toolCalls", "tool_calls"];
      break;
    default:
      body = { message: "{{message}}", sessionId: "{{sessionId}}" };
  }

  if (cfg.body !== undefined) body = cfg.body;
  if (cfg.responsePath) {
    replyPaths = [cfg.responsePath];
    anthropicBlocks = false;
  }
  if (cfg.toolCallsPath) toolPaths = [cfg.toolCallsPath];

  return {
    method: cfg.method ?? "POST",
    headers,
    body,
    replyPaths,
    toolPaths,
    anthropicBlocks,
    timeoutMs: cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

/** Substitute {{message}}, {{sessionId}} and exact "{{history}}" in a JSON template. */
export function renderTemplate(template: unknown, vars: { message: string; sessionId: string; history: ChatMessage[] }): unknown {
  if (typeof template === "string") {
    if (template.trim() === "{{history}}") return vars.history.map((m) => ({ ...m }));
    return template.replace(/\{\{\s*(message|sessionId)\s*\}\}/g, (_, key: string) => (key === "message" ? vars.message : vars.sessionId));
  }
  if (Array.isArray(template)) return template.map((t) => renderTemplate(t, vars));
  if (template && typeof template === "object") {
    return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, renderTemplate(v, vars)]));
  }
  return template;
}

function stringify(v: unknown): string {
  if (typeof v === "string") return v;
  if (v == null) return "";
  if (Array.isArray(v)) {
    // array of content blocks / parts
    const texts = v.map((p) => (typeof p === "string" ? p : p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : null));
    if (texts.every((t) => t !== null)) return texts.join("");
  }
  return JSON.stringify(v);
}

function parseMaybeJson(s: unknown): unknown {
  if (typeof s !== "string") return s;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

/** Normalize OpenAI / Anthropic / plain tool-call shapes into ToolCallRecord[]. */
export function normalizeToolCalls(value: unknown): ToolCallRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: ToolCallRecord[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const fn = o.function as Record<string, unknown> | undefined;
    if (fn && typeof fn === "object" && typeof fn.name === "string") {
      out.push({ name: fn.name, input: parseMaybeJson(fn.arguments) });
    } else if (typeof o.name === "string") {
      const rec: ToolCallRecord = { name: o.name };
      const input = o.input ?? o.arguments ?? o.args ?? o.parameters;
      if (input !== undefined) rec.input = parseMaybeJson(input);
      if (o.output !== undefined) rec.output = o.output;
      out.push(rec);
    }
  }
  return out.length ? out : undefined;
}

function extract(json: unknown, r: Resolved): { text: string; toolCalls?: ToolCallRecord[] } {
  if (typeof json === "string") return { text: json };

  if (r.anthropicBlocks) {
    const content = getPath(json, "content");
    if (Array.isArray(content)) {
      const text = content
        .filter((b) => b && typeof b === "object" && (b as { type?: unknown }).type === "text")
        .map((b) => String((b as { text?: unknown }).text ?? ""))
        .join("");
      const toolCalls = normalizeToolCalls(content.filter((b) => b && typeof b === "object" && (b as { type?: unknown }).type === "tool_use"));
      return { text, toolCalls };
    }
  }

  let text = "";
  const paths = r.replyPaths.length ? r.replyPaths : COMMON_REPLY_PATHS;
  for (const p of paths) {
    const v = getPath(json, p);
    if (v !== undefined && v !== null && !(typeof v === "object" && !Array.isArray(v))) {
      text = stringify(v);
      break;
    }
  }

  let toolCalls: ToolCallRecord[] | undefined;
  for (const p of r.toolPaths.length ? r.toolPaths : COMMON_TOOL_PATHS) {
    toolCalls = normalizeToolCalls(getPath(json, p));
    if (toolCalls) break;
  }
  return { text, toolCalls };
}

export class HttpTarget implements Target {
  readonly label: string;
  readonly config: HttpTargetConfig;
  private readonly resolved: Resolved;

  constructor(config: HttpTargetConfig) {
    this.config = config;
    this.resolved = resolveConfig(config);
    this.label = `http ${this.resolved.method} ${config.url}${config.preset ? ` (${config.preset})` : ""}`;
  }

  async openSession(ctx: { sessionId: string }): Promise<TargetSession> {
    const history: ChatMessage[] = [];
    const r = this.resolved;
    const url = this.config.url;

    return {
      send: async (message: string): Promise<TargetReply> => {
        history.push({ role: "user", content: message });
        const body = renderTemplate(r.body, { message, sessionId: ctx.sessionId, history });
        const started = performance.now();
        let res: Response;
        let rawText: string;
        try {
          res = await fetch(url, {
            method: r.method,
            headers: r.headers,
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(r.timeoutMs),
          });
          rawText = await res.text();
        } catch (err) {
          const latencyMs = Math.round(performance.now() - started);
          const e = err as Error;
          const msg =
            e?.name === "TimeoutError" || e?.name === "AbortError"
              ? `timeout after ${r.timeoutMs}ms`
              : `network error: ${e?.message ?? String(err)}${(e as { cause?: { code?: string } })?.cause?.code ? ` (${(e as { cause: { code: string } }).cause.code})` : ""}`;
          return { text: "", latencyMs, error: msg };
        }
        const latencyMs = Math.round(performance.now() - started);

        if (!res.ok) {
          return { text: "", latencyMs, status: res.status, error: `HTTP ${res.status}: ${truncate(rawText.trim(), 300)}`, raw: parseMaybeJson(rawText) };
        }

        const json = rawText.trim() === "" ? "" : parseMaybeJson(rawText);
        const { text, toolCalls } = extract(json, r);
        if (text) history.push({ role: "assistant", content: text });
        const reply: TargetReply = { text, latencyMs, status: res.status, raw: json };
        if (toolCalls) reply.toolCalls = toolCalls;
        return reply;
      },
      close: async () => {
        history.length = 0;
      },
    };
  }
}
