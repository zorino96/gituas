// The AI video automation and the minute-by-minute housekeeping of video jobs. Called from the
// per-minute clock (src/app/api/cron/scheduled): never throws, one failing store never stops the rest.

import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { adVideoEnabled } from "./enabled";
import { brokenSides } from "@/lib/shop/broken";
import { startOfShopDay } from "@/lib/shop/pipeline";
import { paidStoreWhere } from "@/lib/shop/plans";
import { giveBackAutoDay } from "./auto-day";
import { AD_CLAIM_MS, AD_MAX_TRIES, createAdVideo, prepareQueued, type Target } from "./prepare";
import { chooseTier } from "@/lib/ai/meter";
import { rendersLeft } from "@/lib/ai/render-spend";
import { noteFault } from "@/lib/ops/fault-words";
import { loadProfiles } from "@/lib/shop/profile";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { DEFAULT_ZONE, startOfDay, wallClock, zoneOf } from "@/lib/time-zone";
import { providersFor } from "@/lib/voice/tts";
import { kindForGoal, langAndKindOf, storyConceptOf, storyFictionAsked, videoLangOf, voiceFor, type VideoKind, type VideoLang } from "./lang";
import { parseVideoAutoPlan, type VideoAutoPlan } from "./plan";
import { connectedVideoTargets } from "./targets";
import { isVideoTier, PAID_FAILS_PER_DAY, paidFailuresToday, refundVideo, videosUsed, type VideoTier } from "./limits";
import { publishAdVideo } from "./publish";
import { voiceWasPaid } from "./voice";

const HOUR = 3_600_000;
/** A post that has sat in POSTING this long was cut off: it is not retried by itself, in case it already went out. */
const POSTING_STUCK_MS = 20 * 60 * 1000;
/** A QUEUED video whose attempts ran out without an answer (the function was killed) is failed after this. */
const QUEUED_STUCK_MS = 5 * 60 * 1000;
/** An automatic story that failed this recently, before any voice was paid, gives its store's day back (see auto-day.ts). */
const FAILED_AUTO_LOOKBACK_MS = 30 * 60 * 1000;
/** The reviewer's time for a plan's idea (the clock tick has the rest of its minute to spend). */
const PLAN_REVIEW_MS = 12_000;

/**
 * The words a plan's video is made from. Its own idea, verbatim: when the plan asks Gituas to read the page first (review) the idea
 * is reviewed (a story's review reads what is known about the page; an ad's reads the shop), and any failure of the review, a slow
 * answer or "nothing to read" falls back on the owner's own words, so a broken reviewer never costs the day's video.
 */
async function topicOfPlan(s: { id: string; tenantId: string }, plan: VideoAutoPlan, lang: VideoLang): Promise<string | null> {
  const brief = plan.brief.trim();
  if (!brief) return null;
  if (!plan.review) return brief;
  try {
    // (loaded only here: the reviewer is not needed by a store without a plan, nor by a plan whose words go through as written)
    const { reviewIdea } = await import("@/lib/ai/review-idea");
    const rev = await reviewIdea({
      tenantId: s.tenantId,
      storeId: s.id,
      productId: null,
      idea: brief,
      kind: plan.kind === "story" ? "story" : "video",
      lang,
      budgetMs: PLAN_REVIEW_MS,
    });
    return !rev.kept && typeof rev.text === "string" && rev.text.trim() ? rev.text : brief;
  } catch (e) {
    console.warn("[advideo] the plan's idea could not be reviewed; the owner's words are used:", e instanceof Error ? e.name : "unknown error");
    return brief;
  }
}

/**
 * Where a plan's video goes: the platforms the plan names that are really connected now (Facebook for a store with a Page, Instagram for
 * one with an account, YouTube for a workspace with a channel). A read that fails leaves Facebook and Instagram by the store's own
 * accounts and no YouTube: a platform that cannot be confirmed is never posted to.
 */
async function targetsOfPlan(s: { tenantId: string; fbPageId: string | null; igUserId: string | null }, plan: VideoAutoPlan): Promise<Target[]> {
  if (!plan.targets.length) return [];
  try {
    const connected = await connectedVideoTargets(s.tenantId, { fbPageId: s.fbPageId, igUserId: s.igUserId }, plan.targets);
    return plan.targets.filter((t) => connected.includes(t));
  } catch (e) {
    console.warn("[advideo] the connected platforms could not be read:", e instanceof Error ? e.name : "unknown error");
    return plan.targets.filter((t) => (t === "FB" ? !!s.fbPageId : t === "IG" ? !!s.igUserId : false));
  }
}

/**
 * A Meta side whose access is refused (../shop/broken.ts) stops only itself. The day's video waits only when nothing it would go to
 * can take it: the connected platforms the plan names, or else the store's own Page and Instagram account.
 */
