// The public pricing: the AI plans, the MCP plan and the top-up packs, read from the same constants the product
// bills and limits on, so the page, the structured data and llms.txt cannot drift. Store plans (Merchant, Pro,
// Max per store) are never listed here: they are only renewed, by the workspaces that already hold one.
// Every price is shown in US dollars only (owner rule 2026-12-06): no dinar amount and no rate appear in these facts.
// The dinar a checkout charges is worked out at payment time (usdToIqd in src/lib/billing/prices.ts), never here.

import { MODEL_CATALOG } from "@/lib/ai/catalog";
import { mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { AI_USD, MCP_LATER_USD, TOPUP_MARGIN, TOPUP_USD } from "@/lib/billing/prices";
import { TRIAL } from "@/lib/billing/trial-limits";
import { planUnits, topUpUnits, type Units } from "@/lib/billing/units";
import type { PublicLang } from "./langs";
import { MAX_TG_CHANNELS, TG_ALBUM_MAX, TG_ALBUM_MIN, TG_DESC_MAX, TG_FILE_UPLOAD_MAX, TG_NAME_MAX, TG_PHOTO_UPLOAD_MAX, TG_SHORT_MAX } from "@/lib/telegram/rules";
import { FREE_MCP_MESSAGES_PER_MONTH, FREE_MCP_POSTS_PER_MONTH, FREE_MCP_READS_PER_DAY, FREE_MCP_REPLIES_PER_MONTH } from "@/lib/mcp/limits";
import { AI_PLAN_LIMITS, AI_PLANS, aiPlanOpusUsd, SHOP_LIMITS, type AiPlan } from "@/lib/shop/plans";
import { MAX_ACTIVE_RULES } from "@/lib/shop/rules/types";

/** How old a post may be for a Free standing rule: the database default (prisma/schema.prisma, expiryDays); a test holds them equal. */
export const RULE_POST_DAYS = 30;
/** How far ahead the MCP server schedules a post (mcp/tools/writes.ts, MAX_WHEN_MS); a test holds them equal. */
export const SCHEDULE_DAYS = 30;

export interface PlanRow {
  plan: AiPlan;
  /** US dollars a month (0 = free). */
  price: number;
  /** AI credit a month in US dollars (0 on Free). */
  aiUsd: number;
  /** What that credit buys, rounded down: smart replies OR videos (alternatives, one budget). */
  units: Units;
  /** The Free trial (ML-4): the first this many orders ... (Free only, 0 on paid plans). */
  trialOrders: number;
  /** ... or this many AI replies, whichever comes first (Free only, 0 on paid plans). */
  trialReplies: number;
  /** How many of the newest posts get automatic comment replies on Free (plans.ts, enforced by shop/gate.ts); 0 on paid plans, where it is not said. */
  freePosts: number;
  /** The part of the monthly credit that may go to Claude Opus; 0 while Opus is switched off. */
  opusUsd: number;
  /** Accounts per platform. */
  accounts: number;
  mcpUnlimited: boolean;
  /** The chat models this plan opens, short names, read from MODEL_CATALOG (minPlan). Free: the models open with the trial or any credit. */
  chatModels: string[];
}

export interface McpRow {
  plan: "FREE" | "UNLIMITED";
  price: number;
  /** Posts a calendar month (stories, carousels and scheduled posts included); null = no monthly cap. */
  writesPerMonth: number | null;
  /** Comment replies a calendar month; null = no monthly cap. */
  repliesPerMonth: number | null;
  /** Messages a calendar month; null = no monthly cap. */
  messagesPerMonth: number | null;
  /** The fair-use limit of platform reads a day on this plan; null = no daily read limit (a paid plan). */
  readsPerDay: number | null;
}

export interface TopupRow {
  code: string;
  usd: number;
  /** What the pack's credit buys (alternatives, as for a plan). */
  units: Units;
}

export interface PricingFacts {
  plans: PlanRow[];
  mcp: McpRow[];
  topups: TopupRow[];
  /** The share added to the AI cost when it is paid from the top-up balance, in percent. */
  marginPct: number;
}

/** The short brand name a pricing cell uses for a catalog model; a model that is not listed here falls back to its catalog label. */
const SHORT_MODEL_NAME: Record<string, string> = {
  "qwen/qwen3.7-flash": "Qwen",
  "deepseek/deepseek-v4-flash": "DeepSeek Flash",
  "google/gemini-2.5-flash-lite": "Gemini Flash Lite",
  "openai/gpt-6-luna": "GPT-6 Luna",
  "meta-llama/llama-4-maverick": "Llama",
  "deepseek/deepseek-v4-pro": "DeepSeek Pro",
  "google/gemini-3.8-flash": "Gemini Flash",
  "anthropic/claude-sonnet-5.5": "Claude Sonnet",
  "openai/gpt-6.2-sol": "GPT-6.2",
  "google/gemini-4-neon": "Gemini 4",
  "anthropic/claude-opus-5.5": "Claude Opus",
  "anthropic/claude-fable-5.2": "Claude Fable",
  "openai/gpt-6.2-astra": "GPT-6.2 Astra",
};

/** The chat models a plan opens beyond the cheaper plans, from MODEL_CATALOG: the same list the chat's model picker uses. */
export function chatModelsOf(plan: AiPlan): string[] {
  return MODEL_CATALOG.filter((m) => m.supportsTools && m.minPlan === plan).map((m) => SHORT_MODEL_NAME[m.id] ?? m.label);
}

/** Free, Basic, Pro and Max. */
export function planRows(): PlanRow[] {
  return AI_PLANS.map((plan) => {
    const l = AI_PLAN_LIMITS[plan];
    const price = AI_USD[plan] ?? 0;
    return {
      plan,
      price,
      aiUsd: l.aiUsd,
      units: planUnits(l.aiUsd),
      trialOrders: plan === "FREE" ? TRIAL.orders : 0,
      trialReplies: plan === "FREE" ? TRIAL.replies : 0,
      freePosts: plan === "FREE" ? (SHOP_LIMITS.FREE.posts ?? 0) : 0,
      opusUsd: aiPlanOpusUsd(plan),
      accounts: l.accounts,
      mcpUnlimited: l.mcpUnlimited,
      chatModels: chatModelsOf(plan),
    };
  });
}

export function mcpRows(): McpRow[] {
  return [
    { plan: "FREE", price: 0, writesPerMonth: FREE_MCP_POSTS_PER_MONTH, repliesPerMonth: FREE_MCP_REPLIES_PER_MONTH, messagesPerMonth: FREE_MCP_MESSAGES_PER_MONTH, readsPerDay: FREE_MCP_READS_PER_DAY },
    // The list price. The launch price ($4) is one first month only, so it is never shown as "a month"; mcpOfferLine says it in words.
    { plan: "UNLIMITED", price: MCP_LATER_USD, writesPerMonth: null, repliesPerMonth: null, messagesPerMonth: null, readsPerDay: null },
  ];
}

export function topupRows(): TopupRow[] {
  return Object.entries(TOPUP_USD).map(([code, usd]) => ({ code, usd, units: topUpUnits(usd) }));
}

/** The public pricing facts, all in US dollars. */
export function pricingFacts(): PricingFacts {
  return { plans: planRows(), mcp: mcpRows(), topups: topupRows(), marginPct: Math.round(TOPUP_MARGIN * 100) };
}

/** A price or count as the page's language writes it: Sorani and Arabic pages read Arabic-Indic digits and the decimal "٫"; Spanish and Portuguese their own separators. */
export function numberIn(lang: PublicLang, n: number): string {
  if (lang === "es") return n.toLocaleString("es-MX");
  if (lang === "pt") return n.toLocaleString("pt-BR");
  const s = Number.isInteger(n) ? n.toLocaleString("en-US") : String(n);
  if (lang === "en") return s;
  return s.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]).replace(/,/g, "٬").replace(/\./g, "٫");
}

