import { opusAvailable } from "@/lib/ai/models";
import { planDef } from "@/lib/billing/catalog";
import type { Prisma } from "@/generated/prisma/client";

/** UNLIMITED is never sold or listed: a code the owner minted puts a test account on it (src/lib/shop/redeem.ts). */
export type StorePlan = "FREE" | "MERCHANT" | "PRO" | "MAX" | "UNLIMITED";

/** The plans on sale, in order (everything that lists or prices plans uses this, so UNLIMITED never shows). */
export type SoldPlan = Exclude<StorePlan, "UNLIMITED">;
export const STORE_PLANS: readonly SoldPlan[] = ["FREE", "MERCHANT", "PRO", "MAX"];

export interface ShopLimits {
  /** How many of the newest posts are automated; null means all. */
  posts: number | null;
  repliesPerDay: number;
  aiVaryPerMonth: number;
  /** Smart replies written by the assistant in the owner's words (comments and chats) per month. */
  smartPerMonth: number;
  /** Buyer voice messages read (transcribed) per day; each one costs speech-to-text credits. */
  voiceNotesPerDay: number;
  /**
   * What the AI may cost this plan per month, in USD at the assumed list prices (src/lib/ai/models.ts):
   * every model call, of every feature, is counted against it. When it is used up the AI features rest
   * until next month and the shop's fixed templates and rules go on answering.
   */
  aiUsd: number;
  /** The part of aiUsd that may be spent on Claude Opus (0 = this plan never uses Opus). The rest is Haiku. */
  aiOpusUsd: number;
  /** AI video ads per month. On a plan with Opus they are scripted by Opus, on the others by Haiku. */
  videosPerMonth: number;
  /** Pictures made by the AI (OpenAI's image model) per month: each costs real money, a few cents. */
  imagesPerMonth: number;
  /**
   * Set only by storeCaps, for a workspace on a paid AI plan: what the AI credit pays for has no count there, the credit is the limit.
   * The counts are then only a stop for a runaway loop: no screen or answer may show them.
   */
  byCredit?: true;
}

// Owner decision 2026-12-07: AI videos and AI pictures have no per-day count. The monthly numbers below (videosPerMonth,
// imagesPerMonth) are the plan, priced at their full use in src/lib/billing/economics.ts, so a heavy user simply runs out of the
// plan's month and renews; on a paid AI plan every render is also paid out of the AI credit (src/lib/ai/render-spend.ts).
// (A video that fails AFTER its voice was paid is fenced separately: src/lib/advideo/limits.ts PAID_FAILS_PER_DAY.)

/**
 * The limits are set from what each plan pays (src/lib/billing/prices.ts) so that a store using every
 * one of them to the end of the month still leaves a margin; the working is in
 * gituas-private/2026-10-13-ai-economics.md and the check in src/lib/billing/economics.ts. Opus is a
 * plan feature, not a per-video choice.
 */
// The AI dollars of each plan (aiUsd, aiOpusUsd) come from the plan catalog (src/lib/billing/catalog.ts); the counts are set here.
const shopAi = (code: StorePlan): { aiUsd: number; aiOpusUsd: number } => ({ aiUsd: planDef("SHOP", code).aiUsd, aiOpusUsd: planDef("SHOP", code).opusUsd });