export async function videoStopped(s: { tenantId: string; fbPageId: string | null; igUserId: string | null; pausedReason: string | null }, plan: VideoAutoPlan | null): Promise<boolean> {
  const refused = brokenSides(s.pausedReason);
  if (!refused.length) return !!s.pausedReason;
  const goes: Target[] = plan?.targets.length ? await targetsOfPlan(s, plan) : [s.fbPageId ? "FB" : null, s.igUserId ? "IG" : null].filter((t): t is Target => !!t);
  return goes.every((t) => (t === "FB" && refused.includes("META_FACEBOOK")) || (t === "IG" && refused.includes("META_INSTAGRAM")));
}

/** Hour of the day in Baghdad (UTC+3, no daylight saving). */
export function baghdadHour(now: number): number {
  return new Date(now + 3 * HOUR).getUTCHours();
}

/** Whether a store's daily video is due: its hour has come on the workspace's clock and none was made since the day began there. (The month's allowance and the paid-failure fence stay on Baghdad days.) */
export function isVideoDue(store: { videoAutoHour: number; videoAutoLastAt: Date | null }, now: number, zone: string = DEFAULT_ZONE): boolean {
  if (zone !== DEFAULT_ZONE) {
    if (Number(wallClock(now, zone).slice(11, 13)) < store.videoAutoHour) return false;
    return !store.videoAutoLastAt || store.videoAutoLastAt.getTime() < startOfDay(now, zone);
  }
  if (baghdadHour(now) < store.videoAutoHour) return false;
  return !store.videoAutoLastAt || store.videoAutoLastAt < startOfShopDay(new Date(now));
}

/**
 * Makes the day's video for every store whose automation is due. Returns counts by outcome.
 * The video follows the store's own choices: its video language (Store.videoLang, Sorani when unset) and its kind.
 * A page that earns from its content (goal monetize or grow) AND has written what it is about (an offer line or a goal
 * in words: a bare category such as "content" is not a concept) makes stories; every other store makes the ad it always
 * made, so a store is never skipped because of the kind and a seller is never switched. Without a plan a story is always a draft: a
 * story told by an AI is read before it goes out, even in PUBLISH mode.
 *
 * The daily story of a store WITHOUT a plan names NO case (topic null, in every language, Sorani included) and is not "literal": when
 * it is prepared the system chooses a real, well documented case (resolveStorySubject in subject.ts) by the page's concept and the
 * store's recent subjects, so it never repeats and it never fails for want of a subject; the owner is never asked to name one.
 *
 * A store WITH a plan (Store.videoAutoPlan, see plan.ts: "every day make me a video in this style and publish it") makes what the plan
 * says: its kind, shape and photographs; the owner's own words as the idea, the same every day (a generic idea gets a different real
 * case each day through the store's recent subjects), used exactly as written unless the plan asks Gituas to read the page first; and,
 * in mode PUBLISH, a post by itself to the platforms the plan names that are connected now, stories included. A story told from memory
 * or about a very recent case still waits as a draft (prepare.ts decides that when the script is written). Mode DRAFT keeps it for reading.
 */
