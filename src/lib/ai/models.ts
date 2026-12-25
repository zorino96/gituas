// The only two models Gituas uses, both through kurd.gg (one key): Claude Haiku for everything, and
// Claude Opus only for stores on a plan that includes it (replies, analysis, video scripts).
//
// Prices here are an ASSUMPTION used to keep each store's monthly AI spending inside what its plan
// pays for: the public list price of the nearest tier, in USD per million tokens. kurd.gg's real
// rates are not published, so this is an upper bound. AI_PRICE_SCALE (env, default 1) scales every
// price at once when the real rate is known: 0.5 makes every allowance last twice as long.

export type AiTier = "haiku" | "opus";

export const DEFAULT_MODEL: Record<AiTier, string> = {
  haiku: "cc/claude-haiku-5-5",
  opus: "cc/claude-opus-5-5",
};

/**
 * Whether Opus may be used at all. AI_OPUS_ENABLED=0 makes all of Gituas Haiku-only (the key in use has no Opus): no call asks
 * for Opus, no plan's Opus part is spent, and the Max plan is not sold. Anything but "0" leaves Opus available.
 */
export function opusAvailable(): boolean {
  return process.env.AI_OPUS_ENABLED?.trim() !== "0";
}

/** The kurd.gg model id of a tier; the environment may name another model of the same tier. Opus is Haiku while Opus is switched off. */
export function modelFor(tier: AiTier): string {
  const useOpus = tier === "opus" && opusAvailable();
  const named = useOpus ? process.env.KURDGG_MODEL_OPUS : process.env.KURDGG_MODEL;
  return named?.trim() || DEFAULT_MODEL[useOpus ? "opus" : "haiku"];
}

/** Which tier a model id belongs to (anything that is not an Opus model is priced as Haiku). */
export function tierOfModel(model: string): AiTier {
  return /opus/i.test(model) ? "opus" : "haiku";
}

/**
 * USD per million tokens, input and output. Haiku is Claude Haiku 5.5's list price ($0.10 / $0.50; until 2026-12-12 the old
 * Haiku 4.5 price $1 / $5 was booked here, which emptied every allowance ten times too fast). Opus stays at $5 / $25, above
 * Opus 5.5's $4 / $20: over-counting is the safe side, and Opus is switched off (AI_OPUS_ENABLED=0).
 */
export const LIST_PRICE_PER_MTOK: Record<AiTier, { in: number; out: number }> = {
  haiku: { in: 0.1, out: 0.5 },
  opus: { in: 5, out: 25 },
};

/**
 * Claude Haiku 5.5 is priced by the length of the prompt: a request whose prompt is OVER 100,000 tokens (all input tokens, cache
 * reads and writes too) pays the dearer price for the whole request, input and output. LIST_PRICE_PER_MTOK.haiku is the price up
 * to that line. Source: platform.claude.com/docs/en/about-claude/pricing, "Long context pricing", read 2026-12-26.
 */
export const HAIKU_LONG_PROMPT_TOKENS = 100_000;
export const HAIKU_LONG_PRICE_PER_MTOK = { in: 0.5, out: 2.5 };

/**
 * DeepSeek's own API at its PEAK price without cache hits, USD per million tokens (deepseek-flash, deepseek-v4-pro). Peak is
 * 01:00-04:00 and 06:00-10:00 UTC on weekdays, half price otherwise: the peak price is booked at any hour, the safe side.
 * Source: api-docs.deepseek.com/quick_start/pricing, read 2026-12-26.
 */
export const DEEPSEEK_PRICE_PER_MTOK = { flash: { in: 0.3, out: 1.2 }, pro: { in: 1.32, out: 3.96 } };

/**
 * What OpenRouter takes when credit is bought: 5.5 % by card (at least $0.80 a purchase). The usage.cost of a reply does not
 * contain it, so it is added when such a cost is booked (meter.ts recordCostUsd). Source: openrouter.ai/docs/faq, read 2026-12-26.
 */
export const OPENROUTER_FEE = 0.055;

/**
 * AI_PRICE_SCALE multiplies every recorded cost. Above 1 is always safe (it spends the allowance faster).
 * Below 1 would let real spend exceed the allowance, so it is floored at 0.6: lower it further in code only
 * after a month of the provider's invoices matches what is recorded.
 */
export function priceScale(): number {
  const v = Number(process.env.AI_PRICE_SCALE);
  return Number.isFinite(v) && v > 0 ? Math.min(10, Math.max(0.6, v)) : 1;
}

/**
 * What a call costs in micro-dollars (1 USD = 1,000,000). tokens x USD-per-million-tokens is
 * already micro-USD, so no unit conversion is needed. Rounded up, so a call is never free.
 */
export function microUsd(tier: AiTier, tokensIn: number, tokensOut: number): number {
  const long = tier === "haiku" && tokensIn > HAIKU_LONG_PROMPT_TOKENS;
  return priced(long ? HAIKU_LONG_PRICE_PER_MTOK : LIST_PRICE_PER_MTOK[tier], tokensIn, tokensOut, priceScale());
}

/**
 * The same for a call DeepSeek answered; a model that is not a "flash" one is priced as the pro one. Its price is DeepSeek's own,
 * so an AI_PRICE_SCALE below 1 (about the gateway's rates) never lowers it.
 */
export function deepseekMicroUsd(model: string, tokensIn: number, tokensOut: number): number {
  return priced(/flash/i.test(model) ? DEEPSEEK_PRICE_PER_MTOK.flash : DEEPSEEK_PRICE_PER_MTOK.pro, tokensIn, tokensOut, Math.max(1, priceScale()));
}

function priced(p: { in: number; out: number }, tokensIn: number, tokensOut: number, scale: number): number {
  // The tiny epsilon keeps floating-point noise (27,000 x 0.1 = 2700.0000000000005) from rounding a whole micro-dollar up.
  return Math.max(1, Math.ceil((Math.max(0, tokensIn) * p.in + Math.max(0, tokensOut) * p.out) * scale - 1e-6));
}

/** Tokens of the tool definitions sent with a chat call: they are English text and JSON, about 4 characters a token. */
export function toolTokens(tools: readonly unknown[]): number {
  return tools.length ? Math.ceil(JSON.stringify(tools).length / 4) : 0;
}

/**
 * Tokens of a text when the provider did not say. Sorani and Arabic script cost far more tokens
 * per character than English, so the estimate leans high: it is meant to over-count, not under-count.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2.3);
}
