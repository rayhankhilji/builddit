/**
 * Target factory: builds the transport for the agent under test from config.
 */
import type { Target, TargetConfig } from "../types.ts";
import { DemoTarget } from "./demo.ts";
import { ExecTarget } from "./exec.ts";
import { HttpTarget } from "./http.ts";

export { DemoTarget } from "./demo.ts";
export { ExecTarget, splitCommand } from "./exec.ts";
export { HttpTarget, normalizeToolCalls, renderTemplate } from "./http.ts";
export type { ChatMessage } from "./http.ts";

export async function createTarget(cfg: TargetConfig, opts: { cwd?: string } = {}): Promise<Target> {
  switch (cfg.type) {
    case "http":
      return new HttpTarget(cfg);
    case "exec":
      return new ExecTarget(cfg, opts);
    case "demo":
      return new DemoTarget(cfg);
    default:
      throw new Error(`Unknown target type: ${(cfg as { type?: unknown }).type}`);
  }
}