/** A dollar amount in the page's language: "$19", "١٩ دۆلار", "١٩ دولاراً", and "US$19" in Spanish and Portuguese (a bare $ reads as pesos in much of Latin America). */
export function usdIn(lang: PublicLang, n: number): string {
  if (lang === "en") return `$${numberIn("en", n)}`;
  if (lang === "es" || lang === "pt") return `US$${numberIn(lang, n)}`;
  if (lang === "ku") return `${numberIn("ku", n)} دۆلار`;
  return `${numberIn("ar", n)} ${Number.isInteger(n) ? (n >= 3 && n <= 10 ? "دولارات" : "دولاراً") : "دولار"}`;
}

/** A price as the pricing pages show it: US dollars only (`$19`, `١٩ دۆلار`, `١٩ دولاراً`), never a dinar amount. */
export const moneyIn = usdIn;

/**
 * Fills the {tokens} of the reviewed copy (landing.json) with the numbers above, in the page's language, so
 * no price is typed into a sentence. A token is a number only: the currency word stays in the sentence.
 * {usd:BASIC|PRO|MAX|MCP} price in dollars, {ai:BASIC|PRO|MAX} monthly AI credit in dollars,
 * {replies:BASIC|PRO|MAX} / {videos:BASIC|PRO|MAX} what that credit buys (alternatives, rounded down), {trialOrders} / {trialReplies} (the Free trial), {mcpFree} (posts) / {mcpFreeReplies} / {mcpFreeMessages} / {mcpFreeReads} (reads a day), {cap:FREE|BASIC|PRO|MAX}, {margin}, {topup:MIN|MAX} (dollars).
 */
