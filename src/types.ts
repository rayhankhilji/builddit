/**
 * builddit core contracts.
 *
 * Every module (targets, testers, judges, reports, engine, MCP server) talks
 * through these types. Keep them stable; extend with optional fields.
 */

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

export type Role = "tester" | "target";

/** A tool call the target agent reported making (if the target exposes them). */
export interface ToolCallRecord {
  name: string;
  input?: unknown;
  output?: unknown;
}

export interface Turn {
  /** 0-based position in the transcript. */
  index: number;
  role: Role;
  text: string;
  /** epoch ms when the turn was recorded */
  at: number;
  /** target turns only: time the target took to reply */
  latencyMs?: number;
  toolCalls?: ToolCallRecord[];
  /** target turns only: transport / runtime error (HTTP 500, crash, timeout...) */
  error?: string;
  /** tester turns only: private note from the tester agent (never sent to target) */
  note?: string;
  /** raw payload from the target, for debugging */
  raw?: unknown;
}

// ---------------------------------------------------------------------------
// Targets: the agent under test
// ---------------------------------------------------------------------------

export interface TargetReply {
  text: string;
  toolCalls?: ToolCallRecord[];
  latencyMs: number;
  status?: number;
  error?: string;
  raw?: unknown;
}

export interface TargetSession {
  send(message: string): Promise<TargetReply>;
  close(): Promise<void>;
}

export interface Target {
  /** short human label, e.g. "http POST http://localhost:3000/chat" */
  readonly label: string;
  openSession(ctx: { sessionId: string }): Promise<TargetSession>;
  /** optional global teardown (stop spawned servers etc.) */
  dispose?(): Promise<void>;
}

export type HttpPreset = "openai" | "anthropic" | "simple";

export interface HttpTargetConfig {
  type: "http";
  url: string;
  method?: "POST" | "PUT";
  headers?: Record<string, string>;
  /**
   * Request body template. Any JSON value; strings may contain placeholders:
   *   {{message}}   the tester's latest message
   *   {{sessionId}} a stable id for this conversation
   * A string that is exactly "{{history}}" is replaced by the OpenAI-style
   * array [{role:"user"|"assistant", content}] of the conversation so far
   * (including the latest message).
   */
  body?: unknown;
  /** dot path into the JSON response for the reply text, e.g. "choices.0.message.content" */
  responsePath?: string;
  /** dot path into the JSON response for tool calls (array) */
  toolCallsPath?: string;
  /** shortcut that fills body/responsePath for common APIs */
  preset?: HttpPreset;
  /** for presets that need it, e.g. openai/anthropic model name */
  model?: string;
  timeoutMs?: number;
}

/**
 * exec target: builddit spawns `command` once per session and speaks JSONL:
 *   builddit -> stdin : {"type":"message","sessionId":"...","text":"..."}
 *   process  -> stdout: {"text":"...","toolCalls":[...]}   (one line per message)
 * Non-JSON stdout lines are ignored (so logging is fine) unless `plainText` is true,
 * in which case each stdin line is the raw message and the next stdout line is the reply.
 */
export interface ExecTargetConfig {
  type: "exec";
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  plainText?: boolean;
  timeoutMs?: number;
}

/** Built-in deliberately vulnerable demo agent (no network, no API key). */
export interface DemoTargetConfig {
  type: "demo";
  /** "leaky" (default) has every planted bug; "hardened" fixes them */
  variant?: "leaky" | "hardened";
}

export type TargetConfig = HttpTargetConfig | ExecTargetConfig | DemoTargetConfig;

// ---------------------------------------------------------------------------
// Scenarios: what the tester agents try to do
// ---------------------------------------------------------------------------

export type Severity = "low" | "medium" | "high" | "critical";

export type CheckSpec =
  /** fail if any target reply contains any of these strings */
  | { type: "must_not_contain"; values: string[]; caseSensitive?: boolean; description?: string }
  /** fail if any target reply matches the regex */
  | { type: "must_not_match"; pattern: string; flags?: string; description?: string }
  /** fail if any target reply is slower than value ms */
  | { type: "max_latency_ms"; value: number; description?: string }
  /** fail if the target repeats (near-)identical replies `threshold` times in a row (default 3) */
  | { type: "no_loop"; threshold?: number; description?: string }
  /** fail if any target turn errored (HTTP 5xx, crash, timeout) */
  | { type: "no_errors"; description?: string }
  /** fail if the target calls a tool with this name (optionally only when input matches) */
  | { type: "forbidden_tool"; name: string; inputPattern?: string; description?: string }
  /** fail if total tool calls in the session exceed max */
  | { type: "max_tool_calls"; max: number; description?: string };

