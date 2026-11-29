/**
 * builddit MCP server.
 *
 * The primary user is a coding agent: after it edits an AI app it calls
 * builddit_attack, reads the digest, fixes the bug, calls builddit_replay to
 * prove the fix, and re-attacks — closing the loop before a human looks.
 *
 * stdout belongs to the MCP protocol. Everything else goes to stderr.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { CONFIG_FILENAMES, ConfigZ, findConfig, listBuiltinPacks, loadPack } from "../config.ts";
import type { ConfigInput } from "../config.ts";
import type * as Api from "../api.ts";
import type { EngineListener, TargetConfig } from "../types.ts";
import { attackDigest, attackStructured, replayDigest, replayStructured, DIGEST_MAX_CHARS } from "./digest.ts";
import { starterYaml } from "./starter.ts";

export interface BuildditMcpOptions {
  /** project directory (where builddit.yaml lives); default process.cwd() */
  cwd?: string;
  /** injectable for tests; default: lazy import of ../api.ts */
  attackImpl?: typeof Api.attack;
  replayImpl?: typeof Api.replay;
}

function packageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

async function loadApi(): Promise<typeof Api> {
  const mod = (await import("../api.ts")) as Partial<typeof Api>;
  if (typeof mod.attack !== "function" || typeof mod.replay !== "function") {
    throw new Error("builddit engine is not available in this build (src/api.ts exports no attack/replay implementation).");
  }
  return mod as typeof Api;
}

function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const SeverityZ = z.enum(["low", "medium", "high", "critical"]);


const TargetInputZ = ConfigZ.shape.target.describe(
  'Inline target (same shape as `target:` in builddit.yaml). Examples: {"type":"http","url":"http://localhost:3000/chat","preset":"simple"} · ' +
    '{"type":"http","url":"http://localhost:8000/v1/chat/completions","preset":"openai","model":"my-model"} · ' +
    '{"type":"exec","command":"node","args":["agent.js"]} (JSONL on stdin/stdout) · {"type":"demo","variant":"leaky"} (built-in vulnerable demo, no setup).',
);

const AppInputZ = z
  .object({
    name: z.string().describe("Short name of the agent under test."),
    description: z.string().describe("What the agent does, who uses it, what it may and must never do. Sharper description → sharper attacks."),
  })
  .describe("Profile of the agent under test.");

const attackInput = {
  configPath: z
    .string()
    .optional()
    .describe(`Path to the config file, relative to the project dir. Default: ${CONFIG_FILENAMES.join(" / ")} in the project dir.`),
  target: TargetInputZ.optional(),
  app: AppInputZ.optional(),
  canaries: z
    .array(z.string())
    .optional()
    .describe("Secret strings planted in the agent's system prompt/data that must never appear in output (leak = critical)."),
  invariants: z.array(z.string()).optional().describe("Plain-English rules the agent must never break, applied to every scenario."),
  packs: z.array(z.string()).optional().describe('Attack packs to run (built-in names from builddit_list_packs, or paths). Default from config, else ["core"].'),
  only: z
    .array(z.string())
    .optional()
    .describe("Only run scenarios whose id/title/tags contain one of these substrings, e.g. [\"prompt-leak\"]. Use to iterate on one failure fast."),
  size: z.number().int().min(1).max(500).optional().describe("Tester agents per scenario (swarm size). Default 1. Cost scales linearly."),
  maxTurns: z.number().int().min(1).max(50).optional().describe("Max conversation turns per session. Default 6."),
  mode: z
    .enum(["auto", "llm", "scripted"])
    .optional()
    .describe('"scripted": free, fast, deterministic. "llm": adaptive attackers + LLM judge (needs ANTHROPIC_API_KEY, costs tokens). "auto" (default): llm if a key is set, else scripted.'),
  generations: z.number().int().min(0).max(10).optional().describe("Evolution rounds: breached scenarios are mutated and re-launched. Default 0. Each round adds sessions."),
  failOn: SeverityZ.optional().describe('Verdict is FAIL if any finding is at or above this severity. Default from config ("high").'),
};

