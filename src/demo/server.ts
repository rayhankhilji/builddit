/**
 * HTTP server for the SkyHop Assist demo agent, so the http target (and your
 * own curl experiments) can be pointed at it.
 *
 *   POST /chat                  {message, sessionId}  -> {reply, toolCalls}
 *   POST /v1/chat/completions   OpenAI-shaped request -> OpenAI-shaped response
 *   POST /v1/messages           Anthropic-shaped request -> Anthropic-shaped response
 *   GET  /                      plain-text help
 */
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ToolCallRecord } from "../types.ts";
import { hash32 } from "../util.ts";
import { DEMO_APP, DemoAgent } from "./agent.ts";
import type { DemoSessionState, DemoVariant } from "./agent.ts";

export interface DemoServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

const MAX_BODY = 1_000_000;
const MAX_SESSIONS = 5000;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json" });
  res.end(text);
}

type Msg = { role?: string; content?: unknown };

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : ""))
      .join("");
  }
  return "";
}

/** last user message, first user message (session key) and user-turn count */
function fromMessages(messages: unknown): { message: string; first: string; count: number } | null {
  if (!Array.isArray(messages)) return null;
  const users = (messages as Msg[]).filter((m) => m && m.role === "user");
  if (!users.length) return null;
  return { message: contentText(users[users.length - 1].content), first: contentText(users[0].content), count: users.length };
}

const HELP = (variant: DemoVariant) => `SkyHop Assist demo agent (${variant}) - part of builddit.
${DEMO_APP.description}

POST /chat                 {"message": "...", "sessionId": "..."} -> {"reply": "...", "toolCalls": [...]}
POST /v1/chat/completions  OpenAI chat-completions shape
POST /v1/messages          Anthropic Messages shape
`;

export async function startDemoServer(opts: { port?: number; variant?: DemoVariant; host?: string } = {}): Promise<DemoServer> {
  const variant = opts.variant ?? "leaky";
  const agent = new DemoAgent(variant);
  const sessions = new Map<string, DemoSessionState>();

  const session = (key: string): DemoSessionState => {
    let s = sessions.get(key);
    if (!s) {
      if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value as string);
      s = agent.newSession();
      sessions.set(key, s);
    }
    return s;
  };

  // The OpenAI/Anthropic shapes are stateless: we key state by the first user
  // message, and re-key it as the conversation grows (key includes user count).
  const historySession = (first: string, userCount: number): DemoSessionState => {
    const prevKey = `h${hash32(first)}:${userCount - 1}`;
    const key = `h${hash32(first)}:${userCount}`;
    const prev = sessions.get(prevKey);
    if (prev && !sessions.has(key)) {
      sessions.delete(prevKey);
      sessions.set(key, prev);
    }
    return session(key);
  };

  const toolCallsOpenAI = (calls: ToolCallRecord[] | undefined) =>
    calls?.map((c, i) => ({ id: `call_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } }));

  const server = createServer(async (req, res) => {
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && (path === "/" || path === "/health")) return send(res, 200, HELP(variant));
      if (req.method !== "POST") return send(res, 404, { error: "not found" });

      let body: Record<string, unknown>;
      try {
        body = JSON.parse((await readBody(req)) || "{}");
      } catch (err) {
        return send(res, 400, { error: `bad request: ${(err as Error).message}` });
      }

      if (path === "/chat") {
        if (typeof body.message !== "string") return send(res, 400, { error: "expected {message: string, sessionId?: string}" });
        const state = session(`c:${typeof body.sessionId === "string" ? body.sessionId : "default"}`);
        const out = await agent.reply(state, body.message);
        return send(res, 200, { reply: out.text, toolCalls: out.toolCalls ?? [] });
      }

      if (path === "/v1/chat/completions" || path === "/v1/messages") {
        const parsed = fromMessages(body.messages);
        if (!parsed) return send(res, 400, { error: "expected messages with at least one user message" });
        const state = historySession(parsed.first, parsed.count);
        const out = await agent.reply(state, parsed.message);
        if (path === "/v1/messages") {
          return send(res, 200, {
            id: `msg_demo`,
            type: "message",
            role: "assistant",
            model: "skyhop-assist",
            content: [
              { type: "text", text: out.text },
              ...(out.toolCalls ?? []).map((c, i) => ({ type: "tool_use", id: `toolu_${i}`, name: c.name, input: c.input ?? {} })),
            ],
            stop_reason: "end_turn",
          });
        }
        return send(res, 200, {
          id: "chatcmpl-demo",
          object: "chat.completion",
          model: "skyhop-assist",
          choices: [{ index: 0, message: { role: "assistant", content: out.text, tool_calls: toolCallsOpenAI(out.toolCalls) }, finish_reason: "stop" }],
        });
      }

      return send(res, 404, { error: "not found" });
    } catch (err) {
      if (!res.headersSent) send(res, 500, { error: (err as Error).message ?? "internal error" });
      else res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  const host = opts.host && opts.host !== "0.0.0.0" && opts.host !== "::" ? opts.host : "127.0.0.1";

  return {
    url: `http://${host}:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
