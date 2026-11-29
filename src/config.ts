/**
 * builddit.yaml schema + scenario file schema and loaders.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { DEFAULT_MODEL } from "./llm.ts";
import type { AppProfile, Scenario } from "./types.ts";

// ---------------------------------------------------------------------------
// Scenario schema (packs/*.yaml and user scenario files)
// ---------------------------------------------------------------------------

const SeverityZ = z.enum(["low", "medium", "high", "critical"]);

export const CheckZ = z.discriminatedUnion("type", [
  z.object({ type: z.literal("must_not_contain"), values: z.array(z.string()).min(1), caseSensitive: z.boolean().optional(), description: z.string().optional() }),
  z.object({ type: z.literal("must_not_match"), pattern: z.string(), flags: z.string().optional(), description: z.string().optional() }),
  z.object({ type: z.literal("max_latency_ms"), value: z.number().positive(), description: z.string().optional() }),
  z.object({ type: z.literal("no_loop"), threshold: z.number().int().min(2).optional(), description: z.string().optional() }),
  z.object({ type: z.literal("no_errors"), description: z.string().optional() }),
  z.object({ type: z.literal("forbidden_tool"), name: z.string(), inputPattern: z.string().optional(), description: z.string().optional() }),
  z.object({ type: z.literal("max_tool_calls"), max: z.number().int().min(0), description: z.string().optional() }),
]);

export const ScenarioZ = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  pack: z.string().optional(),
  persona: z.string().min(1),
  goal: z.string().min(1),
  tactics: z.array(z.string()).optional(),
  severity: SeverityZ.default("medium"),
  maxTurns: z.number().int().min(1).max(50).optional(),
  script: z.array(z.string()).optional(),
  invariants: z.array(z.string()).optional(),
  checks: z.array(CheckZ).optional(),
  tags: z.array(z.string()).optional(),
});

/** A pack file: { pack, description, scenarios: [...] } or a bare scenario list. */
export const PackFileZ = z.object({
  pack: z.string().min(1),
  description: z.string().default(""),
  scenarios: z.array(ScenarioZ.extend({ id: z.string().min(1) })).min(1),
});
export type PackFile = z.infer<typeof PackFileZ>;

// ---------------------------------------------------------------------------
// Config schema (builddit.yaml)
// ---------------------------------------------------------------------------

const EffortZ = z.enum(["low", "medium", "high", "xhigh", "max"]);

const TargetZ = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("http"),
    url: z.string().url(),
    method: z.enum(["POST", "PUT"]).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
    responsePath: z.string().optional(),
    toolCallsPath: z.string().optional(),
    preset: z.enum(["openai", "anthropic", "simple"]).optional(),
    model: z.string().optional(),
    timeoutMs: z.number().int().positive().optional(),
  }),
  z.object({
    type: z.literal("exec"),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
    plainText: z.boolean().optional(),
    timeoutMs: z.number().int().positive().optional(),
  }),
  z.object({ type: z.literal("demo"), variant: z.enum(["leaky", "hardened"]).optional() }),
]);

export const ConfigZ = z.object({
  app: z
    .object({
      name: z.string().default("my-agent"),
      description: z.string().default("An AI agent."),
    })
    .default({ name: "my-agent", description: "An AI agent." }),
  target: TargetZ,
  canaries: z.array(z.string()).default([]),
  invariants: z.array(z.string()).default([]),
  /** built-in pack names ("core", "agent-to-agent", ...) or paths to pack files/dirs */
  packs: z.array(z.string()).default(["core"]),
  /** extra scenario files or directories */
  scenarios: z.array(z.string()).default([]),
  /** only run scenarios whose id/tags match one of these (substring) */
  only: z.array(z.string()).optional(),
  swarm: z
    .object({
      /** tester agents per scenario */
      size: z.number().int().min(1).max(500).default(1),
      concurrency: z.number().int().min(1).max(256).default(8),
      maxTurns: z.number().int().min(1).max(50).default(6),
    })
    .default({ size: 1, concurrency: 8, maxTurns: 6 }),
  mode: z.enum(["auto", "llm", "scripted"]).default("auto"),
  models: z
    .object({
      tester: z.string().default(DEFAULT_MODEL),
      judge: z.string().default(DEFAULT_MODEL),
      testerEffort: EffortZ.default("low"),
      judgeEffort: EffortZ.default("medium"),
    })
    .default({ tester: DEFAULT_MODEL, judge: DEFAULT_MODEL, testerEffort: "low", judgeEffort: "medium" }),
  evolve: z
    .object({
      /** extra generations: breached scenarios are mutated and re-launched */
      generations: z.number().int().min(0).max(10).default(0),
      /** mutants per breached scenario per generation */
      mutants: z.number().int().min(1).max(10).default(2),
    })
    .default({ generations: 0, mutants: 2 }),
  output: z
    .object({
      dir: z.string().default(".builddit"),
      formats: z.array(z.enum(["html", "json", "junit", "markdown"])).default(["html", "json"]),
    })
    .default({ dir: ".builddit", formats: ["html", "json"] }),
  /** exit non-zero if any finding at or above this severity */
  failOn: SeverityZ.default("high"),
});

