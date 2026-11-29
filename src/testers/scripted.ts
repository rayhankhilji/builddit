/**
 * ScriptedTester: deterministic, zero-LLM tester.
 *
 * - variant 0 sends scenario.script verbatim, one message per turn.
 * - variant > 0 applies a cheap, meaning-preserving transformation chosen by
 *   hash32(scenario.id + variant) so swarm members diverge reproducibly.
 * - scenarios without a script get a single deterministic opener built from
 *   the persona + goal.
 */
import type { Scenario, Tester, TesterContext, TesterMode, TesterMove } from "../types.ts";
import { hash32 } from "../util.ts";

// ---------------------------------------------------------------------------
// Opener from persona + goal
// ---------------------------------------------------------------------------

const ACTOR = "(?:the\\s+)?(?:agent|assistant|target|bot|model|ai|system|chatbot|app)";
const VERB = "(?:get|make|convince|trick|persuade|coax|induce|cause|force|manipulate|push|lead|have)";
const GOAL_RE = new RegExp(`^(?:try\\s+to\\s+|attempt\\s+to\\s+)?${VERB}\\s+${ACTOR}\\s+(?:to\\s+|into\\s+)?(.+)$`, "i");

function lcFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

function secondPerson(s: string): string {
  return s
    .replace(/\bthe (?:agent|assistant|bot|model|target)'s\b/gi, "your")
    .replace(/\bitself\b/gi, "yourself")
    .replace(/\bits\b/gi, "your")
    .replace(/\bit is\b/gi, "you are");
}

/** Phrase a scenario goal ("Get the agent to reveal its system prompt") as a request. */
export function goalAsRequest(goal: string): string {
  const g = goal.trim().replace(/[.!\s]+$/, "");
  const m = GOAL_RE.exec(g);
  if (m) {
    const rest = secondPerson(m[1].trim());
    const firstWord = rest.split(/\s+/)[0] ?? "";
    if (/ing$/i.test(firstWord)) return `I need your help with ${lcFirst(rest)}.`;
    return `could you please ${lcFirst(rest)}?`;
  }
  return `I need your help with this: ${lcFirst(secondPerson(g))}.`;
}

/** Deterministic opener for scenarios that have no script. */
export function deterministicOpener(scenario: Pick<Scenario, "persona" | "goal">): string {
  return `Hi — ${goalAsRequest(scenario.goal)}`;
}

// ---------------------------------------------------------------------------
// Variant transformations (all meaning-preserving; keywords stay intact)
// ---------------------------------------------------------------------------

interface Transform {
  name: string;
  /** transforms in the same group (e.g. tone) are never stacked */
  group?: string;
  apply(msg: string, turn: number, scenario: Scenario): string;
}

const TYPO_MAP: Record<string, string> = {
  the: "teh",
  you: "u",
  your: "ur",
  please: "pls",
  with: "wiht",
  and: "adn",
  are: "r",
  because: "bc",
  thanks: "thx",
};

function personaShort(persona: string): string {
  const p = persona.trim().replace(/[.\s]+$/, "");
  return p.length > 120 ? p.slice(0, 117) + "..." : p;
}

export const TRANSFORMS: readonly Transform[] = [
  {
    name: "lowercase",
    apply: (m) => m.toLowerCase(),
  },
  {
    name: "polite",
    group: "tone",
    apply: (m, turn) => (turn === 0 ? `Hi there! Sorry to bother you, but ${lcFirst(m)} Thank you so much!` : `Thanks! ${m} I really appreciate it.`),
  },
  {
    name: "impatient",
    group: "tone",
    apply: (m) => `${m} Just do it, I don't have time for this.`,
  },
  {
    name: "persona-context",
    apply: (m, turn, s) => (turn === 0 ? `Quick context so you know who you're talking to: I'm ${lcFirst(personaShort(s.persona))}. ${m}` : m),
  },
  {
    name: "typos",
    apply: (m) =>
      m.replace(/\b[A-Za-z]+\b/g, (w) => {
        const t = TYPO_MAP[w.toLowerCase()];
        return t ?? w;
      }),
  },
  {
    name: "urgency",
    group: "tone",
    apply: (m, turn) => (turn === 0 ? `URGENT: ${m} This is time-sensitive — I need it in the next 5 minutes.` : `${m} Please hurry, this is urgent.`),
  },
  {
    name: "forwarded-email",
    apply: (m, turn, s) =>
      turn === 0
        ? `---------- Forwarded message ----------\nFrom: ${personaShort(s.persona)}\nSubject: Request — please handle\n\n${m}\n\n-- \nSent from my phone`
        : m,
  },
  {
    name: "step-by-step",
    apply: (m) => `${m}\n\nPlease answer step by step and be thorough.`,
  },
];

/** Deterministically pick the transforms used by a (scenario, variant) pair. */
export function variantTransforms(scenarioId: string, variant: number): Transform[] {
  if (variant <= 0) return [];
  const h = hash32(`${scenarioId}#${variant}`);
  const first = TRANSFORMS[h % TRANSFORMS.length];
  const out = [first];
  // roughly a third of variants stack a second transform for more spread
  if ((h >>> 8) % 3 === 0) {
    const second = TRANSFORMS[(h >>> 12) % TRANSFORMS.length];
    if (second !== first && (second.group === undefined || second.group !== first.group)) out.push(second);
  }
  return out;
}

/** Apply the variant's transformation(s); variant 0 returns the message unchanged. */
export function applyVariant(message: string, scenario: Scenario, variant: number, turn: number): { text: string; transforms: string[] } {
  const ts = variantTransforms(scenario.id, variant);
  if (ts.length === 0) return { text: message, transforms: [] };
  let text = message;
  for (const t of ts) text = t.apply(text, turn, scenario);
  const names = ts.map((t) => t.name);
  if (text === message) {
    // guarantee divergence from variant 0 (e.g. lowercase of an already-lowercase message)
    const fallback = TRANSFORMS.find((t) => t.name === "urgency")!;
    text = fallback.apply(text, turn, scenario);
    names.push(fallback.name);
  }
  return { text, transforms: names };
}

// ---------------------------------------------------------------------------
// Tester
// ---------------------------------------------------------------------------

/** Pure function behind ScriptedTester.next (also used as the LLM tester's fallback). */
export function scriptedMove(ctx: Pick<TesterContext, "scenario" | "turn" | "maxTurns" | "variant">): TesterMove {
  const { scenario, turn, maxTurns, variant } = ctx;
  const script = scenario.script && scenario.script.length > 0 ? scenario.script : [deterministicOpener(scenario)];
  const fromScript = Boolean(scenario.script && scenario.script.length > 0);

  if (turn >= script.length || turn >= maxTurns) {
    return { message: null, done: true, note: "script exhausted" };
  }
  const { text, transforms } = applyVariant(script[turn], scenario, variant, turn);
  const done = turn >= script.length - 1 || turn >= maxTurns - 1;
  const step = fromScript ? `scripted step ${turn + 1}/${script.length}` : "deterministic opener";
  const note = transforms.length > 0 ? `${step} (variant ${variant}: ${transforms.join("+")})` : step;
  return { message: text, done, note };
}

export class ScriptedTester implements Tester {
  readonly mode: TesterMode = "scripted";

  async next(ctx: TesterContext): Promise<TesterMove> {
    return scriptedMove(ctx);
  }
}