export async function runVideoAutomation(now = Date.now()): Promise<Record<string, number>> {
  // A token mark stops one Meta side, not the store (videoStopped). Under AND: paidStoreWhere brings its own OR.
  const where = { videoAutoMode: { in: ["DRAFT", "PUBLISH"] }, AND: [{ OR: [{ pausedReason: null }, { pausedReason: { startsWith: "token" } }] }] } satisfies Prisma.StoreWhereInput;
  const select = { id: true, tenantId: true, videoAutoMode: true, videoAutoTier: true, videoAutoHour: true, videoAutoLastAt: true, videoLang: true, videoAutoPlan: true, fbPageId: true, igUserId: true, pausedReason: true, tenant: { select: { ownerId: true, region: true, timeZone: true } } } satisfies Prisma.StoreSelect;
  const orderBy = { videoAutoLastAt: { sort: "asc", nulls: "first" } } satisfies Prisma.StoreOrderByWithRelationInput;
  // Only a store with a paid plan in force (its own, or its workspace's AI plan): a Free one has no video allowance and must not sit at
  // the front of the queue forever. limitsOf decides below how many videos the plan brings.
  const stores = await db.store.findMany({ where: { ...where, ...paidStoreWhere(now) }, orderBy, select, take: 50 });
  // Only the stores whose video is due have their profile read (most minutes of the day none is): their goal decides the kind
  // of video, and a story follows what the page is about. (loadProfiles never throws: a failed read is no profile, so an ad.)
  const due = stores.filter((s) => isVideoDue(s, now, zoneOf(s.tenant)));
  const profiles = due.length ? await loadProfiles(due.map((s) => s.id)) : null;
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  for (const s of due) {
    try {
      const lang = videoLangOf(s.videoLang);
      const profile = profiles?.get(s.id) ?? null;
      // The owner's own plan, when he made one (a column that is missing or holds anything else reads as no plan).
      const plan = parseVideoAutoPlan(s.videoAutoPlan);
      // The refused side stays among the video's targets: its post fails there and the job keeps the reason (publish.ts), the others go out.
      if (await videoStopped(s, plan)) {
        bump("paused");
        continue;
      }
      // A story only for a page that earns from its content and has said what it is about; any other store, and a content
      // page with nothing written, gets the ad as before. The store is never skipped for its kind. A plan says its own kind.
      const kind: VideoKind = plan ? plan.kind : kindForGoal(profile?.goal) === "story" && storyConceptOf(profile) ? "story" : "ad";
      // Arabic and English are read by Gemini: without its key nothing is claimed or paid for.
      if (lang !== "ckb" && providersFor(lang).length === 0) {
        bump("no_voice");
        continue;
      }
      // The tier follows the workspace's plans: Opus videos if it has the Opus plan, else Haiku.
      const lim = await limitsOf(s.tenantId);
      const wanted: VideoTier = isVideoTier(s.videoAutoTier) ? s.videoAutoTier : "LITE";
      const tier: VideoTier = lim.videos[wanted] > 0 ? wanted : lim.videos.PRO + lim.videos.LITE > 0 ? (lim.videos.PRO > 0 ? "PRO" : "LITE") : "LITE";
      if ((await videosUsed(s.tenantId, tier)) >= lim.videos[tier]) {
        bump("no_allowance");
        continue;
      }
      // Checked before the day is claimed, so a day fenced by a failed paid video or a spent AI allowance is not retried every minute.
      if ((await paidFailuresToday(s.tenantId)) >= PAID_FAILS_PER_DAY) {
        bump("daily_full");
        continue;
      }
      if (!(await chooseTier({ scope: s.tenantId }, "haiku").catch(() => "haiku" as const))) {
        bump("no_ai_allowance");
        continue;
      }
      // On a paid AI plan there is no count to stop at: a video the credit does not cover is not started, or the day would be claimed,
      // refused and tried again every minute, with the plan's idea reviewed (and paid for) each time.
      if (lim.byCredit && (await rendersLeft(s.tenantId, kind === "story" ? "story" : "video")) === 0) {
        bump("no_credit");
        continue;
      }
      // Claim the day first, so two overlapping ticks never make two videos.
      const claimedAt = new Date(now);
      const claim = await db.store.updateMany({ where: { id: s.id, videoAutoLastAt: s.videoAutoLastAt }, data: { videoAutoLastAt: claimedAt } });
      if (claim.count !== 1) continue;

      // Without a plan: the store's own Facebook Page and Instagram account, and only an ad posts itself. With one: what the plan names
      // and is connected now, and the video posts itself in PUBLISH mode whatever its kind (the safety rule for a story told from memory
      // or about a recent case is in prepare.ts).
      const targets: Target[] = plan ? await targetsOfPlan(s, plan) : [s.fbPageId ? "FB" : null, s.igUserId ? "IG" : null].filter((t): t is Target => !!t);
      const autoPost = (plan ? true : kind === "ad") && s.videoAutoMode === "PUBLISH" && targets.length > 0;
      if (plan && s.videoAutoMode === "PUBLISH" && !autoPost) bump("draft_no_targets");
      const topic = plan ? await topicOfPlan(s, plan, lang) : null;
      const made = await createAdVideo({
        tenantId: s.tenantId,
        storeId: s.id,
        tier,
        topic,
        // No product chosen here: the daily plan aims the video (the product buyers ask about, an occasion, or the whole shop).
        productId: null,
        voice: voiceFor(lang, null, kind),
        targets,
        autoPost,
        source: "AUTO",
        createdById: s.tenant.ownerId ?? null,
        lang,
        kind,
        ...(plan && kind === "story"
          ? {
              // The owner's words go straight to the video maker unless the plan asks for the page to be read first (and with no words of
              // his own there is nothing to be literal about: the page's own concept steers the choice). Fiction is decided from HIS words,
              // before any review.
              literal: !plan.review && !!plan.brief,
              photos: plan.photos,
              format: plan.format === "wide" ? ("wide" as const) : ("vertical" as const),
              fiction: storyFictionAsked(plan.brief),
            }
          : {}),
        ...(plan?.youtube && targets.includes("YT") ? { youtube: plan.youtube } : {}),
      });
      if (!made.ok) {
        // Nothing was made: the day is not spent (busy and limit refusals try again at the next tick).
        await db.store.updateMany({ where: { id: s.id, videoAutoLastAt: claimedAt }, data: { videoAutoLastAt: s.videoAutoLastAt } });
        bump(`refused_${made.error}`);
      } else {
        bump("queued");
      }
    } catch (e) {
      console.error("[advideo] automation failed for a store:", e instanceof Error ? e.message : "unknown error");
      bump("failed");
    }
  }
  return counts;
}