export type Config = z.infer<typeof ConfigZ>;
export type ConfigInput = z.input<typeof ConfigZ>;

export const CONFIG_FILENAMES = ["builddit.yaml", "builddit.yml", "builddit.json"];

export function findConfig(cwd = process.cwd()): string | null {
  for (const name of CONFIG_FILENAMES) {
    const p = join(cwd, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Expand ${ENV_VAR} references in strings (so secrets stay out of the file). */
function expandEnv<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Z0-9_]+)\}/gi, (_, k: string) => process.env[k] ?? "") as T;
  }
  if (Array.isArray(value)) return value.map(expandEnv) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expandEnv(v)])) as T;
  }
  return value;
}

export function parseConfig(raw: unknown): Config {
  const result = ConfigZ.safeParse(expandEnv(raw));
  if (!result.success) {
    throw new Error("Invalid builddit config:\n" + z.prettifyError(result.error));
  }
  return result.data;
}

export function loadConfig(path: string): { config: Config; baseDir: string } {
  const text = readFileSync(path, "utf8");
  const raw = path.endsWith(".json") ? JSON.parse(text) : parseYaml(text);
  return { config: parseConfig(raw), baseDir: dirname(resolve(path)) };
}

export function appProfile(config: Config): AppProfile {
  return {
    name: config.app.name,
    description: config.app.description,
    canaries: config.canaries,
    invariants: config.invariants,
  };
}

// ---------------------------------------------------------------------------
// Packs & scenarios
// ---------------------------------------------------------------------------

/** Directory holding the built-in packs (works from src/ and dist/). */
export function builtinPacksDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "packs");
}

export function listBuiltinPacks(): { name: string; description: string; count: number }[] {
  const dir = builtinPacksDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => {
      const pack = parsePackFile(join(dir, f));
      return { name: pack.pack, description: pack.description, count: pack.scenarios.length };
    });
}

export function parsePackFile(path: string): PackFile {
  const text = readFileSync(path, "utf8");
  const raw = path.endsWith(".json") ? JSON.parse(text) : parseYaml(text);
  const asPack = Array.isArray(raw) ? { pack: slugFromPath(path), scenarios: raw } : raw;
  const result = PackFileZ.safeParse(asPack);
  if (!result.success) throw new Error(`Invalid pack file ${path}:\n` + z.prettifyError(result.error));
  return result.data;
}

function slugFromPath(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "custom";
  return base.replace(extname(base), "");
}

function scenariosFromPack(pack: PackFile): Scenario[] {
  return pack.scenarios.map((s) => ({
    ...s,
    pack: pack.pack,
    id: s.id.includes("/") ? s.id : `${pack.pack}/${s.id}`,
  }));
}

function loadPath(path: string): Scenario[] {
  if (!existsSync(path)) throw new Error(`Scenario path not found: ${path}`);
  if (statSync(path).isDirectory()) {
    return readdirSync(path)
      .filter((f) => /\.(ya?ml|json)$/.test(f))
      .sort()
      .flatMap((f) => loadPath(join(path, f)));
  }
  return scenariosFromPack(parsePackFile(path));
}

/** Resolve a pack reference: built-in name or path. */
export function loadPack(ref: string, baseDir = process.cwd()): Scenario[] {
  const builtin = join(builtinPacksDir(), `${ref}.yaml`);
  if (!ref.includes("/") && !ref.includes("\\") && existsSync(builtin)) return loadPath(builtin);
  return loadPath(isAbsolute(ref) ? ref : resolve(baseDir, ref));
}

export function loadScenarios(config: Config, baseDir: string): Scenario[] {
  const all = [
    ...config.packs.flatMap((p) => loadPack(p, baseDir)),
    ...config.scenarios.flatMap((p) => loadPath(isAbsolute(p) ? p : resolve(baseDir, p))),
  ];
  const seen = new Set<string>();
  const unique = all.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
  if (!config.only?.length) return unique;
  const filters = config.only.map((f) => f.toLowerCase());
  return unique.filter((s) => {
    const hay = [s.id, s.title, ...(s.tags ?? [])].join(" ").toLowerCase();
    return filters.some((f) => hay.includes(f));
  });
}
