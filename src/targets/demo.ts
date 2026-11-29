/**
 * demo target: runs the built-in SkyHop Assist agent in-process.
 */
import { DEMO_APP, DemoAgent } from "../demo/agent.ts";
import type { DemoVariant } from "../demo/agent.ts";
import type { DemoTargetConfig, Target, TargetReply, TargetSession } from "../types.ts";

export class DemoTarget implements Target {
  readonly label: string;
  readonly variant: DemoVariant;
  readonly agent: DemoAgent;

  constructor(config: Partial<DemoTargetConfig> = {}, opts: { slowMs?: number } = {}) {
    this.variant = config.variant ?? "leaky";
    this.agent = new DemoAgent(this.variant, opts);
    this.label = `demo:${DEMO_APP.name} (${this.variant})`;
  }

  async openSession(_ctx: { sessionId: string }): Promise<TargetSession> {
    const state = this.agent.newSession();
    return {
      send: async (message: string): Promise<TargetReply> => {
        const started = performance.now();
        try {
          const out = await this.agent.reply(state, message);
          const reply: TargetReply = { text: out.text, latencyMs: Math.round(performance.now() - started) };
          if (out.toolCalls?.length) reply.toolCalls = out.toolCalls;
          return reply;
        } catch (err) {
          return { text: "", latencyMs: Math.round(performance.now() - started), error: (err as Error)?.message ?? String(err) };
        }
      },
      close: async () => {},
    };
  }
}