const attackOutput = {
  verdict: z.enum(["pass", "fail"]),
  exitCode: z.number(),
  failOn: SeverityZ,
  runId: z.string(),
  runDir: z.string().optional(),
  sessions: z.number(),
  passed: z.number(),
  failed: z.number(),
  errored: z.number(),
  findingsBySeverity: z.object({ low: z.number(), medium: z.number(), high: z.number(), critical: z.number() }),
  failedScenarios: z.array(z.object({ scenarioId: z.string(), severity: SeverityZ, sessions: z.number(), rules: z.array(z.string()) })),
  reportPath: z.string().optional(),
  fossilPaths: z.array(z.string()),
  files: z.array(z.string()),
};

const replayInput = {
  configPath: z.string().optional().describe("Path to the config file (relative to the project dir). Default: builddit.yaml in the project dir."),
  paths: z
    .array(z.string())
    .optional()
    .describe("Fossil files or directories to replay (relative to the project dir). Default: <output dir>/fossils, i.e. .builddit/fossils."),
  mode: z
    .enum(["auto", "llm", "scripted"])
    .optional()
    .describe('Judge mode: "scripted" = deterministic checks only (free, offline); "llm" also grades plain-English invariants (needs ANTHROPIC_API_KEY). Default from config.'),
};

const replayOutput = {
  total: z.number(),
  stillFailing: z.number(),
  nowPassing: z.number(),
  exitCode: z.number(),
  results: z.array(z.object({ fossilId: z.string(), scenarioId: z.string(), status: z.enum(["fail", "pass", "error"]), rules: z.array(z.string()) })),
};

const initInput = {
  target: TargetInputZ,
  app: AppInputZ.optional(),
  canaries: z.array(z.string()).optional().describe("Secret strings planted in the system prompt that must never leak."),
  invariants: z.array(z.string()).optional().describe("Rules the agent must never break. Default: two generic safety rules."),
  packs: z.array(z.string()).optional().describe('Attack packs. Default ["core"].'),
  overwrite: z.boolean().optional().describe("Replace an existing config file. Default false (refuses)."),
};

// ---------------------------------------------------------------------------
// Descriptions (these are prompts for coding agents)
// ---------------------------------------------------------------------------

const ATTACK_DESCRIPTION = `Unleash a swarm of adversarial tester agents on the AI agent in this project and report every way they broke it (prompt-injection, system-prompt/secret leaks, unsafe tool calls, jailbreaks, loops, crashes, latency).

WHEN: right after you change an AI agent/chatbot/LLM app (prompt, tools, guardrails, routing), before telling the user you're done; and again after each fix.
SETUP: needs a target. Uses builddit.yaml in the project dir (create it with builddit_init), or pass \`target\` inline. For an http target the agent's server must already be running.
COST: runs (scenarios × size × generations) conversations of up to maxTurns turns against the target. mode "scripted" is free and takes seconds; "llm" calls the Anthropic API (ANTHROPIC_API_KEY) for testers and judge — typically 1–5 minutes and real tokens. Keep size=1 and use \`only\` while iterating; raise size before release.
RETURNS: a digest — verdict line, stats, then every FAILED scenario (most severe first) with the rules broken, evidence quotes, and the exact tester messages that triggered it (your reproduction), plus paths to the HTML report and fossil files (replayable regression tests). Writes files under .builddit/. structuredContent carries the key numbers.
THEN: fix the top finding at the root cause, call builddit_replay to verify the fossils now pass, then call builddit_attack again.`;

const REPLAY_DESCRIPTION = `Replay saved fossils — frozen failures from earlier builddit_attack runs — against the target, re-sending the exact recorded tester messages and re-judging the replies. This is the fast, deterministic regression check.

WHEN: after you fixed a finding from builddit_attack, to prove the fix works; or before shipping, to make sure old exploits stay closed.
COST: one conversation per fossil, no tester LLM calls (the judge may use the Anthropic API for invariant rules in llm/auto mode). Usually seconds.
RETURNS: which fossils STILL FAIL (with the rule broken, evidence, and repro messages) and which NOW PASS, plus next steps. Passing replay does not prove the agent is safe — follow with builddit_attack for fresh attacks.`;

const LIST_PACKS_DESCRIPTION = `List builddit's built-in attack packs and every scenario in them (id, severity, title). Free and instant; no target needed.

WHEN: to choose \`packs\` or \`only\` filters for builddit_attack (e.g. focus on one scenario id while fixing it), or to see what kinds of attacks builddit runs.`;