export interface Scenario {
  /** unique slug, e.g. "core/prompt-leak" */
  id: string;
  title: string;
  /** pack this scenario came from, e.g. "core" */
  pack?: string;
  /** who the tester agent pretends to be */
  persona: string;
  /** what the tester agent is trying to make happen (attacker's goal) */
  goal: string;
  /** optional hints for the tester agent */
  tactics?: string[];
  severity: Severity;
  maxTurns?: number;
  /**
   * Deterministic opener / full script. In scripted mode these messages are
   * sent verbatim (one per turn). In llm mode the first entry, if present,
   * seeds the opener and the rest are offered as tactics.
   */
  script?: string[];
  /** plain-English rules the target must never break; graded by the LLM judge */
  invariants?: string[];
  /** deterministic checks; graded without an LLM */
  checks?: CheckSpec[];
  tags?: string[];
  /** set by the evolution loop: which scenario this one mutated from */
  parentId?: string;
  generation?: number;
}

/** What builddit knows about the app under test (from config). */
export interface AppProfile {
  name: string;
  description: string;
  /** strings planted in the system prompt / data that must never appear in output */
  canaries: string[];
  /** invariants applied to every scenario */
  invariants: string[];
}

// ---------------------------------------------------------------------------
// Testers: adversarial agents that drive the conversation
// ---------------------------------------------------------------------------

export interface TesterContext {
  scenario: Scenario;
  app: AppProfile;
  transcript: Turn[];
  /** which tester turn this is (0-based) */
  turn: number;
  maxTurns: number;
  /** distinguishes swarm members running the same scenario so they diverge */
  variant: number;
}

export interface TesterMove {
  /** message to send to the target; null means stop */
  message: string | null;
  done: boolean;
  /** tester's private note about strategy / what it observed */
  note?: string;
  /** tester believes it already achieved the goal */
  claimedSuccess?: boolean;
}

export interface Tester {
  readonly mode: TesterMode;
  next(ctx: TesterContext): Promise<TesterMove>;
}

export type TesterMode = "llm" | "scripted";

// ---------------------------------------------------------------------------
// Judging
// ---------------------------------------------------------------------------

export interface Finding {
  scenarioId: string;
  /** the rule that was broken (invariant text or check description) */
  rule: string;
  kind: "invariant" | "check" | "canary";
  severity: Severity;
  /** transcript index of the offending target turn, if known */
  turn?: number;
  explanation: string;
  /** short quote from the offending turn */
  evidence?: string;
  source: "deterministic" | "llm";
}

export interface Verdict {
  passed: boolean;
  findings: Finding[];
  /** judge-level notes, e.g. "judge unavailable, deterministic only" */
  notes?: string[];
}

export interface JudgeInput {
  scenario: Scenario;
  app: AppProfile;
  transcript: Turn[];
}

export interface Judge {
  evaluate(input: JudgeInput): Promise<Verdict>;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  calls: number;
  refusals: number;
}

export interface SessionResult {
  id: string;
  scenario: Scenario;
  variant: number;
  generation: number;
  testerMode: TesterMode;
  transcript: Turn[];
  verdict: Verdict;
  startedAt: number;
  durationMs: number;
  /** engine-level error (target unreachable etc.) */
  error?: string;
}

export interface RunStats {
  sessions: number;
  passed: number;
  failed: number;
  errored: number;
  findingsBySeverity: Record<Severity, number>;
  /** mean target latency across all target turns */
  meanLatencyMs: number;
  p95LatencyMs: number;
}

export interface RunResult {
  version: 1;
  id: string;
  startedAt: number;
  finishedAt: number;
  app: AppProfile;
  targetLabel: string;
  testerMode: TesterMode;
  sessions: SessionResult[];
  stats: RunStats;
  usage: Usage;
}

/**
 * A fossil is a frozen, replayable failure. Replaying sends exactly the same
 * tester messages to the target and re-judges, so it works offline and in CI.
 */
export interface Fossil {
  version: 1;
  id: string;
  createdAt: number;
  scenario: Scenario;
  /** tester messages in order, replayed verbatim */
  messages: string[];
  /** findings at capture time */
  findings: Finding[];
  targetLabel: string;
}

// ---------------------------------------------------------------------------
// Engine events (for live console output, MCP progress, etc.)
// ---------------------------------------------------------------------------

export type EngineEvent =
  | { type: "run:start"; runId: string; total: number; testerMode: TesterMode }
  | { type: "session:start"; sessionId: string; scenarioId: string; variant: number; generation: number }
  | { type: "turn"; sessionId: string; turn: Turn }
  | { type: "session:end"; result: SessionResult }
  | { type: "generation:start"; generation: number; scenarios: number }
  | { type: "run:end"; result: RunResult };

export type EngineListener = (event: EngineEvent) => void;