export const SHOP_LIMITS: Record<StorePlan, ShopLimits> = {
  FREE: { posts: 3, repliesPerDay: 100, aiVaryPerMonth: 10, smartPerMonth: 10, voiceNotesPerDay: 0, ...shopAi("FREE"), videosPerMonth: 0, imagesPerMonth: 0 },
  MERCHANT: { posts: 25, repliesPerDay: 1000, aiVaryPerMonth: 150, smartPerMonth: 400, voiceNotesPerDay: 4, ...shopAi("MERCHANT"), videosPerMonth: 16, imagesPerMonth: 6 },
  PRO: { posts: null, repliesPerDay: 5000, aiVaryPerMonth: 300, smartPerMonth: 800, voiceNotesPerDay: 8, ...shopAi("PRO"), videosPerMonth: 24, imagesPerMonth: 12 },
  MAX: { posts: null, repliesPerDay: 5000, aiVaryPerMonth: 1000, smartPerMonth: 1500, voiceNotesPerDay: 12, ...shopAi("MAX"), videosPerMonth: 30, imagesPerMonth: 30 },
  // Test accounts: no limit anyone would meet while testing. The AI figures are a safety ceiling against a runaway loop, not a plan:
  // $100 a month in all, $60 of it on Opus, per workspace.
  UNLIMITED: { posts: null, repliesPerDay: 100_000, aiVaryPerMonth: 100_000, smartPerMonth: 100_000, voiceNotesPerDay: 2_000, ...shopAi("UNLIMITED"), videosPerMonth: 3_000, imagesPerMonth: 3_000 },
};

export function isStorePlan(v: unknown): v is StorePlan {
  return typeof v === "string" && Object.hasOwn(SHOP_LIMITS, v);
}

/** Whether a plan includes Claude Opus (replies, analysis and video scripts). */
export function planUsesOpus(plan: StorePlan): boolean {
  // Not while Opus is switched off (AI_OPUS_ENABLED=0): every video is then a Lite video.
  return opusAvailable() && SHOP_LIMITS[plan].aiOpusUsd > 0;
}

/** The store's own cap applies when it is lower than the plan's (the plan being the higher of the store plan and the workspace's AI plan). */
export function dailyCap(plan: StorePlan, storeCap: number | null, aiPlan: AiPlan | null = null): number {
  const planCap = storeCaps(plan, aiPlan).repliesPerDay;
  return storeCap != null && storeCap < planCap ? storeCap : planCap;
}

/** The Gituas AI plans. FREE is the unpaid state: no monthly allowance, only the one-time starter credit (prices.ts). */
export type AiPlan = "FREE" | "BASIC" | "PRO" | "MAX";
export const AI_PLANS: readonly AiPlan[] = ["FREE", "BASIC", "PRO", "MAX"];

export interface AiPlanLimits {
  /** AI credit a month in USD at the assumed list prices (src/lib/ai/models.ts). */
  aiUsd: number;
  /** The part of aiUsd that may go to Claude Opus (0 = Haiku only). Only counts while AI_OPUS_ENABLED allows Opus. */
  aiOpusUsd: number;
  /** Connected accounts per platform (owner decision: 2 / 5 / 15). */
  accounts: number;
  /** Whether the plan includes MCP Unlimited. */
  mcpUnlimited: boolean;
}

const aiLimits = (code: AiPlan): AiPlanLimits => {
  const d = planDef("AI", code);
  return { aiUsd: d.aiUsd, aiOpusUsd: d.opusUsd, accounts: d.accounts, mcpUnlimited: d.mcp };
};

/** Derived from the plan catalog (src/lib/billing/catalog.ts): change a plan there. */
export const AI_PLAN_LIMITS: Record<AiPlan, AiPlanLimits> = {
  FREE: aiLimits("FREE"),
  BASIC: aiLimits("BASIC"),
  PRO: aiLimits("PRO"),
  MAX: aiLimits("MAX"),
};

export function isAiPlan(v: unknown): v is AiPlan {
  return typeof v === "string" && Object.hasOwn(AI_PLAN_LIMITS, v);
}

/** A plan's Opus part right now: zero while Opus is switched off (AI_OPUS_ENABLED=0). */
export function aiPlanOpusUsd(plan: AiPlan): number {
  return opusAvailable() ? AI_PLAN_LIMITS[plan].aiOpusUsd : 0;
}

