import { opusAvailable } from "@/lib/ai/models";

export type BillingProduct = "SHOP" | "STUDIO";
/** Everything an invoice can be for: the three above plus the Gituas AI plan, the MCP plan and a credit top-up pack. */
export type InvoiceProduct = BillingProduct | "AI" | "MCP" | "CREDITS";

export const PERIOD_DAYS = 30;
const DAY = 86_400_000;

/**
 * US dollars per month: what every page shows. Shop plans are per store, and one store covers the whole
 * business (Facebook, Instagram, TikTok, YouTube). Wayl takes dinar only,
 * so a checkout charges `usdToIqd(price)` at the rate set on the server (USD_IQD_RATE).
 */
export const SHOP_USD: Record<string, number> = { MERCHANT: 10, PRO: 16, MAX: 39 };


/**
 * Gituas AI plans (per workspace, monthly, USD). What each one includes (AI credit, Opus part, account cap,
 * MCP) is in AI_PLAN_LIMITS (src/lib/shop/plans.ts). Separate from SHOP_USD: shop plans are only renewed by
 * the workspaces that already hold one.
 */
export const AI_USD: Record<string, number> = { BASIC: 9, PRO: 19, MAX: 39 };
/** MCP plan (monthly, USD). Free MCP is 30 posts, 100 comment replies and 100 messages a month, with reading free up to a fair-use limit; PRO and MAX include Unlimited. */
export const MCP_USD: Record<string, number> = { UNLIMITED: 4, UNLIMITED_YEAR: 110 };
/** MCP Unlimited for a year (owner 2026-12-16): twelve months for the price of eleven at the later monthly price, $110, for everyone; the launch price is monthly only. */
export const MCP_YEAR_PLAN = "UNLIMITED_YEAR";
export const MCP_YEAR_DAYS = 365;
/** The plan a paid MCP invoice puts on the workspace: a year is the same Unlimited plan, only longer. */
export const mcpPlanOf = (invoicePlan: string): string => (invoicePlan === MCP_YEAR_PLAN ? "UNLIMITED" : invoicePlan);
/** The days one paid MCP invoice adds. */
export const mcpDaysOf = (invoicePlan: string): number => (invoicePlan === MCP_YEAR_PLAN ? MCP_YEAR_DAYS : PERIOD_DAYS);
/** MCP_USD.UNLIMITED is the launch price: the FIRST month of the first MCP_LAUNCH_SEATS workspaces that pay (owner 2026-12-17). Every other month is MCP_LATER_USD, the list price (mcp-offer.ts decides at the checkout). */
export const MCP_LAUNCH_SEATS = 100;
export const MCP_LATER_USD = 10;
/** Top-up packs: the USD paid is the USD added to the balance. The balance never expires. */
export const TOPUP_USD: Record<string, number> = { CREDITS_5: 5, CREDITS_10: 10, CREDITS_25: 25 };
/** AI spent from the top-up balance is charged at cost plus this share. */
export const TOPUP_MARGIN = 0.3;
/** The Free plan's one-time starter credit, granted once per workspace. */
export const STARTER_CREDIT_USD = 0.25;

/** Dinar for one dollar when the server sets none (USD_IQD_RATE). */
export const DEFAULT_USD_IQD_RATE = 1530;
/** Wayl refuses a link below this many dinar. */
export const WAYL_MIN_IQD = 1000;

/** The dinar-per-dollar rate checkouts use: USD_IQD_RATE on the server, within sane bounds, else the default. */
export function usdIqdRate(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.USD_IQD_RATE);
  return Number.isFinite(n) && n >= 500 && n <= 5000 ? n : DEFAULT_USD_IQD_RATE;
}

/** Dinar are charged in steps of this many (the smallest note in use). */
export const IQD_STEP = 250;