/**
 * One tick: the day's videos are queued, then ONE heavy thing is done (a rendered video is posted, or
 * one waiting video gets its script and voice: both can take most of the minute), and abandoned jobs
 * are cleaned up.
 */
export async function tickAdVideos(opts: { deadline: number }): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  // The kill switch (AD_VIDEO_ENABLED): closed, nothing is made, prepared or posted.
  if (!adVideoEnabled()) return { disabled: 1 };
  try {
    const automation = await runVideoAutomation();
    for (const [k, v] of Object.entries(automation)) out[`auto_${k}`] = v;

    // Rendered videos that were asked to post themselves go first; a prepare would only wait behind them.
    const toPost = await db.adVideo.findFirst({ where: { status: "RENDERED", autoPost: true }, orderBy: { updatedAt: "asc" }, select: { id: true } });
    out.posted = 0;
    out.prepared = 0;
    if (toPost) {
      const r = await publishAdVideo(toPost.id);
      if (r.ok) out.posted++;
      else if (r.error === "targets" || r.error === "media") {
        // Nothing to post to (a Page was disconnected): stop trying; the owner sees it in the list.
        await db.adVideo.updateMany({ where: { id: toPost.id, status: "RENDERED" }, data: { autoPost: false, error: r.error === "targets" ? "no connected page" : "video file missing" } });
      }
    } else {
      out.prepared = await prepareQueued(opts.deadline, 1);
    }

    // A post cut off mid-way may already be out: never retried by itself.
    const cut = await db.adVideo.updateMany({
      where: { status: "POSTING", updatedAt: { lt: new Date(Date.now() - POSTING_STUCK_MS) } },
      data: { status: "RENDERED", autoPost: false, error: "Posting did not finish: check the page before posting again." },
    });
    if (cut?.count) noteFault("video", "posting cut off", undefined, cut.count);
    // Jobs that ran out of tries without ever answering (a function killed on its last attempt, or a render that was
    // handed out and never reported): failed, and the allowance goes back.
    const stuck = await db.adVideo.findMany({
      where: {
        OR: [
          { status: "RENDERING", tries: { gte: AD_MAX_TRIES }, claimedAt: { lt: new Date(Date.now() - AD_CLAIM_MS) } },
          { status: { in: ["QUEUED", "READY"] }, tries: { gte: AD_MAX_TRIES }, updatedAt: { lt: new Date(Date.now() - QUEUED_STUCK_MS) } },
        ],
      },
      select: { id: true, tenantId: true, storeId: true, tier: true, status: true, createdAt: true, source: true, spec: true },
      take: 10,
    });
    for (const d of stuck) {
      const c = await db.adVideo.updateMany({ where: { id: d.id, status: d.status, tries: { gte: AD_MAX_TRIES } }, data: { status: "FAILED", error: "the video could not be made", claimedAt: null } });
      if (c.count === 1) noteFault("video", "stuck", d.tenantId);
      if (c.count === 1 && isVideoTier(d.tier)) {
        const voicePaid = await voiceWasPaid(d.tenantId, d.id);
        await refundVideo(d.tenantId, d.tier, d.createdAt, { keepDay: voicePaid, story: langAndKindOf(d.spec).kind === "story" });
        // An automatic story that failed before any voice was paid does not use up the store's day (bounded, see auto-day.ts).
        await giveBackAutoDay(d, { voicePaid });
      }
    }

    // An automatic story whose prepare failed for good (its last try) before any voice was paid does not use up the store's day.
    // (Giving the day back twice for the same job is harmless: the claim it belongs to is gone after the first time.)
    const failedStories = await db.adVideo.findMany({
      where: { source: "AUTO", status: "FAILED", updatedAt: { gte: new Date(Date.now() - FAILED_AUTO_LOOKBACK_MS) }, spec: { path: ["kind"], equals: "story" } },
      select: { id: true, tenantId: true, storeId: true, createdAt: true, source: true, spec: true },
      take: 10,
    });
    for (const d of failedStories) {
      if (!(await voiceWasPaid(d.tenantId, d.id)) && (await giveBackAutoDay(d, { voicePaid: false }))) out.day_given_back = (out.day_given_back ?? 0) + 1;
    }
  } catch (e) {
    console.error("[advideo] tick failed:", e instanceof Error ? e.message : "unknown error");
    out.failed = (out.failed ?? 0) + 1;
  }
  return out;
}
