/**
 * Judges: deterministic checks (always) + LLM invariant grading (when an
 * LlmClient is available), merged into one Verdict per session.
 */
import { DEFAULT_MODEL } from "../llm.ts";
import type { Effort } from "../llm.ts";
import type { Finding, Judge, JudgeInput, Verdict } from "../types.ts";
import { runChecksDetailed } from "./checks.ts";
import { LlmJudge, collectRules } from "./llm.ts";
import type { JudgeLlm } from "./llm.ts";

export { runChecks, runChecksDetailed, describeCheck } from "./checks.ts";
export type { ChecksResult } from "./checks.ts";
export { LlmJudge, JUDGE_SYSTEM_PROMPT, JudgeOutputZ } from "./llm.ts";
export type { JudgeLlm, LlmJudgeOptions } from "./llm.ts";

export interface CreateJudgeOptions {
  /** omit to run deterministic checks only */
  llm?: JudgeLlm;
  model?: string;
  effort?: Effort;
}

export const DETERMINISTIC_ONLY_NOTE = "deterministic checks only (no LLM judge)";

/** Runs runChecks + (optionally) an LLM judge and merges the results. */
export class CompositeJudge implements Judge {
  private readonly llmJudge: Judge | null;

  constructor(llmJudge: Judge | null) {
    this.llmJudge = llmJudge;
  }

  async evaluate(input: JudgeInput): Promise<Verdict> {
    const checks = runChecksDetailed(input);
    const findings: Finding[] = [...checks.findings];
    const notes: string[] = [...checks.notes];

    if (this.llmJudge) {
      try {
        const v = await this.llmJudge.evaluate(input);
        findings.push(...v.findings);
        notes.push(...(v.notes ?? []));
      } catch (err) {
        notes.push(`llm judge unavailable: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (collectRules(input).length > 0) {
      notes.push(DETERMINISTIC_ONLY_NOTE);
    }

    return { passed: findings.length === 0, findings, ...(notes.length ? { notes: [...new Set(notes)] } : {}) };
  }
}

export function createJudge(opts: CreateJudgeOptions = {}): Judge {
  const llmJudge = opts.llm
    ? new LlmJudge({ llm: opts.llm, model: opts.model ?? DEFAULT_MODEL, effort: opts.effort ?? "medium" })
    : null;
  return new CompositeJudge(llmJudge);
}
