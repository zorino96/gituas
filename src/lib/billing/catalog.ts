// THE plan catalog: one definition per plan, and every older table that restated a plan (prices, AI credit, account caps,
// upload space, rank, labels, the daily Boost count) is derived from it, so a plan is changed in one place.
//
// A plain data module on purpose: it imports nothing, so billing, shop, oauth, upload and chat code can all read it without a cycle.
// It is a refactor of values that already existed; tests/billing/catalog.test.ts writes every number and label out and fails when one moves.
//
// Two plan families live here (see src/lib/shop/plans.ts):
//  - "AI": the Gituas AI plan of a workspace (Tenant.gituasPlan), what new customers buy.
//  - "SHOP": the older per-shop plan (Store.plan). LEGACY: it is not sold to new buyers, only renewed by the workspaces that hold one
//    (and UNLIMITED is a test code, never sold). It keeps its own, higher account caps; src/lib/oauth/account-limit.ts gives a workspace
//    the best of both families.
// "MCP" is the MCP Unlimited plan and "PACK" a credit top-up pack.

export type PlanKind = "AI" | "SHOP" | "MCP" | "PACK";

export interface PlanLabels {
  ckb: string;
  ar: string;
  en: string;
}

/** An AI or shop plan: what it costs and what it includes. */
export interface SubscriptionDef {
  code: string;
  kind: "AI" | "SHOP";
  /** US dollars a month; null when the plan is not sold (Free, and the test code). */
  priceUsd: number | null;
  /** AI credit a month in USD at the assumed list prices (src/lib/ai/models.ts). */
  aiUsd: number;
  /** The part of aiUsd that may go to Claude Opus (0 = Haiku only). */
  opusUsd: number;
  /** Connected accounts per platform. */
  accounts: number;
  /** Upload space in GB a month; null = no monthly limit (a test account). */
  uploadGb: number | null;
  /** Whether the plan includes MCP Unlimited. */
  mcp: boolean;
  /** Bigger plan, bigger number (a store plan and an AI plan of the same size share a rank). */
  rank: number;
  /** Boost analyses a day; null = no daily count (the AI allowance is the limit). */
  dailyAnalyses: number | null;
  labels: PlanLabels;
}

/** The MCP plan or a credit pack. */
export interface OtherDef {
  code: string;
  kind: "MCP" | "PACK";
  /** US dollars: a month (MCP, the launch price of the first month) or the whole pack. */
  priceUsd: number;
  /** MCP only: the list price of every later month. */
  laterUsd?: number;
  /** MCP only: the price of a year. */
  yearUsd?: number;
  labels: PlanLabels;
  /** MCP only: the name of the yearly invoice. */
  yearLabels?: PlanLabels;
}

export type PlanDef = SubscriptionDef | OtherDef;

const L = (ckb: string, ar: string, en: string): PlanLabels => ({ ckb, ar, en });

export const PLAN_DEFS: readonly PlanDef[] = [
  // ---- Gituas AI plans (per workspace) ----
  { code: "FREE", kind: "AI", priceUsd: null, aiUsd: 0, opusUsd: 0, accounts: 2, uploadGb: 10, mcp: false, rank: 0, dailyAnalyses: 1, labels: L("بەخۆڕایی", "مجانية", "Free") },
  { code: "BASIC", kind: "AI", priceUsd: 9, aiUsd: 4, opusUsd: 0, accounts: 2, uploadGb: 50, mcp: false, rank: 1, dailyAnalyses: null, labels: L("بنەڕەت", "أساسية", "Basic") },
  { code: "PRO", kind: "AI", priceUsd: 19, aiUsd: 10, opusUsd: 4, accounts: 5, uploadGb: 50, mcp: true, rank: 2, dailyAnalyses: null, labels: L("پرۆ", "احترافية", "Pro") },
  { code: "MAX", kind: "AI", priceUsd: 39, aiUsd: 25, opusUsd: 10, accounts: 15, uploadGb: 50, mcp: true, rank: 3, dailyAnalyses: null, labels: L("ماکس", "ماكس", "Max") },

  // ---- Legacy per-shop plans: renew-only, not sold to new buyers ----
  { code: "FREE", kind: "SHOP", priceUsd: null, aiUsd: 0.08, opusUsd: 0, accounts: 2, uploadGb: 10, mcp: false, rank: 0, dailyAnalyses: 1, labels: L("بەخۆڕایی", "مجانية", "Free") },
  { code: "MERCHANT", kind: "SHOP", priceUsd: 10, aiUsd: 1.25, opusUsd: 0, accounts: 5, uploadGb: 50, mcp: false, rank: 1, dailyAnalyses: null, labels: L("بازرگان", "تاجر", "Merchant") },
  { code: "PRO", kind: "SHOP", priceUsd: 16, aiUsd: 2, opusUsd: 0, accounts: 15, uploadGb: 50, mcp: false, rank: 2, dailyAnalyses: null, labels: L("پرۆ", "احترافية", "Pro") },
  { code: "MAX", kind: "SHOP", priceUsd: 39, aiUsd: 7.5, opusUsd: 5, accounts: 30, uploadGb: 50, mcp: false, rank: 3, dailyAnalyses: null, labels: L("ماکس", "ماكس", "Max") },
  // Test accounts (a code the owner minted): never sold. The AI figures are a safety ceiling against a runaway loop, not a plan.
  { code: "UNLIMITED", kind: "SHOP", priceUsd: null, aiUsd: 100, opusUsd: 60, accounts: 100, uploadGb: null, mcp: false, rank: 4, dailyAnalyses: null, labels: L("تاقیکردنەوە (بێ سنوور)", "اختبار (بلا حدود)", "Test (no limits)") },

  // ---- MCP Unlimited: $4 only for the first month of the first 100 paying workspaces, then $10 a month; $110 a year ----
  {
    code: "MCP_UNLIMITED",
    kind: "MCP",
    priceUsd: 4,
    laterUsd: 10,
    yearUsd: 110,
    labels: L("MCP بێ سنوور", "MCP بلا حدود", "MCP Unlimited"),
    yearLabels: L("MCP بێ سنوور (ساڵانە)", "MCP بلا حدود (سنوي)", "MCP Unlimited (yearly)"),
  },

  // ---- Credit top-up packs: the dollars paid are the dollars added to the balance ----
  { code: "CREDITS_5", kind: "PACK", priceUsd: 5, labels: L("باڵانسی ٥ دۆلار", "رصيد 5 دولارات", "Credit $5") },
  { code: "CREDITS_10", kind: "PACK", priceUsd: 10, labels: L("باڵانسی ١٠ دۆلار", "رصيد 10 دولارات", "Credit $10") },
  { code: "CREDITS_25", kind: "PACK", priceUsd: 25, labels: L("باڵانسی ٢٥ دۆلار", "رصيد 25 دولاراً", "Credit $25") },
];