/**
 * What a paid Gituas AI plan unlocks besides its credit. `store` is the equivalent store tier: it says how many posts the plan covers.
 *
 * Everything the AI credit pays for has NO count on a paid AI plan (the pricing page says so): smart replies, rewordings, videos,
 * pictures and buyer voice notes go on until the credit is used up (src/lib/ai/meter.ts and render-spend.ts, which take the money
 * before a render is made). The numbers below are only a stop for a runaway loop, the same as a test account's, far above what any
 * plan's credit can buy (voice notes have a lower flood stop, AI_VOICE_NOTES_PER_SHOP_PER_DAY); no screen shows them (`byCredit`
 * in ShopLimits and TenantLimits). FREE brings nothing.
 */
export interface AiTierCaps {
  store: StorePlan;
  repliesPerDay: number;
  aiVaryPerMonth: number;
  smartPerMonth: number;
  voiceNotesPerDay: number;
  videosPerMonth: number;
  imagesPerMonth: number;
}

/**
 * Buyer voice notes read a day by one shop on a paid AI plan: a flood stop, not a plan number. Anyone can send a shop voice notes, and
 * invented senders get round the number from one buyer, so they must not be able to empty a plan's credit in a day. At $0.004 a note,
 * a whole day of it is under a third of the plan's optional share.
 */
export const AI_VOICE_NOTES_PER_SHOP_PER_DAY = { BASIC: 200, PRO: 500, MAX: 1_000 } as const;

const byCredit = (store: StorePlan, voiceNotesPerDay: number): AiTierCaps => {
  const { aiVaryPerMonth, smartPerMonth, videosPerMonth, imagesPerMonth } = SHOP_LIMITS.UNLIMITED;
  // Replies a day is a sending fence (a flood of messages must not get the account blocked by Meta), the same one for every paid AI plan.
  return { store, repliesPerDay: SHOP_LIMITS.MAX.repliesPerDay, aiVaryPerMonth, smartPerMonth, voiceNotesPerDay, videosPerMonth, imagesPerMonth };
};

export const AI_TIER_CAPS: Record<AiPlan, AiTierCaps> = {
  FREE: { store: "FREE", repliesPerDay: 0, aiVaryPerMonth: 0, smartPerMonth: 0, voiceNotesPerDay: 0, videosPerMonth: 0, imagesPerMonth: 0 },
  BASIC: byCredit("MERCHANT", AI_VOICE_NOTES_PER_SHOP_PER_DAY.BASIC),
  PRO: byCredit("PRO", AI_VOICE_NOTES_PER_SHOP_PER_DAY.PRO),
  MAX: byCredit("MAX", AI_VOICE_NOTES_PER_SHOP_PER_DAY.MAX),
};

/** What the chat's model is told with the numbers of a paid AI plan, so it never names a count of them as a limit. */
export const NO_COUNT_NOTE = "This paid AI plan has no fixed number of smart replies, rewordings, videos, pictures or voice notes (only: at most 20 a day from one buyer): the AI credit is the only limit. Never give a number of them as the plan's limit.";

/** `posts` null means all, which is the highest. */
const higherPosts = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : Math.max(a, b));

/**
 * The per-store feature caps of a store on `plan` in a workspace with `aiPlan` (null = Free or lapsed): the higher of the
 * store plan and the AI tier for each cap, and `byCredit` when a paid AI plan's credit is the limit instead of a count. A test
 * account (UNLIMITED) keeps its limits as they are. Only the caps that belong to a store are merged here; videos and pictures are
 * the workspace's (tenantLimits) and the AI dollars are added there.
 */
