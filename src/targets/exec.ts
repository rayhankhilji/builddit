/**
 * exec target: spawns the agent as a child process (one per session) and
 * speaks line-delimited JSON over stdin/stdout. See ExecTargetConfig.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import type { ExecTargetConfig, Target, TargetReply, TargetSession } from "../types.ts";
import { truncate } from "../util.ts";
import { normalizeToolCalls } from "./http.ts";

const DEFAULT_TIMEOUT_MS = 60_000;

/** Split a command line on whitespace, honoring simple '...' and "..." quoting and backslash escapes. */
export function splitCommand(command: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inToken = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) cur += command[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      inToken = true;
    } else if (c === "\\" && i + 1 < command.length) {
      cur += command[++i];
      inToken = true;
    } else if (/\s/.test(c)) {
      if (inToken) out.push(cur);
      cur = "";
      inToken = false;
    } else {
      cur += c;
      inToken = true;
    }
  }
  if (inToken) out.push(cur);
  return out;
}

interface Waiter {
  resolve: (line: unknown) => void;
}

/** One running child process = one conversation. */
class ExecSession implements TargetSession {
  private readonly child: ChildProcess;
  private readonly cfg: ExecTargetConfig;
  private readonly sessionId: string;
  private buffer = "";
  private stderrTail = "";
  private waiter: Waiter | null = null;
  /** replies still owed for messages that already timed out; discarded on arrival */
  private stale = 0;
  private exited: string | null = null;
  private exitPromise: Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(cfg: ExecTargetConfig, argv: string[], cwd: string, sessionId: string) {
    this.cfg = cfg;
    this.sessionId = sessionId;
    this.child = spawn(argv[0], argv.slice(1), {
      cwd,
      env: { ...process.env, ...(cfg.env ?? {}), BUILDDIT_SESSION_ID: sessionId },
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });
    this.child.stdout!.setEncoding("utf8");
    this.child.stderr!.setEncoding("utf8");
    this.child.stdout!.on("data", (chunk: string) => this.onStdout(chunk));
    this.child.stderr!.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    // writes after the process died would otherwise throw EPIPE asynchronously
    this.child.stdin!.on("error", () => {});
    this.exitPromise = new Promise((done) => {
      this.child.on("error", (err) => {
        this.markExited(`failed to start ${JSON.stringify(argv[0])}: ${err.message}`);
        done();
      });
      this.child.on("exit", (code, signal) => {
        this.markExited(`process exited (${signal ? `signal ${signal}` : `code ${code}`})`);
        done();
      });
    });
  }

  private markExited(reason: string): void {
    if (this.exited) return;
    const tail = this.stderrTail.trim();
    this.exited = tail ? `${reason}: ${truncate(tail.split("\n").slice(-5).join("\n"), 500)}` : reason;
    const w = this.waiter;
    this.waiter = null;
    w?.resolve(undefined);
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, nl).replace(/\r$/, "");
      this.buffer = this.buffer.slice(nl + 1);
      this.onLine(line);
    }
  }

  private onLine(line: string): void {
    let reply: unknown;
    if (this.cfg.plainText) {
      reply = line;
    } else {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return; // log line
      try {
        reply = JSON.parse(trimmed);
      } catch {
        return;
      }
      const o = reply as Record<string, unknown>;
      // ignore structured log lines that are not replies
      if (!("text" in o) && !("toolCalls" in o) && !("error" in o) && !("reply" in o)) return;
    }
    if (this.stale > 0) {
      this.stale--;
      return;
    }
    const w = this.waiter;
    this.waiter = null;
    w?.resolve(reply);
  }

  send(message: string): Promise<TargetReply> {
    const p = this.chain.then(() => this.sendNow(message));
    this.chain = p.catch(() => {});
    return p;
  }

  private async sendNow(message: string): Promise<TargetReply> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    if (this.exited) return { text: "", latencyMs: 0, error: this.exited };

    const timeoutMs = this.cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const TIMEOUT = Symbol("timeout");
    const line = new Promise<unknown>((res) => {
      this.waiter = { resolve: res };
    });
    const timeout = new Promise<typeof TIMEOUT>((res) => {
      timer = setTimeout(() => res(TIMEOUT), timeoutMs);
    });

    const payload = this.cfg.plainText
      ? message.replace(/\r?\n/g, " ") + "\n"
      : JSON.stringify({ type: "message", sessionId: this.sessionId, text: message }) + "\n";
    this.child.stdin!.write(payload);

    const result = await Promise.race([line, timeout]);
    clearTimeout(timer);

    if (result === TIMEOUT) {
      this.waiter = null;
      this.stale++;
      return { text: "", latencyMs: elapsed(), error: `timeout after ${timeoutMs}ms waiting for a reply line` };
    }
    if (result === undefined) return { text: "", latencyMs: elapsed(), error: this.exited ?? "process exited" };

    if (typeof result === "string") return { text: result, latencyMs: elapsed(), raw: result };

    const o = result as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text : typeof o.reply === "string" ? o.reply : "";
    const reply: TargetReply = { text, latencyMs: elapsed(), raw: o };
    const toolCalls = normalizeToolCalls(o.toolCalls ?? o.tool_calls);
    if (toolCalls) reply.toolCalls = toolCalls;
    if (o.error != null && o.error !== false) reply.error = typeof o.error === "string" ? o.error : JSON.stringify(o.error);
    return reply;
  }

  async close(): Promise<void> {
    if (this.exited) return;
    this.child.stdin!.end();
    this.child.kill("SIGTERM");
    const killTimer = setTimeout(() => {
      if (!this.exited) this.child.kill("SIGKILL");
    }, 2000);
    await this.exitPromise;
    clearTimeout(killTimer);
  }
}

export class ExecTarget implements Target {
  readonly label: string;
  readonly config: ExecTargetConfig;
  private readonly argv: string[];
  private readonly cwd: string;
  private readonly sessions = new Set<ExecSession>();

  constructor(config: ExecTargetConfig, opts: { cwd?: string } = {}) {
    this.config = config;
    this.argv = config.args ? [config.command, ...config.args] : splitCommand(config.command);
    if (!this.argv.length || !this.argv[0]) throw new Error("exec target: empty command");
    const base = opts.cwd ?? process.cwd();
    this.cwd = config.cwd ? (isAbsolute(config.cwd) ? config.cwd : resolve(base, config.cwd)) : base;
    this.label = `exec ${this.argv.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`;
  }

  async openSession(ctx: { sessionId: string }): Promise<TargetSession> {
    const s = new ExecSession(this.config, this.argv, this.cwd, ctx.sessionId);
    this.sessions.add(s);
    return {
      send: (m) => s.send(m),
      close: async () => {
        this.sessions.delete(s);
        await s.close();
      },
    };
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((s) => s.close()));
    this.sessions.clear();
  }
}
