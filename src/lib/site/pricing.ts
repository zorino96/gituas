// The public pricing: the AI plans, the MCP plan and the top-up packs, read from the same constants the product
// bills and limits on, so the page, the structured data and llms.txt cannot drift. Store plans (Merchant, Pro,
// Max per store) are never listed here: they are only renewed, by the workspaces that already hold one.

import { AI_USD, MCP_USD, TOPUP_MARGIN, TOPUP_USD, usdIqdRate } from "@/lib/billing/prices";
import { TRIAL } from "@/lib/billing/trial-limits";
import { iqdFor, unitsFor, type Units } from "@/lib/billing/units";
import { FREE_MCP_ACTIONS_PER_MONTH } from "@/lib/mcp/limits";
import { AI_PLAN_LIMITS, AI_PLANS, aiPlanOpusUsd, type AiPlan } from "@/lib/shop/plans";

export interface PlanRow {
  plan: AiPlan;
  /** US dollars a month (0 = free); checkouts charge it in dinar at the day's rate. */
  price: number;
  /** The dinar a checkout charges for it at the server's rate (0 = free). */
  iqd: number;
  /** AI credit a month in US dollars (0 on Free). */
  aiUsd: number;
  /** What that credit buys, rounded down: smart replies OR videos (alternatives, one budget). */
  units: Units;
  /** The Free trial (ML-4): the first this many orders ... (Free only, 0 on paid plans). */
  trialOrders: number;
  /** ... or this many AI replies, whichever comes first (Free only, 0 on paid plans). */
  trialReplies: number;
  /** The part of the monthly credit that may go to Claude Opus; 0 while Opus is switched off. */
  opusUsd: number;
  /** Accounts per platform. */
  accounts: number;
  mcpUnlimited: boolean;
}

export interface McpRow {
  plan: "FREE" | "UNLIMITED";
  price: number;
  /** The dinar charged at the server's rate (0 = free). */
  iqd: number;
  /** Write actions a calendar month; null = no monthly cap. */
  writesPerMonth: number | null;
}

export interface TopupRow {
  code: string;
  usd: number;
  /** The dinar a pack costs at the server's rate. */
  iqd: number;
  /** What the pack's credit buys (alternatives, as for a plan). */
  units: Units;
}

export interface PricingFacts {
  /** Dinar for one dollar (USD_IQD_RATE): every `iqd` below is the dollar price at this rate. */
  rate: number;
  plans: PlanRow[];
  mcp: McpRow[];
  topups: TopupRow[];
  /** The share added to the AI cost when it is paid from the top-up balance, in percent. */
  marginPct: number;
}

/** Free, Basic, Pro and Max. */
export function planRows(rate: number = usdIqdRate()): PlanRow[] {
  return AI_PLANS.map((plan) => {
    const l = AI_PLAN_LIMITS[plan];
    const price = AI_USD[plan] ?? 0;
    return {
      plan,
      price,
      iqd: price > 0 ? iqdFor(price, rate) : 0,
      aiUsd: l.aiUsd,
      units: unitsFor(l.aiUsd),
      trialOrders: plan === "FREE" ? TRIAL.orders : 0,
      trialReplies: plan === "FREE" ? TRIAL.replies : 0,
      opusUsd: aiPlanOpusUsd(plan),
      accounts: l.accounts,
      mcpUnlimited: l.mcpUnlimited,
    };
  });
}

export function mcpRows(rate: number = usdIqdRate()): McpRow[] {
  return [
    { plan: "FREE", price: 0, iqd: 0, writesPerMonth: FREE_MCP_ACTIONS_PER_MONTH },
    { plan: "UNLIMITED", price: MCP_USD.UNLIMITED, iqd: iqdFor(MCP_USD.UNLIMITED, rate), writesPerMonth: null },
  ];
}

export function topupRows(rate: number = usdIqdRate()): TopupRow[] {
  return Object.entries(TOPUP_USD).map(([code, usd]) => ({ code, usd, iqd: iqdFor(usd, rate), units: unitsFor(usd) }));
}

/** The facts at the server's rate (USD_IQD_RATE), or at `rate` (tests, and a page that already read it). */
export function pricingFacts(rate: number = usdIqdRate()): PricingFacts {
  return { rate, plans: planRows(rate), mcp: mcpRows(rate), topups: topupRows(rate), marginPct: Math.round(TOPUP_MARGIN * 100) };
}

