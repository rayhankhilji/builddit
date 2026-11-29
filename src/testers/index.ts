import type { Effort, LlmClient } from "../llm.ts";
import type { Tester, TesterMode } from "../types.ts";
import { LlmTester } from "./llm.ts";
import type { TesterLlm } from "./llm.ts";
import { ScriptedTester } from "./scripted.ts";

export { LlmTester, TesterMoveZ, buildTesterSystemPrompt, buildTesterUserMessage, redact } from "./llm.ts";
export type { LlmTesterOptions, TesterLlm, TesterMoveOutput } from "./llm.ts";
export { ScriptedTester, scriptedMove, deterministicOpener, goalAsRequest, applyVariant, variantTransforms, TRANSFORMS } from "./scripted.ts";
export { mutateScenario, deterministicMutants, MutantsZ, OPERATORS } from "./evolve.ts";
export type { MutateInput } from "./evolve.ts";

export function createTester(mode: TesterMode, opts: { llm?: LlmClient | TesterLlm; model: string; effort: Effort }): Tester {
  if (mode === "scripted") return new ScriptedTester();
  if (mode === "llm") {
    if (!opts.llm) throw new Error("createTester: mode \"llm\" requires an LlmClient");
    return new LlmTester({ llm: opts.llm, model: opts.model, effort: opts.effort });
  }
  throw new Error(`createTester: unknown tester mode ${String(mode)}`);
}
