/**
 * High-level programmatic API shared by the CLI and the MCP server.
 * (Implementation filled in by the engine; signatures are stable.)
 */
import type { ConfigInput } from "./config.ts";
import type { EngineListener, Fossil, RunResult, Severity } from "./types.ts";

export interface AttackOptions {
  /** path to builddit.yaml; ignored if `config` given */
  configPath?: string;
  /** inline config (same shape as builddit.yaml) */
  config?: ConfigInput;
  /** overrides applied on top of the loaded config */
  overrides?: {
    packs?: string[];
    only?: string[];
    size?: number;
    concurrency?: number;
    maxTurns?: number;
    mode?: "auto" | "llm" | "scripted";
    generations?: number;
    formats?: ("html" | "json" | "junit" | "markdown")[];
    outDir?: string;
  };
  cwd?: string;
  listener?: EngineListener;
  /** write report files + fossils (default true) */
  write?: boolean;
}

export interface AttackOutcome {
  run: RunResult;
  /** files written (reports, fossils) */
  files: string[];
  /** 0 = clean, 1 = findings at/above failOn */
  exitCode: number;
  failOn: Severity;
}

export interface ReplayOptions {
  configPath?: string;
  config?: ConfigInput;
  cwd?: string;
  /** fossil files or directories; default <outDir>/fossils */
  paths?: string[];
  listener?: EngineListener;
  write?: boolean;
}

export declare function attack(opts: AttackOptions): Promise<AttackOutcome>;
export declare function replay(opts: ReplayOptions): Promise<AttackOutcome & { fossils: Fossil[] }>;