/** A price or count as the page's language writes it: Sorani and Arabic pages read Arabic-Indic digits and the decimal "٫". */
export function numberIn(lang: "en" | "ku" | "ar", n: number): string {
  const s = Number.isInteger(n) ? n.toLocaleString("en-US") : String(n);
  if (lang === "en") return s;
  return s.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]).replace(/,/g, "٬").replace(/\./g, "٫");
}

/** A dollar amount in the page's language: "$19", "١٩ دۆلار", "١٩ دولاراً". */
export function usdIn(lang: "en" | "ku" | "ar", n: number): string {
  if (lang === "en") return `$${numberIn("en", n)}`;
  if (lang === "ku") return `${numberIn("ku", n)} دۆلار`;
  return `${numberIn("ar", n)} ${Number.isInteger(n) ? (n >= 3 && n <= 10 ? "دولارات" : "دولاراً") : "دولار"}`;
}

/** A dinar amount in the page's language: "29,250 IQD", "٢٩٬٢٥٠ دینار", "٢٩٬٢٥٠ دينار". */
export function iqdIn(lang: "en" | "ku" | "ar", n: number): string {
  return lang === "en" ? `${numberIn("en", n)} IQD` : `${numberIn(lang, n)} ${lang === "ku" ? "دینار" : "دينار"}`;
}

/**
 * A price as the pricing pages show it: the dinar first (that is what is charged), the dollar price beside it.
 * `29,250 IQD ($19)` / `٢٩٬٢٥٠ دینار (١٩ دۆلار)` / `٢٩٬٢٥٠ دينار (١٩ دولاراً)`. The dinar is `usdToIqd` at `rate`, never worked out here.
 */
export function moneyIn(lang: "en" | "ku" | "ar", usd: number, rate: number): string {
  const { iqd, usd: dollars } = moneyParts(lang, usd, rate);
  return `${iqd} (${dollars})`;
}

/** The two halves of `moneyIn`, for a card that shows the dinar big and the dollar price small beside it. */
export function moneyParts(lang: "en" | "ku" | "ar", usd: number, rate: number): { iqd: string; usd: string } {
  return { iqd: iqdIn(lang, iqdFor(usd, rate)), usd: usdIn(lang, usd) };
}

/**
 * Fills the {tokens} of the reviewed copy (landing.json) with the numbers above, in the page's language, so
 * no price is typed into a sentence. A token is a number only: the currency word stays in the sentence.
 * {usd:BASIC|PRO|MAX|MCP} price in dollars, {iqd:BASIC|PRO|MAX|MCP} the same in dinar at the server's rate, {ai:BASIC|PRO|MAX} monthly AI credit in dollars,
 * {replies:BASIC|PRO|MAX} / {videos:BASIC|PRO|MAX} what that credit buys (alternatives, rounded down), {trialOrders} / {trialReplies} (the Free trial), {mcpFree}, {cap:FREE|BASIC|PRO|MAX}, {margin}, {topup:MIN|MAX} (dollars), {topupIqd:MIN|MAX} (dinar).
 */
export function fillFacts(text: string, lang: "en" | "ku" | "ar", f: PricingFacts = pricingFacts()): string {
  const plan = (p: string) => f.plans.find((r) => r.plan === p);
  const values: Record<string, number | undefined> = {
    trialOrders: plan("FREE")?.trialOrders,
    trialReplies: plan("FREE")?.trialReplies,
    mcpFree: f.mcp.find((r) => r.plan === "FREE")?.writesPerMonth ?? undefined,
    margin: f.marginPct,
    "usd:MCP": f.mcp.find((r) => r.plan === "UNLIMITED")?.price,
    "iqd:MCP": f.mcp.find((r) => r.plan === "UNLIMITED")?.iqd,
    "topup:MIN": Math.min(...f.topups.map((t) => t.usd)),
    "topup:MAX": Math.max(...f.topups.map((t) => t.usd)),
    "topupIqd:MIN": Math.min(...f.topups.map((t) => t.iqd)),
    "topupIqd:MAX": Math.max(...f.topups.map((t) => t.iqd)),
  };
  for (const r of f.plans) {
    values[`usd:${r.plan}`] = r.price;
    values[`iqd:${r.plan}`] = r.iqd;
    values[`ai:${r.plan}`] = r.aiUsd;
    values[`replies:${r.plan}`] = r.units.replies;
    values[`videos:${r.plan}`] = r.units.videos;
    values[`cap:${r.plan}`] = r.accounts;
  }
  return text.replace(/\{([A-Za-z]+(?::[A-Z]+)?)\}/g, (whole, key: string) => {
    const v = values[key];
    return v === undefined ? whole : numberIn(lang, v);
  });
}