export function storeCaps(plan: StorePlan, aiPlan: AiPlan | null): ShopLimits {
  const own = SHOP_LIMITS[plan];
  if (!aiPlan || aiPlan === "FREE" || plan === "UNLIMITED") return own;
  const tier = AI_TIER_CAPS[aiPlan];
  return {
    ...own,
    posts: higherPosts(own.posts, SHOP_LIMITS[tier.store].posts),
    repliesPerDay: Math.max(own.repliesPerDay, tier.repliesPerDay),
    aiVaryPerMonth: Math.max(own.aiVaryPerMonth, tier.aiVaryPerMonth),
    smartPerMonth: Math.max(own.smartPerMonth, tier.smartPerMonth),
    voiceNotesPerDay: Math.max(own.voiceNotesPerDay, tier.voiceNotesPerDay),
    byCredit: true,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan in force
//
// A workspace can pay in two ways: the older plan of one shop (Store.plan) and the Gituas AI plan of the whole workspace
// (Tenant.gituasPlan), which is what new customers buy; their shops stay FREE in Store.plan. Code that reads Store.plan by itself
// therefore takes a paying customer for a Free one. Nothing outside the billing code may do that: read the columns with PLAN_SELECT and
// ask planInForce(store) or workspacePlan(tenantId) (./tenant-plans.ts), or the pure functions below when the AI plan is already
// loaded. tests/lint/store-plan.test.ts fails on a direct read.

/** The columns of a store that the functions below need. */
export const PLAN_SELECT = { plan: true, planPaidUntil: true } as const;

export interface StoredPlan {
  plan: string;
  planPaidUntil: Date | null;
}

/** The name of a plan in force: a test code, a Gituas AI plan, an older shop plan, or FREE. */
export type PlanName = StorePlan | AiPlan;

export interface PlanInForce {
  /** THE plan, the one to name: the test code, else the paid AI plan, else the shop's own plan whose days have not run out, else FREE. */
  name: PlanName;
  /** Whether anything above Free is in force: what a feature gate asks. */
  paid: boolean;
  /** The shop's own (older) plan in force. Only for naming it next to the AI plan, or for dailyCap. */
  own: StorePlan;
  /** The workspace's paid AI plan in force, or null. */
  ai: AiPlan | null;
  /** The shop's own plan was paid and its days have run out, and the daily sweep has not set it back to FREE yet. */
  lapsed: boolean;
  /** The limits: the higher of the two plans for each one. */
  caps: ShopLimits;
}

/** The AI plan of a workspace row, or null: none, or its days have run out. */
export function aiPlanInForce(t: { gituasPlan: string | null; gituasPaidUntil: Date | null } | null | undefined, now = Date.now()): Exclude<AiPlan, "FREE"> | null {
  if (!t || !isAiPlan(t.gituasPlan) || t.gituasPlan === "FREE") return null;
  return t.gituasPaidUntil && t.gituasPaidUntil.getTime() >= now ? t.gituasPlan : null;
}

/** The plan in force of a shop whose workspace has `aiPlan` in force (null = none). */
export function planInForceFrom(store: StoredPlan, aiPlan: AiPlan | null, now = Date.now()): PlanInForce {
  const stored: StorePlan = isStorePlan(store.plan) ? store.plan : "FREE";
  // The daily sweep sets a plan whose days ran out to FREE; until it runs, the plan already follows the date. A test code has no days.
  const lapsed = stored !== "FREE" && stored !== "UNLIMITED" && !!store.planPaidUntil && store.planPaidUntil.getTime() < now;
  const own = lapsed ? "FREE" : stored;
  const ai = aiPlan === "FREE" ? null : aiPlan;
  const name = own === "UNLIMITED" ? own : ai ?? own;
  return { name, paid: name !== "FREE", own, ai, lapsed, caps: storeCaps(own, ai) };
}

export interface WorkspacePlan {
  name: PlanName;
  paid: boolean;
  ai: AiPlan | null;
  /** The own plan in force of each shop. */
  shops: StorePlan[];
}

/** The plan in force of a whole workspace: a test code on any shop, else the AI plan, else the best of the shops' own plans. */
export function workspacePlanFrom(stores: readonly StoredPlan[], aiPlan: AiPlan | null, now = Date.now()): WorkspacePlan {
  const order: readonly StorePlan[] = [...STORE_PLANS, "UNLIMITED"];
  const shops = stores.map((s) => planInForceFrom(s, null, now).own);
  const best = shops.reduce<StorePlan>((a, b) => (order.indexOf(b) > order.indexOf(a) ? b : a), "FREE");
  const ai = aiPlan === "FREE" ? null : aiPlan;
  const name = best === "UNLIMITED" ? best : ai ?? best;
  return { name, paid: name !== "FREE", ai, shops };
}

/** Finds the shops with anything above Free in force: planInForce(store).paid as a database filter. */
export function paidStoreWhere(now = Date.now()): Prisma.StoreWhereInput {
  const at = new Date(now);
  return {
    OR: [
      { plan: { not: "FREE" }, OR: [{ planPaidUntil: null }, { planPaidUntil: { gte: at } }] },
      { tenant: { gituasPlan: { in: AI_PLANS.filter((p) => p !== "FREE") }, gituasPaidUntil: { gte: at } } },
    ],
  };
}

export interface TenantLimits {
  aiUsd: number;
  aiOpusUsd: number;
  /** Haiku videos a month and Opus videos a month. */
  videos: { LITE: number; PRO: number };
  /** AI pictures a month. */
  images: number;
  /** A paid AI plan: videos and pictures have no count, the AI credit is their limit (rendersLeft in src/lib/ai/render-spend.ts says how many are left). */
  byCredit?: true;
}

/**
 * What a workspace may use in all: the AI and the videos belong to the workspace, not to each
 * connected account, so another Facebook Page or Instagram account does not bring another free
 * allowance. Every paid store brings its plan's allowance; free stores bring one allowance in all,
 * and only when there is no paid store. A paid Gituas AI plan adds its monthly credit on top, and opens videos and pictures
 * without a count: its credit pays for each one.
 */
export function tenantLimits(plans: readonly StorePlan[], aiPlan: AiPlan | null = null): TenantLimits {
  const paid = plans.filter((p) => p !== "FREE");
  // A workspace with no shop has nothing to spend the free allowance on.
  const counted: StorePlan[] = paid.length ? paid : plans.length ? ["FREE"] : [];
  const out: TenantLimits = { aiUsd: 0, aiOpusUsd: 0, videos: { LITE: 0, PRO: 0 }, images: 0 };
  let testSeen = false;
  for (const p of counted) {
    // A test workspace counts once however many shops it has, so the AI ceiling is per workspace, not per shop.
    if (p === "UNLIMITED") {
      if (testSeen) continue;
      testSeen = true;
    }
    const l = SHOP_LIMITS[p];
    out.aiUsd += l.aiUsd;
    out.aiOpusUsd += l.aiOpusUsd;
    // Both kinds of video are open to a test account (while Opus is switched off there is only the one kind).
    if (p === "UNLIMITED" && planUsesOpus(p)) out.videos.LITE += l.videosPerMonth;
    out.videos[planUsesOpus(p) ? "PRO" : "LITE"] += l.videosPerMonth;
    out.images += l.imagesPerMonth;
  }
  if (aiPlan) {
    // The AI plan's credit is added on top of the store plans (null = Free: nothing monthly).
    out.aiUsd += AI_PLAN_LIMITS[aiPlan].aiUsd;
    out.aiOpusUsd += aiPlanOpusUsd(aiPlan);
    // Its videos and pictures are paid out of the credit and not counted. One kind of video is open, the better one: PRO when the AI
    // plan has Opus money or a store plan already opened it, else LITE. A test workspace keeps its own.
    if (!testSeen && aiPlan !== "FREE") {
      const tier = AI_TIER_CAPS[aiPlan];
      const kind = aiPlanOpusUsd(aiPlan) > 0 || out.videos.PRO > 0 ? "PRO" : "LITE";
      out.videos = { LITE: 0, PRO: 0, [kind]: Math.max(out.videos[kind], tier.videosPerMonth) };
      out.images = Math.max(out.images, tier.imagesPerMonth);
      out.byCredit = true;
    }
  }
  return out;
}
