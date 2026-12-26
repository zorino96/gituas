// What one store can cost at the limits of its plan, against what it pays. The limits in
// src/lib/shop/plans.ts are set so that a store using every one of them to the end of the month
// still leaves a margin; this file is that arithmetic, and tests/billing/economics.test.ts fails
// when a limit or a price is changed in a way that breaks it.
//
// One month of limits per payment is what is worked out. For a Gituas AI plan one payment buys exactly one
// allowance (src/lib/ai/period.ts). Only on the older store plans, which nobody new can buy, do limits reset
// with the calendar month while a paid period runs 30 days, so their customer can use two months' allowances
// inside one paid period at most; `worstCaseStraddleUsd` is that case, and it must stay below the whole price
// (a margin of zero or more). An AI plan bought next to a store plan is counted by calendar month like it.
//
// The numbers here are ASSUMPTIONS (the AI prices are the public list prices of the nearest model
// tiers: see src/lib/ai/models.ts), written down in one place so they can be corrected in one place.
// The working, with the reasoning, is in gituas-private/2026-10-13-ai-economics.md.

import { AI_USD, SHOP_USD, STARTER_CREDIT_USD, TOPUP_MARGIN, usdToIqd } from "./prices";
import { WELCOME_USD } from "./welcome";
import { TRIAL } from "./trial-limits";
import { AI_PLAN_LIMITS, SHOP_LIMITS, type AiPlan, type StorePlan } from "@/lib/shop/plans";

export const ASSUMPTIONS = {
  /**
   * IQD for one US dollar at the Erbil market, rounded up (about 1,683 on 23 December 2026; the official rate, 1,520, is lower: this
   * is the safer side). What a dollar of cost is counted at, here and in the partners’ share of the profit.
   */
  iqdPerUsd: 1690,
  /**
   * The payment provider and the bank: a share of the price (paymentFee) and a fixed part of every payment (paymentFeeIqd), see
   * paymentFeeIqdOf. Read in the merchant's account on 2026-12-26: 6,250 IQD paid by an Iraqi card left 5,494 (Wayl's commission 756 =
   * 2.5 % + 600 IQD), and the payout to Qi Card took 1 % more (55), so 5,439 arrived. A card from outside Iraq costs one point more.
   */
  paymentFee: 0.035,
  paymentFeeIqd: 600,
  /** Pawan's Sorani voice, USD per 1000 characters. */
  ttsUsdPer1kChars: 0.15,
  /** Spoken characters in the longest ad: 80 words are the aim, but only words and characters per scene are capped, so 720 is the safe figure. */
  charsPerVideo: 720,
  /**
   * Spoken characters in the longest story video: 165 words in English (150 Arabic, 135 Sorani, src/lib/advideo/spec.ts STORY_LIMITS)
   * at the same 9 characters a word as the ad, so about twice an ad's voice.
   */
  charsPerStory: 1485,
  /**
   * Reading one buyer voice note (speech-to-text). Measured 2026-12-24 on our own recordings, google/gemini-3.8-flash through
   * OpenRouter: 8 s $0.0015, 30 s $0.0019, 60 s $0.0022 to $0.0089 (the model's thinking varies), 4 minutes $0.012. Less thinking
   * was cheaper but heard worse (word errors 10-47 % instead of 4-16 %). A dearer note is settled afterwards on an AI plan
   * (src/lib/ai/note-cost.ts).
   */
  asrUsdPerNote: 0.004,
  /** Reading one piece (about ten seconds) of a video being edited: a fixed price, charged and given back alike. */
  asrUsdPerPiece: 0.002,
  /**
   * One AI picture, worst case: OpenAI gpt-image-2, medium quality, portrait (about 1,600 output tokens
   * at $30 per million = $0.05) with four reference pictures read in (about 1,000 tokens each at $8 per
   * million = $0.03) and the prompt, then rounded up to leave room (about $0.12). A typical square picture with one
   * reference is about $0.05.
   * OpenAI's price pages give token prices only, so this is an estimate: check `usage` on a real call.
   */
  imageUsd: 0.12,
  /** Keeping one rendered ad on Blob storage. */
  storageUsdPerVideo: 0.001,
  /** Hosting, database and support share of one paying store, per month. */
  infraUsdPaid: 0.25,
  infraUsdOpus: 0.5,
  /**
   * At the limits, AI + voice + infrastructure may use at most this share of the net price. The unit costs above are
   * deliberately pessimistic, so a plan at 50 % still keeps half of what it brings in; it only loses money if every
   * provider's real price is about twice the pessimistic figure.
   */
  maxCostShare: 0.5,
  /** A free store is the cost of finding customers: it may cost at most this much a month. */
  maxFreeUsd: 0.2,
  /**
   * The Free trial of a NEW workspace (the first 15 orders or 300 AI replies, ./trial-limits.ts) is paid once, not every month.
   * Its AI is fenced at TRIAL.aiCeilingUsd at the list prices (src/lib/ai/models.ts; the fence is about six times what its 300
   * replies cost: $0.13 measured against $0.80), and it may cost at most this much in all.
   */
  maxTrialUsd: 1,
  /**
   * Gituas AI plans sell the AI itself, so more of the price goes to it than on a shop plan. At full use of the
   * monthly credit, AI + infrastructure may use at most this share of the net price (the AI prices are the
   * pessimistic list prices, and a customer rarely spends the whole credit).
   */
  maxAiPlanCostShare: 0.7,
} as const;