export function fillFacts(text: string, lang: PublicLang, f: PricingFacts = pricingFacts()): string {
  const plan = (p: string) => f.plans.find((r) => r.plan === p);
  const values: Record<string, number | undefined> = {
    trialOrders: plan("FREE")?.trialOrders,
    trialReplies: plan("FREE")?.trialReplies,
    mcpFree: f.mcp.find((r) => r.plan === "FREE")?.writesPerMonth ?? undefined,
    mcpFreeReplies: f.mcp.find((r) => r.plan === "FREE")?.repliesPerMonth ?? undefined,
    mcpFreeMessages: f.mcp.find((r) => r.plan === "FREE")?.messagesPerMonth ?? undefined,
    mcpFreeReads: f.mcp.find((r) => r.plan === "FREE")?.readsPerDay ?? undefined,
    mcpReadsPerDay: f.mcp.find((r) => r.plan === "FREE")?.readsPerDay ?? undefined,
    margin: f.marginPct,
    // Standing rules and scheduling, as the pages state them.
    freePosts: plan("FREE")?.freePosts,
    postDays: RULE_POST_DAYS,
    ruleCount: MAX_ACTIVE_RULES,
    rulesPerDay: SHOP_LIMITS.FREE.repliesPerDay ?? undefined,
    schedDays: SCHEDULE_DAYS,
    "usd:MCP": f.mcp.find((r) => r.plan === "UNLIMITED")?.price,
    "topup:MIN": Math.min(...f.topups.map((t) => t.usd)),
    "topup:MAX": Math.max(...f.topups.map((t) => t.usd)),
    // Telegram: the limits of src/lib/telegram/rules.ts, so no page types one of them.
    tgChannels: MAX_TG_CHANNELS,
    tgAlbumMin: TG_ALBUM_MIN,
    tgAlbumMax: TG_ALBUM_MAX,
    tgName: TG_NAME_MAX,
    tgShort: TG_SHORT_MAX,
    tgDesc: TG_DESC_MAX,
    tgPhotoMb: TG_PHOTO_UPLOAD_MAX / (1024 * 1024),
    tgFileMb: TG_FILE_UPLOAD_MAX / (1024 * 1024),
  };
  for (const r of f.plans) {
    values[`usd:${r.plan}`] = r.price;
    values[`ai:${r.plan}`] = r.aiUsd;
    values[`replies:${r.plan}`] = r.units.replies;
    values[`videos:${r.plan}`] = r.units.videos;
    values[`cap:${r.plan}`] = r.accounts;
  }
  // Two tokens are whole sentences, written by mcp-offer-words.ts from the price table: {mcpOffer} (the launch price) and {mcpYear} (the yearly plan).
  const words: Record<string, string> = { mcpOffer: mcpOfferLine(lang, (n) => numberIn(lang, n)), mcpYear: mcpYearLine(lang, (n) => numberIn(lang, n)) };
  return text.replace(/\{([A-Za-z]+(?::[A-Z]+)?)\}/g, (whole, key: string) => {
    if (key in words) return words[key];
    const v = values[key];
    return v === undefined ? whole : numberIn(lang, v);
  });
}
