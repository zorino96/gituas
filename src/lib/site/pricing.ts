// The public pricing: the AI plans, the MCP plan and the top-up packs, read from the same constants the product
// bills and limits on, so the page, the structured data and llms.txt cannot drift. Store plans (Merchant, Pro,
// Max per store) are never listed here: they are only renewed, by the workspaces that already hold one.

import { AI_USD, MCP_USD, STARTER_CREDIT_USD, TOPUP_MARGIN, TOPUP_USD } from "@/lib/billing/prices";
import { FREE_MCP_ACTIONS_PER_MONTH } from "@/lib/mcp/limits";
import { AI_PLAN_LIMITS, AI_PLANS, aiPlanOpusUsd, type AiPlan } from "@/lib/shop/plans";

export interface PlanRow {
  plan: AiPlan;
  /** US dollars a month (0 = free); checkouts charge it in dinar at the day's rate. */
  price: number;
  /** AI credit a month in US dollars (0 on Free). */
  aiUsd: number;
  /** One-time starter credit in US dollars (Free only, 0 on paid plans). */
  starterUsd: number;
  /** The part of the monthly credit that may go to Claude Opus; 0 while Opus is switched off. */
  opusUsd: number;
  /** Accounts per platform. */
  accounts: number;
  mcpUnlimited: boolean;
}

export interface McpRow {
  plan: "FREE" | "UNLIMITED";
  price: number;
  /** Write actions a calendar month; null = no monthly cap. */
  writesPerMonth: number | null;
}

export interface TopupRow {
  code: string;
  usd: number;
}

export interface PricingFacts {
  plans: PlanRow[];
  mcp: McpRow[];
  topups: TopupRow[];
  /** The share added to the AI cost when it is paid from the top-up balance, in percent. */
  marginPct: number;
}

/** Free, Basic, Pro and Max. */
export function planRows(): PlanRow[] {
  return AI_PLANS.map((plan) => {
    const l = AI_PLAN_LIMITS[plan];
    return {
      plan,
      price: AI_USD[plan] ?? 0,
      aiUsd: l.aiUsd,
      starterUsd: plan === "FREE" ? STARTER_CREDIT_USD : 0,
      opusUsd: aiPlanOpusUsd(plan),
      accounts: l.accounts,
      mcpUnlimited: l.mcpUnlimited,
    };
  });
}

export function mcpRows(): McpRow[] {
  return [
    { plan: "FREE", price: 0, writesPerMonth: FREE_MCP_ACTIONS_PER_MONTH },
    { plan: "UNLIMITED", price: MCP_USD.UNLIMITED, writesPerMonth: null },
  ];
}

export function topupRows(): TopupRow[] {
  return Object.entries(TOPUP_USD).map(([code, usd]) => ({ code, usd }));
}

export function pricingFacts(): PricingFacts {
  return { plans: planRows(), mcp: mcpRows(), topups: topupRows(), marginPct: Math.round(TOPUP_MARGIN * 100) };
}

/** A price or count as the page's language writes it: Sorani and Arabic pages read Arabic-Indic digits and the decimal "٫". */
export function numberIn(lang: "en" | "ku" | "ar", n: number): string {
  const s = Number.isInteger(n) ? n.toLocaleString("en-US") : String(n);
  if (lang === "en") return s;
  return s.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]).replace(/,/g, "٬").replace(/\./g, "٫");
}

/**
 * Fills the {tokens} of the reviewed copy (landing.json) with the numbers above, in the page's language, so
 * no price is typed into a sentence. A token is a number only: the currency word stays in the sentence.
 * {usd:BASIC|PRO|MAX|MCP} price, {ai:BASIC|PRO|MAX} monthly AI credit, {starter}, {mcpFree}, {cap:FREE|BASIC|PRO|MAX}, {margin}, {topup:MIN|MAX}.
 */
export function fillFacts(text: string, lang: "en" | "ku" | "ar", f: PricingFacts = pricingFacts()): string {
  const plan = (p: string) => f.plans.find((r) => r.plan === p);
  const values: Record<string, number | undefined> = {
    starter: plan("FREE")?.starterUsd,
    mcpFree: f.mcp.find((r) => r.plan === "FREE")?.writesPerMonth ?? undefined,
    margin: f.marginPct,
    "usd:MCP": f.mcp.find((r) => r.plan === "UNLIMITED")?.price,
    "topup:MIN": Math.min(...f.topups.map((t) => t.usd)),
    "topup:MAX": Math.max(...f.topups.map((t) => t.usd)),
  };
  for (const r of f.plans) {
    values[`usd:${r.plan}`] = r.price;
    values[`ai:${r.plan}`] = r.aiUsd;
    values[`cap:${r.plan}`] = r.accounts;
  }
  return text.replace(/\{([A-Za-z]+(?::[A-Z]+)?)\}/g, (whole, key: string) => {
    const v = values[key];
    return v === undefined ? whole : numberIn(lang, v);
  });
}