/**
 * What one render costs us, in USD, at the pessimistic figures above. On a workspace with a paid Gituas AI plan this is
 * what is taken out of its AI credit (src/lib/ai/render-spend.ts); on every other workspace it is only an estimate.
 */
export const RENDER_USD = {
  /** One AI video: the voice for the longest ad, and keeping it on storage. */
  video: (ASSUMPTIONS.ttsUsdPer1kChars * ASSUMPTIONS.charsPerVideo) / 1000 + ASSUMPTIONS.storageUsdPerVideo,
  /** One AI story video: about twice an ad's voice (charsPerStory), and keeping it on storage. */
  story: (ASSUMPTIONS.ttsUsdPer1kChars * ASSUMPTIONS.charsPerStory) / 1000 + ASSUMPTIONS.storageUsdPerVideo,
  /** One AI picture. */
  image: ASSUMPTIONS.imageUsd,
  /** One buyer voice note read. */
  note: ASSUMPTIONS.asrUsdPerNote,
} as const;

/**
 * What one AI voice note sent to a customer costs us (the shop's own words read by the AI voice, send_voice_note): the voice per
 * character at the pessimistic figure. It is paid out of the workspace's AI allowance, then its top-up balance (render-spend.ts
 * chargeAllowance), so on every plan it sits inside `ai` of the worst case below and adds nothing on top of it.
 */
export function speechUsd(chars: number): number {
  return (ASSUMPTIONS.ttsUsdPer1kChars * Math.max(0, Math.ceil(chars))) / 1000;
}

export interface CostBreakdown {
  ai: number;
  videos: number;
  images: number;
  notes: number;
  infra: number;
  total: number;
}

/** USD a month for one store of this plan using every limit to the end. */
export function worstCaseCostUsd(plan: StorePlan): CostBreakdown {
  const a = ASSUMPTIONS;
  const l = SHOP_LIMITS[plan];
  const paid = (SHOP_USD[plan] ?? 0) > 0;
  const ai = l.aiUsd;
  const videos = l.videosPerMonth * ((a.ttsUsdPer1kChars * a.charsPerVideo) / 1000 + a.storageUsdPerVideo);
  const notes = l.voiceNotesPerDay * 30 * a.asrUsdPerNote;
  const images = l.imagesPerMonth * a.imageUsd;
  const infra = !paid ? 0 : plan === "MAX" ? a.infraUsdOpus : a.infraUsdPaid;
  return { ai, videos, images, notes, infra, total: ai + videos + images + notes + infra };
}

/**
 * The same month when every video is a story (about twice an ad's voice). A store plan's video count pays for an ad's voice; a story's
 * extra voice comes out of the store's AI allowance (chargeVideoRender), which `worstCaseCostUsd` already counts as spent in full.
 * So a month of stories costs no more than the worst case the plan was priced at (tests/billing/economics.test.ts).
 */
export function worstCaseStoryCostUsd(plan: StorePlan): CostBreakdown {
  return worstCaseCostUsd(plan);
}

/** The worst case when a paid period straddles two calendar months: two months of every limit. */
export function worstCaseStraddleUsd(plan: StorePlan): number {
  const c = worstCaseCostUsd(plan);
  return 2 * (c.ai + c.videos + c.images + c.notes) + c.infra;
}

/** The whole fee of one payment in dinar: the share and the fixed part, never more than the payment itself. */
export function paymentFeeIqdOf(amountIqd: number): number {
  if (!(amountIqd > 0)) return 0;
  return Math.min(amountIqd, Math.round(amountIqd * ASSUMPTIONS.paymentFee) + ASSUMPTIONS.paymentFeeIqd);
}

