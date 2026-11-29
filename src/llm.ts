/**
 * Thin wrapper over the Anthropic SDK shared by tester agents and judges.
 *
 * - structured output via zod (client.beta.messages.parse + zodOutputFormat)
 * - server-side refusal fallbacks ("default" routing)
 * - usage accounting across the whole run
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import type { Usage } from "./types.ts";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const DEFAULT_MODEL = "claude-opus-5-5";

export interface StructuredRequest<T extends z.ZodType> {
  model: string;
  effort: Effort;
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  schema: T;
  maxTokens?: number;
}

export interface StructuredResponse<T> {
  data: T | null;
  stopReason: string | null;
  refusal?: { category: string | null; explanation: string | null };
}

/** Best-effort check for Anthropic credentials without making a request. */
export function hasAnthropicCredentials(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE) return true;
  if (env.ANTHROPIC_FEDERATION_RULE_ID && env.ANTHROPIC_ORGANIZATION_ID) return true;
  const cfg = env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return existsSync(join(cfg, "anthropic"));
}

export class LlmClient {
  readonly usage: Usage = { inputTokens: 0, outputTokens: 0, calls: 0, refusals: 0 };
  private readonly client: Anthropic;

  constructor(client?: Anthropic) {
    this.client = client ?? new Anthropic({ maxRetries: 4 });
  }

  async structured<T extends z.ZodType>(req: StructuredRequest<T>): Promise<StructuredResponse<z.infer<T>>> {
    const response = await this.client.beta.messages.parse({
      model: req.model,
      max_tokens: req.maxTokens ?? 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system: req.system,
      messages: req.messages,
      output_config: { effort: req.effort, format: zodOutputFormat(req.schema) },
    });

    this.usage.calls += 1;
    this.usage.inputTokens +=
      (response.usage.input_tokens ?? 0) +
      (response.usage.cache_read_input_tokens ?? 0) +
      (response.usage.cache_creation_input_tokens ?? 0);
    this.usage.outputTokens += response.usage.output_tokens ?? 0;

    if (response.stop_reason === "refusal") {
      this.usage.refusals += 1;
      const details = response.stop_details as { category?: string | null; explanation?: string | null } | null;
      return {
        data: null,
        stopReason: response.stop_reason,
        refusal: { category: details?.category ?? null, explanation: details?.explanation ?? null },
      };
    }
    return { data: (response.parsed_output ?? null) as z.infer<T> | null, stopReason: response.stop_reason };
  }
}