/** A dollar price in dinar, rounded UP to the next 250 so a charge is never below the dollar price, never below Wayl's minimum. */
export function usdToIqd(usd: number, rate = usdIqdRate()): number {
  // The tiny subtraction keeps float noise (e.g. 3000.0000000000005) from costing a whole extra step.
  return Math.max(WAYL_MIN_IQD, Math.ceil((usd * rate - 1e-9) / IQD_STEP) * IQD_STEP);
}

/** A dollar amount as customers see it: "$4" or "$4.50" (two decimals only when there are cents). */
export function formatUsd(n: number): string {
  const cents = Math.round(n * 100);
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

/** The same with two decimals always, for a payment line: "$4.00". */
export function formatUsdFixed(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** Studio top-ups: the IQD a shop adds to its prepaid Studio balance (one payment, no period). The balance itself is kept in dinar. */
export const STUDIO_PACKS: Record<string, number> = { STUDIO_5K: 5000, STUDIO_10K: 10000, STUDIO_25K: 25000, STUDIO_50K: 50000 };

export const PLAN_LABEL: Record<string, string> = {
  FREE: "بەخۆڕایی",
  MERCHANT: "بازرگان",
  PRO: "پرۆ",
  MAX: "ماکس",
  UNLIMITED: "تاقیکردنەوە (بێ سنوور)",

  STUDIO_5K: "باڵانسی ستۆدیۆ ٥٬٠٠٠",
  STUDIO_10K: "باڵانسی ستۆدیۆ ١٠٬٠٠٠",
  STUDIO_25K: "باڵانسی ستۆدیۆ ٢٥٬٠٠٠",
  STUDIO_50K: "باڵانسی ستۆدیۆ ٥٠٬٠٠٠",
  BASIC: "بنەڕەت",
  CREDITS_5: "باڵانسی ٥ دۆلار",
  CREDITS_10: "باڵانسی ١٠ دۆلار",
  CREDITS_25: "باڵانسی ٢٥ دۆلار",
  MCP_UNLIMITED: "MCP بێ سنوور",
  MCP_UNLIMITED_YEAR: "MCP بێ سنوور (ساڵانە)",
};

/** The same names in Arabic, for the Arabic UI (they read after "باقة": "شراء باقة تاجر"). */
export const PLAN_LABEL_AR: Record<string, string> = {
  FREE: "مجانية",
  MERCHANT: "تاجر",
  PRO: "احترافية",
  MAX: "ماكس",
  UNLIMITED: "اختبار (بلا حدود)",

  STUDIO_5K: "رصيد الاستوديو 5,000",
  STUDIO_10K: "رصيد الاستوديو 10,000",
  STUDIO_25K: "رصيد الاستوديو 25,000",
  STUDIO_50K: "رصيد الاستوديو 50,000",
  BASIC: "أساسية",
  CREDITS_5: "رصيد 5 دولارات",
  CREDITS_10: "رصيد 10 دولارات",
  CREDITS_25: "رصيد 25 دولاراً",
  MCP_UNLIMITED: "MCP بلا حدود",
  MCP_UNLIMITED_YEAR: "MCP بلا حدود (سنوي)",
};

/** A plan's display name in `lang`; an unknown plan code is shown as it is. */
/** The same names in English. */
export const PLAN_LABEL_EN: Record<string, string> = {
  FREE: "Free",
  MERCHANT: "Merchant",
  PRO: "Pro",
  MAX: "Max",
  UNLIMITED: "Test (no limits)",

  STUDIO_5K: "Studio balance 5,000",
  STUDIO_10K: "Studio balance 10,000",
  STUDIO_25K: "Studio balance 25,000",
  STUDIO_50K: "Studio balance 50,000",
  BASIC: "Basic",
  CREDITS_5: "Credit $5",
  CREDITS_10: "Credit $10",
  CREDITS_25: "Credit $25",
  MCP_UNLIMITED: "MCP Unlimited",
  MCP_UNLIMITED_YEAR: "MCP Unlimited (yearly)",
};

export function planLabel(plan: string, lang: "ckb" | "ar" | "en" = "ckb"): string {
  return (lang === "ar" ? PLAN_LABEL_AR : lang === "en" ? PLAN_LABEL_EN : PLAN_LABEL)[plan] ?? plan;
}

/**
 * The Max plan is sold only once the database knows the plan (the schema script was run) and the
 * owner has switched it on: a payment that could not be applied would take money for nothing.
 */
export function maxPlanOpen(): boolean {
  // Not sold while Opus is switched off (AI_OPUS_ENABLED=0): the plan is its Opus part.
  return process.env.MAX_PLAN_ENABLED?.trim() === "1" && opusAvailable();
}

/** What a checkout may charge: the price of a plan that is for sale right now, or null. */
export function checkoutPrice(product: InvoiceProduct, plan: string, currentPlan?: string): number | null {
  // A store already on the Max plan may renew it whatever the switch says; nobody new may buy it before the switch (the database must know the plan first).
  if (product === "SHOP" && plan === "MAX" && !maxPlanOpen() && currentPlan !== "MAX") return null;
  return priceFor(product, plan);
}

/** The dollar price shown for a plan that is for sale, or null. Studio packs are dinar amounts and have none. */
/** The dollars an invoice was for. MCP Unlimited has two monthly prices under one plan name, told apart by the dinars charged. */
export function usdOfInvoice(product: InvoiceProduct, plan: string, amountIqd: number): number | null {
  if (product === "MCP" && plan === "UNLIMITED") return amountIqd / DEFAULT_USD_IQD_RATE > (MCP_USD.UNLIMITED + MCP_LATER_USD) / 2 ? MCP_LATER_USD : MCP_USD.UNLIMITED;
  return usdPriceFor(product, plan);
}

export function usdPriceFor(product: InvoiceProduct, plan: string): number | null {
  if (product === "STUDIO") return null;
  const table = product === "SHOP" ? SHOP_USD : product === "AI" ? AI_USD : product === "MCP" ? MCP_USD : product === "CREDITS" ? TOPUP_USD : null;
  if (!table) return null;
  return Object.hasOwn(table, plan) ? table[plan] : null;
}

/** What a plan that is for sale is charged, in dinar (the dollar price at the server's rate; a Studio pack is its own amount), or null. */
export function priceFor(product: InvoiceProduct, plan: string, rate = usdIqdRate()): number | null {
  if (product === "STUDIO") return Object.hasOwn(STUDIO_PACKS, plan) ? STUDIO_PACKS[plan] : null;
  const usd = usdPriceFor(product, plan);
  return usd == null ? null : usdToIqd(usd, rate);
}

/** A payment adds one period after whatever is still running, or from now. */
export function extendPaidUntil(current: Date | null, now: Date, days = PERIOD_DAYS): Date {
  const from = current && current.getTime() > now.getTime() ? current : now;
  return new Date(from.getTime() + days * DAY);
}

/**
 * The new paid-until after paying for `newPlan`. Same plan: stack another period. Different plan
 * while a period is still running: the remaining time is converted at the price ratio (cheap
 * months become a few expensive days, and a downgrade keeps its value), then one period is added.
 */
export function nextPaidUntil(product: InvoiceProduct, current: { plan: string; paidUntil: Date | null }, newPlan: string, now: Date, days = PERIOD_DAYS): Date {
  const remaining = current.paidUntil && current.paidUntil.getTime() > now.getTime() ? current.paidUntil.getTime() - now.getTime() : 0;
  if (!remaining || current.plan === newPlan) return extendPaidUntil(current.paidUntil, now, days);
  const oldPrice = usdPriceFor(product, current.plan) ?? 0;
  const newPrice = usdPriceFor(product, newPlan) ?? 0;
  const credit = newPrice > 0 ? Math.floor((remaining * oldPrice) / newPrice) : 0;
  return new Date(now.getTime() + credit + days * DAY);
}