/** What one payment of a dollar price leaves after that fee, in USD (the fee's dinar counted at iqdPerUsd). */
export function netUsdAfterFee(usd: number): number {
  return usd > 0 ? usd - paymentFeeIqdOf(usd * ASSUMPTIONS.iqdPerUsd) / ASSUMPTIONS.iqdPerUsd : 0;
}

/** What the plan brings in a month after the payment fee, in USD, at its dollar price (at the market rate: aiPlanNetAtMarketUsd). */
export function netRevenueUsd(plan: StorePlan): number {
  return netUsdAfterFee(SHOP_USD[plan] ?? 0);
}

/** The share of the net price the worst case uses; Infinity for a plan that pays nothing. */
export function costShare(plan: StorePlan): number {
  const net = netRevenueUsd(plan);
  return net > 0 ? worstCaseCostUsd(plan).total / net : Infinity;
}

/**
 * USD a month for one Gituas AI plan at full use: the monthly credit plus infrastructure as for a paid shop.
 * The renders (a video's voice and storage, a picture, a voice note read) are paid OUT OF the credit on these plans
 * (src/lib/ai/render-spend.ts), so they add nothing on top: `videos`, `images` and `notes` are zero here. These plans have no
 * count of them: the numbers in AI_TIER_CAPS only stop a runaway loop, the credit is the limit, and what a top-up pays for them is
 * charged at cost plus the top-up margin.
 */
export function aiPlanWorstCase(plan: AiPlan): CostBreakdown {
  const a = ASSUMPTIONS;
  const paid = (AI_USD[plan] ?? 0) > 0;
  const ai = AI_PLAN_LIMITS[plan].aiUsd;
  const infra = !paid ? 0 : AI_PLAN_LIMITS[plan].aiOpusUsd > 0 ? a.infraUsdOpus : a.infraUsdPaid;
  return { ai, videos: 0, images: 0, notes: 0, infra, total: ai + infra };
}

export const aiPlanWorstCaseUsd = (plan: AiPlan): number => aiPlanWorstCase(plan).total;

/** What a Gituas AI plan brings in a month after the payment fee, in USD. */
export function aiPlanNetUsd(plan: AiPlan): number {
  return netUsdAfterFee(AI_USD[plan] ?? 0);
}

/**
 * The same with the dinar counted at what a dollar costs us on the market. The card is charged in dinar at the rate of the checkout
 * (usdToIqd), so while that is below the market a plan brings in less than its dollar price.
 */
export function aiPlanNetAtMarketUsd(plan: AiPlan): number {
  const usd = AI_USD[plan] ?? 0;
  if (!(usd > 0)) return 0;
  const iqd = usdToIqd(usd);
  return (iqd - paymentFeeIqdOf(iqd)) / ASSUMPTIONS.iqdPerUsd;
}

/** The share of the net price an AI plan's worst case uses; Infinity for the Free plan. */
export function aiPlanCostShare(plan: AiPlan): number {
  const net = aiPlanNetUsd(plan);
  return net > 0 ? aiPlanWorstCaseUsd(plan) / net : Infinity;
}

/**
 * What the Free trial of a new workspace can cost in AI, once: the fence on its replies (TRIAL.aiCeilingUsd). A workspace
 * that existed before the trial keeps the old one-time starter credit instead (STARTER_CREDIT_USD), never both.
 */
export const trialAiWorstCaseUsd = (): number => TRIAL.aiCeilingUsd;

/**
 * The one-time AI cost of a free workspace: the trial for a new one, the starter credit for an existing one (the larger is the worst
 * case), plus the welcome gift every workspace gets once (src/lib/billing/welcome.ts; what its tokens cost us, the margin aside).
 */
export const freeAiWorstCaseUsd = (): number => Math.max(trialAiWorstCaseUsd(), STARTER_CREDIT_USD) + WELCOME_USD + AI_PLAN_LIMITS.FREE.aiUsd;

/**
 * What a top-up pack costs us per USD of balance spent: the AI cost is charged at cost plus the margin, so the margin is what is left
 * after the payment fee's share. A dollar cannot hold the fixed part of the fee: a whole pack is topupPackLeftIqd.
 */
export function topupMarginPerUsd(): number {
  return (1 - ASSUMPTIONS.paymentFee) - 1 / (1 + TOPUP_MARGIN);
}

/**
 * What a whole top-up pack leaves us, in dinar, when all of its balance is used: what the card is charged, minus the whole fee of that
 * payment, minus what the balance costs us at the market rate.
 */
export function topupPackLeftIqd(packUsd: number): number {
  const iqd = usdToIqd(packUsd);
  return iqd - paymentFeeIqdOf(iqd) - (packUsd / (1 + TOPUP_MARGIN)) * ASSUMPTIONS.iqdPerUsd;
}