/** Studio balance packs are bought in dinar (STUDIO_PACKS in prices.ts), so they have no dollar price here: only their names. */
export const STUDIO_PACK_LABELS: Readonly<Record<string, PlanLabels>> = {
  STUDIO_5K: L("باڵانسی ستۆدیۆ ٥٬٠٠٠", "رصيد الاستوديو 5,000", "Studio balance 5,000"),
  STUDIO_10K: L("باڵانسی ستۆدیۆ ١٠٬٠٠٠", "رصيد الاستوديو 10,000", "Studio balance 10,000"),
  STUDIO_25K: L("باڵانسی ستۆدیۆ ٢٥٬٠٠٠", "رصيد الاستوديو 25,000", "Studio balance 25,000"),
  STUDIO_50K: L("باڵانسی ستۆدیۆ ٥٠٬٠٠٠", "رصيد الاستوديو 50,000", "Studio balance 50,000"),
};

const isSubscription = (d: PlanDef): d is SubscriptionDef => d.kind === "AI" || d.kind === "SHOP";

/** The AI or shop plan with this code; throws for a code the catalog does not hold (a typo must not become a free plan). */
export function planDef(kind: "AI" | "SHOP", code: string): SubscriptionDef {
  const d = PLAN_DEFS.find((x): x is SubscriptionDef => isSubscription(x) && x.kind === kind && x.code === code);
  if (!d) throw new Error(`plan_catalog: no ${kind} plan ${code}`);
  return d;
}

/** Every AI or shop plan of one family, in catalog order. */
export function subscriptionDefs(kind: "AI" | "SHOP"): SubscriptionDef[] {
  return PLAN_DEFS.filter((x): x is SubscriptionDef => isSubscription(x) && x.kind === kind);
}

/** The AI plans that are for sale (a price), in catalog order: what the billing screens list. */
export function aiPlansOnSale(): SubscriptionDef[] {
  return subscriptionDefs("AI").filter((d) => d.priceUsd != null);
}

/** The shop plans that can be renewed (a price), in catalog order. */
export function shopPlansOnSale(): SubscriptionDef[] {
  return subscriptionDefs("SHOP").filter((d) => d.priceUsd != null);
}

/** Dollar prices of the plans of one family that have one: { BASIC: 9, ... }. */
export function usdTable(kind: "AI" | "SHOP"): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of subscriptionDefs(kind)) if (d.priceUsd != null) out[d.code] = d.priceUsd;
  return out;
}

/** Size order of every plan code of both families (FREE 0, BASIC and MERCHANT 1, PRO 2, MAX 3, test code 4). One code, one rank. */
export const PLAN_RANK: Record<string, number> = Object.fromEntries(PLAN_DEFS.filter(isSubscription).map((d) => [d.code, d.rank]));

/** A plan code's display name in each language, for the label tables in prices.ts (plans, MCP, packs and Studio packs). */
export function labelTable(lang: keyof PlanLabels): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of PLAN_DEFS) {
    out[d.code] = d.labels[lang];
    if (d.kind === "MCP" && d.yearLabels) out[`${d.code}_YEAR`] = d.yearLabels[lang];
  }
  for (const [code, l] of Object.entries(STUDIO_PACK_LABELS)) out[code] = l[lang];
  return out;
}

/** The MCP Unlimited prices in dollars: the launch price of the first month, the list price of every later month, and a year. */
export function mcpUsd(): { launch: number; later: number; year: number } {
  const d = PLAN_DEFS.find((x): x is OtherDef => x.kind === "MCP");
  if (!d || d.laterUsd == null || d.yearUsd == null) throw new Error("plan_catalog: no MCP plan");
  return { launch: d.priceUsd, later: d.laterUsd, year: d.yearUsd };
}

/** The top-up packs: { CREDITS_5: 5, ... }. */
export function packUsdTable(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of PLAN_DEFS) if (d.kind === "PACK") out[d.code] = d.priceUsd;
  return out;
}