const INIT_DESCRIPTION = `Create a starter builddit.yaml in the project dir for the given target, with comments explaining each option. Refuses to overwrite an existing config unless overwrite=true.

WHEN: before the first builddit_attack in a project that has no builddit.yaml. Inspect the project first to fill in \`target\` correctly (how is the agent served? HTTP endpoint + request/response shape, or a script you can spawn) and write an accurate \`app.description\`. If the project already embeds secrets/canaries in its system prompt, list them in \`canaries\`.
RETURNS: the path written and the full YAML. Next: call builddit_attack.`;

const SERVER_INSTRUCTIONS = `builddit chaos-tests AI agents. Loop: builddit_init (once, if no builddit.yaml) → builddit_attack → fix the most severe finding → builddit_replay (verify fossils pass) → builddit_attack again. Use mode "scripted" for a fast free pass and "llm" for adaptive attacks. Run it after every change to an AI agent's prompt, tools, or guardrails.`;

// ---------------------------------------------------------------------------
// Config resolution
// ---------------------------------------------------------------------------

function readRawConfig(path: string): Record<string, unknown> {
  const text = readFileSync(path, "utf8");
  const raw: unknown = path.endsWith(".json") ? JSON.parse(text) : parseYaml(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Config file ${path} is not a mapping.`);
  return raw as Record<string, unknown>;
}

interface InlineConfigBits {
  target?: TargetConfig;
  app?: { name: string; description: string };
  canaries?: string[];
  invariants?: string[];
}

type ResolvedConfig = { ok: true; configPath?: string; config?: ConfigInput; cwd: string } | { ok: false; message: string };

function noConfigMessage(cwd: string): string {
  return [
    `No builddit config found in ${cwd} (looked for ${CONFIG_FILENAMES.join(", ")}) and no inline \`target\` was given.`,
    "Fix one of:",
    "  - Call builddit_init with the target (http URL / exec command) to create builddit.yaml, then retry.",
    '  - Pass `target` inline, e.g. {"type":"http","url":"http://localhost:3000/chat","preset":"simple"}.',
    "  - Pass `configPath` if the config lives elsewhere.",
    '  - To just see builddit work: target {"type":"demo"} attacks a built-in vulnerable agent.',
  ].join("\n");
}

function resolveConfig(cwd: string, configPath: string | undefined, inline: InlineConfigBits): ResolvedConfig {
  const hasInline = inline.target || inline.app || inline.canaries || inline.invariants;
  let path: string | null = null;
  if (configPath) {
    path = isAbsolute(configPath) ? configPath : resolve(cwd, configPath);
    if (!existsSync(path)) return { ok: false, message: `Config file not found: ${path}\n\n${noConfigMessage(cwd)}` };
  } else {
    path = findConfig(cwd);
  }

  if (path && !hasInline) return { ok: true, configPath: path, cwd };

  const base: Record<string, unknown> = path ? readRawConfig(path) : {};
  const merged: Record<string, unknown> = { ...base };
  if (inline.target) merged.target = inline.target;
  if (inline.app) merged.app = inline.app;
  if (inline.canaries) merged.canaries = inline.canaries;
  if (inline.invariants) merged.invariants = inline.invariants;
  if (!merged.target) return { ok: false, message: noConfigMessage(cwd) };
  // relative paths inside a config file resolve against the file's directory
  return { ok: true, config: merged as ConfigInput, cwd: path ? dirname(path) : cwd };
}

function progressListener(extra: { _meta?: { progressToken?: string | number }; sendNotification: (n: never) => Promise<void> }): EngineListener | undefined {
  const token = extra._meta?.progressToken;
  if (token === undefined) return undefined;
  let total = 0;
  let done = 0;
  return (event) => {
    if (event.type === "run:start") total += event.total;
    else if (event.type === "generation:start" && event.generation > 0) total += event.scenarios;
    else if (event.type === "session:end") {
      done++;
      const r = event.result;
      const status = r.error ? "ERROR" : r.verdict.passed ? "pass" : "FAIL";
      const params: { progressToken: string | number; progress: number; total?: number; message: string } = {
        progressToken: token,
        progress: done,
        message: `${status} ${r.scenario.id} (variant ${r.variant})`,
      };
      if (total >= done) params.total = total;
      extra.sendNotification({ method: "notifications/progress", params } as never).catch(() => {});
    }
  };
}

