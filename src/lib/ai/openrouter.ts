// OpenRouter as an extra chat provider (https://openrouter.ai/docs): one OpenAI-format endpoint for many models, picked by the
// USER per chat. It never replaces the default chain (Anthropic Haiku direct, see provider.ts); it is used only when
//   - OPENROUTER_API_KEY is set (and OPENROUTER_ENABLED is not "0"), AND
//   - a model was chosen for the step (ChatStepOptions.model), AND
//   - the workspace may pay for it (a paid AI plan, a top-up balance, or a test account).
// Everything else behaves exactly as without it. The key is read here only, sent only as a Bearer header, never logged or returned.
//
// Every reply is asked to carry its real cost (usage: {include: true} makes OpenRouter send usage.cost, in USD); chat.ts books
// that cost against the workspace (meter.ts recordCostUsd: allowance first, then the top-up balance at cost plus the margin).

import { createHash } from "node:crypto";

import { creditOf } from "./credit";
import { trialOf } from "@/lib/billing/free-trial";
import { aiPlanOf, plansOf } from "@/lib/shop/tenant-plans";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_REFERER = "https://gituas.com";
const TITLE = "Gituas";

/** The key, trimmed, or "" when it is missing. */
const keyOf = (): string => process.env.OPENROUTER_API_KEY?.trim() ?? "";

/** OpenRouter is switched on: a key is set and OPENROUTER_ENABLED is not "0". Without a key the feature is simply off. */
export function openrouterConfigured(): boolean {
  return keyOf().length > 0 && process.env.OPENROUTER_ENABLED?.trim() !== "0";
}

/** The model a chat starts with when the user picked "an OpenRouter model" without naming one (may be empty: then none). */
export function openrouterDefaultModel(): string {
  return cleanModel(process.env.OPENROUTER_DEFAULT_MODEL) ?? "";
}

/** An OpenRouter slug ("vendor/model", optionally ":variant"), or null. Anything else is never sent. */
export function cleanModel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim();
  return /^[a-z0-9][\w.-]{0,39}\/[a-z0-9][\w.:+@-]{0,79}$/i.test(m) && !m.includes("..") ? m : null;
}

/** A ":free" variant: free endpoints can keep what they are sent, so a buyer's words never go to them (chat.ts isFreeModel). */
export const isFreeOpenrouterModel = (model: string): boolean => model.endsWith(":free");

/** The opaque id sent as `user`: a hash of the workspace id, so OpenRouter can tell workspaces apart without knowing them. */
export function openrouterUser(scope: string | undefined): string | undefined {
  if (!scope) return undefined;
  return `gt_${createHash("sha256").update(`gituas:${scope}`).digest("hex").slice(0, 24)}`;
}

export function openrouterHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${keyOf()}`,
    "Content-Type": "application/json",
    "HTTP-Referer": process.env.OPENROUTER_REFERER?.trim() || DEFAULT_REFERER,
    "X-Title": TITLE,
  };
}

/** The extra body fields: usage accounting (so usage.cost comes back) and the opaque user id. */
export function openrouterExtra(scope: string | undefined): Record<string, unknown> {
  const user = openrouterUser(scope);
  return { usage: { include: true }, ...(user ? { user } : {}) };
}

/**
 * Whether this workspace may use an OpenRouter model: a paid AI plan, a top-up balance above zero (the Free starter credit
 * counts), a test account (UNLIMITED), or a running Free trial. Any other workspace only gets the default model. Never throws: a failure reads as no.
 */
export async function mayUseOpenrouter(scope: string): Promise<boolean> {
  try {
    if (await aiPlanOf(scope)) return true;
    if ((await creditOf(scope)) > 0) return true;
    if ((await plansOf(scope)).includes("UNLIMITED")) return true;
    // A workspace inside its Free trial: the picker opens only the cheapest FREE-tier models to it (modelAccessOf), and the reply is
    // booked at its real cost against the monthly allowance like the default model's, which stops the chat when it is used up.
    return (await trialOf(scope)).kind === "active";
  } catch {
    return false;
  }
}

/** usage.cost of a reply (USD) when it is a positive finite number, else null. */
export function readCostUsd(cost: unknown): number | null {
  const n = typeof cost === "number" ? cost : typeof cost === "string" && cost.trim() ? Number(cost) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
