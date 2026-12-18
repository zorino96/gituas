// OpenRouter as an extra chat provider (https://openrouter.ai/docs): one OpenAI-format endpoint for many models, picked by the
// USER per chat. It never replaces the default chain (Anthropic Haiku direct, see provider.ts); it is used only when
//   - OPENROUTER_API_KEY is set (and OPENROUTER_ENABLED is not "0"), AND
//   - a model was chosen for the step (ChatStepOptions.model), AND
//   - the workspace may pay for it (a plan above Free, or a test account).
// Everything else behaves exactly as without it. The key is read here only, sent only as a Bearer header, never logged or returned.
//
// Every reply is asked to carry its real cost (usage: {include: true} makes OpenRouter send usage.cost, in USD); chat.ts books
// that cost against the workspace (meter.ts recordCostUsd: allowance first, then the top-up balance at cost plus the margin).

import { createHash } from "node:crypto";

import { subscribedOf } from "@/lib/shop/tenant-plans";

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
export function openrouterExtra(scope: string | undefined, model?: string): Record<string, unknown> {
  const user = openrouterUser(scope);
  return { usage: { include: true }, ...(user ? { user } : {}), ...reasoningFor(model) };
}

/**
 * DeepSeek's V4 models think before they answer, and the thinking counts against max_tokens: measured 2026-12-18, a picture answer with
 * 700 tokens came back empty 2 times in 3 (finish "length"), a web answer with 1800 tokens 1 in 3. With reasoning off: 5 of 5, two to
 * three times faster. Only DeepSeek: other models keep their own default (some cannot switch it off).
 */
export function reasoningFor(model: string | undefined): Record<string, unknown> {
  return model && /^deepseek\//i.test(model) ? { reasoning: { enabled: false } } : {};
}

/**
 * Whether this workspace may use an OpenRouter model: only one on a plan above Free (subscribedOf). A Free workspace gets Haiku only, also
 * with gift credit or inside its Free trial (owner, 2026-12-12). Never throws: a failure reads as no.
 */
export const mayUseOpenrouter = (scope: string): Promise<boolean> => subscribedOf(scope);

/** usage.cost of a reply (USD) when it is a positive finite number, else null. */
export function readCostUsd(cost: unknown): number | null {
  const n = typeof cost === "number" ? cost : typeof cost === "string" && cost.trim() ? Number(cost) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