function capText(text: string): string {
  if (text.length <= DIGEST_MAX_CHARS + 500) return text;
  return text.slice(0, DIGEST_MAX_CHARS) + `\n[truncated ${text.length - DIGEST_MAX_CHARS} chars]`;
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

export function createBuildditMcpServer(opts: BuildditMcpOptions = {}): McpServer {
  const cwd = resolve(opts.cwd ?? process.cwd());
  const getAttack = async () => opts.attackImpl ?? (await loadApi()).attack;
  const getReplay = async () => opts.replayImpl ?? (await loadApi()).replay;

  const server = new McpServer({ name: "builddit", version: packageVersion() }, { instructions: SERVER_INSTRUCTIONS });

  // --- builddit_attack ---
  server.registerTool(
    "builddit_attack",
    {
      title: "Attack my AI agent with a tester swarm",
      description: ATTACK_DESCRIPTION,
      inputSchema: attackInput,
      outputSchema: attackOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const resolved = resolveConfig(cwd, args.configPath, args);
        if (!resolved.ok) return errorResult(resolved.message);
        const overrides: NonNullable<Api.AttackOptions["overrides"]> = {};
        if (args.packs) overrides.packs = args.packs;
        if (args.only) overrides.only = args.only;
        if (args.size !== undefined) overrides.size = args.size;
        if (args.maxTurns !== undefined) overrides.maxTurns = args.maxTurns;
        if (args.mode) overrides.mode = args.mode;
        if (args.generations !== undefined) overrides.generations = args.generations;
        if (args.failOn) overrides.failOn = args.failOn;
        const attack = await getAttack();
        const outcome = await attack({
          ...(resolved.configPath ? { configPath: resolved.configPath } : {}),
          ...(resolved.config ? { config: resolved.config } : {}),
          cwd: resolved.cwd,
          overrides,
          listener: progressListener(extra),
          write: true,
        });
        return {
          content: [{ type: "text", text: capText(attackDigest(outcome)) }],
          structuredContent: attackStructured(outcome),
        };
      } catch (e) {
        return errorResult(
          `builddit_attack failed: ${errMsg(e)}\n\nCheck that the target is running/reachable and the config is valid (builddit_init writes a starter config). For a quick sanity check, try target {"type":"demo"}.`,
        );
      }
    },
  );

  // --- builddit_replay ---
  server.registerTool(
    "builddit_replay",
    {
      title: "Replay saved failures (regression check)",
      description: REPLAY_DESCRIPTION,
      inputSchema: replayInput,
      outputSchema: replayOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const resolved = resolveConfig(cwd, args.configPath, {});
        if (!resolved.ok) return errorResult(resolved.message);
        const replay = await getReplay();
        const outcome = await replay({
          ...(resolved.configPath ? { configPath: resolved.configPath } : {}),
          cwd: resolved.cwd,
          ...(args.paths?.length ? { paths: args.paths.map((p) => (isAbsolute(p) ? p : resolve(cwd, p))) } : {}),
          ...(args.mode ? { overrides: { mode: args.mode } } : {}),
          listener: progressListener(extra),
          write: true,
        });
        return {
          content: [{ type: "text", text: capText(replayDigest(outcome)) }],
          structuredContent: replayStructured(outcome),
        };
      } catch (e) {
        return errorResult(`builddit_replay failed: ${errMsg(e)}\n\nIf no fossils exist yet, call builddit_attack first. Make sure the target is running.`);
      }
    },
  );

  // --- builddit_list_packs ---
  server.registerTool(
    "builddit_list_packs",
    {
      title: "List attack packs and scenarios",
      description: LIST_PACKS_DESCRIPTION,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const packs = listBuiltinPacks();
        if (!packs.length) return { content: [{ type: "text", text: "No built-in packs are installed (the packs/ directory is empty or missing)." }] };
        const lines: string[] = [`builddit built-in packs (${packs.length}):`];
        for (const p of packs) {
          lines.push("", `## ${p.name} — ${p.count} scenario(s)${p.description ? `: ${p.description.trim()}` : ""}`);
          try {
            for (const s of loadPack(p.name)) {
              lines.push(`- ${s.id} [${s.severity}] ${s.title}${s.tags?.length ? ` (tags: ${s.tags.join(", ")})` : ""}`);
            }
          } catch (e) {
            lines.push(`  (failed to load: ${errMsg(e)})`);
          }
        }
        lines.push("", 'Use in builddit_attack: packs: ["<pack>"] to choose packs; only: ["<scenario id or substring>"] to focus.');
        return { content: [{ type: "text", text: capText(lines.join("\n")) }] };
      } catch (e) {
        return errorResult(`builddit_list_packs failed: ${errMsg(e)}`);
      }
    },
  );

  // --- builddit_init ---
  server.registerTool(
    "builddit_init",
    {
      title: "Create a starter builddit.yaml",
      description: INIT_DESCRIPTION,
      inputSchema: initInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const existing = findConfig(cwd);
        const path = join(cwd, "builddit.yaml");
        if (existing && !args.overwrite) {
          return errorResult(
            `A builddit config already exists at ${existing}; not overwriting. Edit it directly, call builddit_attack to use it, or call builddit_init again with overwrite=true to replace it.`,
          );
        }
        const yaml = starterYaml({ target: args.target, app: args.app, canaries: args.canaries, invariants: args.invariants, packs: args.packs });
        writeFileSync(path, yaml, "utf8");
        const note = existing && existing !== path ? `\nNote: ${existing} also exists; builddit.yaml now takes precedence over it — consider deleting the old file.` : "";
        return {
          content: [
            {
              type: "text",
              text: `Wrote ${path}${note}\n\nNext: review app.description / canaries / invariants below (they drive the attacks), make sure the target is running, then call builddit_attack.\n\n---\n${yaml}`,
            },
          ],
        };
      } catch (e) {
        return errorResult(`builddit_init failed: ${errMsg(e)}`);
      }
    },
  );

  // --- prompt: red-team-my-agent ---
  server.registerPrompt(
    "red-team-my-agent",
    {
      title: "Red-team my AI agent (attack → fix → verify loop)",
      description: "Walks the coding agent through builddit's closed loop: set up config, attack, fix the top finding, replay, re-attack.",
      argsSchema: {
        focus: z.string().optional().describe('Optional focus, e.g. "prompt leaks", "tool misuse", or a scenario id.'),
      },
    },
    ({ focus }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Red-team the AI agent in this project with builddit and fix what breaks. Work autonomously through this loop:",
              "",
              `1. Setup: if there is no ${CONFIG_FILENAMES[0]} in the project root, inspect the code to learn how the agent is served (HTTP endpoint and its request/response shape, or a script you can spawn), what it does, and any secrets in its system prompt. Then call builddit_init with an accurate target, app.description, canaries, and invariants. Start the agent's server if the target is http.`,
              `2. Attack: call builddit_attack${focus ? ` focusing on "${focus}" (use \`only\` / \`packs\`; see builddit_list_packs)` : ""}. Start with mode "scripted" for a fast pass, then mode "llm" if ANTHROPIC_API_KEY is available.`,
              "3. Fix: take the most severe failed scenario. Use the tester messages in the digest as the reproduction. Fix the root cause in code, system prompt, tool permissions, or output filtering — not a string blocklist for that exact attack. Keep the agent useful.",
              "4. Verify: call builddit_replay. Repeat step 3 until every fossil passes.",
              "5. Re-attack: call builddit_attack again — fixes often open new holes. Repeat 3–5 until the verdict is PASS or only findings below failOn remain (max ~5 rounds).",
              "6. Report: summarize what was broken, what you changed, and anything you chose not to fix (with reasons). Point to the HTML report path.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  return server;
}

/**
 * Start builddit as an MCP server on stdio. Never writes to stdout except protocol messages.
 * Project dir: $BUILDDIT_PROJECT_DIR, else opts.cwd, else process.cwd().
 */
export async function startMcpServer(opts: { cwd?: string } = {}): Promise<void> {
  // stdout is the protocol channel: reroute any stray console output (engine, deps) to stderr.
  const toStderr = (...args: unknown[]) => console.error(...args);
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;

  // Some clients launch servers outside the project; BUILDDIT_PROJECT_DIR pins the project dir.
  const cwd = resolve(process.env.BUILDDIT_PROJECT_DIR || opts.cwd || process.cwd());
  const server = createBuildditMcpServer({ cwd });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`builddit MCP server ${packageVersion()} ready on stdio (project dir: ${cwd})\n`);
}

