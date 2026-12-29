// What the assistant may know about the asking account: settings and counts only, read from the database for this
// workspace. No buyer's name, message or phone number goes in, and nothing secret.

import { adVideoEnabled } from "@/lib/advideo/enabled";
import { ownerTypeOf } from "@/lib/shop/owner-type";
import { healStoreNames } from "@/lib/shop/store-names";
import { workspaceVideos } from "@/lib/advideo/limits";
import { imageEnabled } from "@/lib/ai/image";
import { imagesLeft } from "@/lib/ai/image-left";
import { allowanceOf, OPTIONAL_SHARE } from "@/lib/ai/meter";
import { aiNotInPlan, allowanceComesBack, mediaNotInPlan, mediaNotInPlanNote } from "@/lib/ai/not-in-plan";
import { REPLIES_MESSAGES_ONLY, REPLIES_RULES_ONLY } from "@/lib/shop/reply-switches";
import { db } from "@/lib/db";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { interviewDone, loadProfiles, profileEnabled, type Profile } from "@/lib/shop/profile";
import { rulesEnabled } from "@/lib/shop/rules/enabled";
import { NO_COUNT_NOTE, PLAN_SELECT, planInForceFrom, workspacePlanFrom } from "@/lib/shop/plans";
import { aiPlanOf, limitsOf } from "@/lib/shop/tenant-plans";

export interface AssistantConnections {
  facebook: { connected: boolean; name?: string };
  instagram: { connected: boolean; name?: string };
  tiktok: { connected: boolean };
  youtube: { connected: boolean };
}

const DAY = 86_400_000;

/** What the assistant may read of a store's profile: short values in the owner's own words, no buyer data. */
function businessOf(p: Profile | null) {
  if (!p) return undefined;
  const short = (v: string | null) => (v ? Array.from(v).slice(0, 80).join("") : undefined);
  return {
    goal: short(p.goalText ?? p.goal),
    kind: p.category ?? undefined,
    offer: short(p.offerLine),
    customers: p.customer.length ? p.customer : undefined,
    deliversTo: p.sellsTo.length ? (p.sellsTo.length >= 19 ? "everywhere" : `${p.sellsTo.length} cities`) : undefined,
    tone: p.tone ?? undefined,
  };
}

/** A compact JSON-able picture of the account. */
export async function loadAssistantState(tenantId: string, connections: AssistantConnections, now = Date.now()) {
  const stores = await db.store.findMany({
    where: { tenantId },
    orderBy: { createdAt: "asc" },
    take: 15,
    select: {
      name: true,
      ...PLAN_SELECT,
      id: true,
      fbPageId: true,
      igUserId: true,
      igUsername: true,
      waPhoneNumberId: true,
      tgBotId: true,
      automationEnabled: true,
      commentRepliesOff: true,
      rulesOnly: true,
      pausedReason: true,
      aiReplies: true,
      autoMode: true,
      autoPerDay: true,
      videoAutoMode: true,
    },
  });
  const video = adVideoEnabled();
  // A shop whose only account is a Telegram bot is connected (counted only while Telegram is on for this workspace).
  const telegram = telegramEnabledFor(tenantId) && stores.some((s) => !!s.tgBotId);
  // The names of the Pages and Instagram accounts each group holds, so the chat can say "Facebook: The Secret File" instead of guessing.
  const named = await Promise.resolve()
    .then(() => db.oAuthCredential.findMany({ where: { tenantId, provider: { in: ["META_FACEBOOK", "META_INSTAGRAM"] } }, select: { provider: true, providerAccountId: true, providerAccountName: true } }))
    .catch(() => [] as { provider: string; providerAccountId: string; providerAccountName: string | null }[]);
  const accountName = (provider: string, id: string | null): string | null => {
    if (!id) return null;
    const n = named.find((c) => c.provider === provider && c.providerAccountId === id)?.providerAccountName;
    return n ? n.replace(/\s+/g, " ").trim().slice(0, 60) || "(connected)" : "(connected)";
  };
  // A store named after a Page that was renamed since is brought back in line, so the chat (and every card) says the name the owner knows.
  const renamed = await healStoreNames(tenantId, stores, named);
  // What each owner told Gituas about their work (only while the interview is switched on); their own words, no buyer data.
  const profiles = profileEnabled() ? await loadProfiles(stores.map((s) => s.id)) : null;
  const [allowance, limits, videos, images, waiting, products, rules, ai] = await Promise.all([
    allowanceOf({ scope: tenantId }).catch(() => null),
    // The plan's own numbers decide whether pictures and videos are in it at all (a Free plan has none), not the allowance.
    limitsOf(tenantId).catch(() => null),
    video ? workspaceVideos(tenantId).catch(() => null) : null,
    imageEnabled() ? imagesLeft(tenantId).catch(() => null) : null,
    db.conversationMessage.count({ where: { store: { tenantId }, outcome: "FLAGGED", createdAt: { gt: new Date(now - 7 * DAY) } } }).catch(() => null),
    // Names only: so the chat can say which product a post or a video is about.
    db.product.findMany({ where: { active: true, store: { tenantId } }, orderBy: { updatedAt: "desc" }, take: 30, select: { name: true } }).catch(() => []),
    // Counts of the owner's automatic rules, only while they are switched on (one grouped query; a failure leaves the line out).
    rulesEnabled()
      ? db.shopRule.groupBy({ by: ["status"], where: { tenantId, status: { in: ["ACTIVE", "PAUSED", "PAUSED_AUTO"] } }, _count: { _all: true } }).catch(() => null)
      : null,
    // The workspace's paid Gituas AI plan (what a new account buys) and its end date.
    aiPlanOf(tenantId).then(async (plan) => {
      if (!plan) return null;
      const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { gituasPaidUntil: true } }).catch(() => null);
      return { plan, until: t?.gituasPaidUntil ?? null };
    }),
  ]);
  const media = mediaNotInPlan(limits);
  const notInPlan = mediaNotInPlanNote(limits, { pictures: imageEnabled(), videos: video });
  // A paid AI plan has no monthly counts: what is told is how many were made and, from the AI credit, about how many more it pays for.
  const byCredit = !!limits?.byCredit;
  return {
    today: new Date(now).toISOString().slice(0, 10),
    // Who the owner says they are (from their own answer to "how does your page earn for you?"): a creator is not spoken to as a seller.
    ownerType: profiles ? ownerTypeOf([...profiles.values()].map((p) => p.goal)) : "unknown",
    // THE plan of this workspace: the paid Gituas AI plan when there is one, else the best shop plan (a test code has no limits and stands above both).
    activePlan: workspacePlanFrom(stores, ai?.plan ?? null, now).name,
    shops: stores.map((s) => {
      const p = planInForceFrom(s, ai?.plan ?? null, now);
      const byAi = p.name !== "UNLIMITED" && !!p.ai;
      const until = byAi ? ai?.until : s.planPaidUntil;
      return {
        name: renamed.get(s.id) || s.name || (s.igUsername ? `@${s.igUsername}` : "(no name)"),
        plan: p.name,
        olderShopPlan: byAi && p.own !== "FREE" ? p.own : undefined,
        planDaysRanOut: p.lapsed && !byAi,
        paidUntil: until ? until.toISOString().slice(0, 10) : null,
        facebookPageConnected: !!s.fbPageId,
        instagramConnected: !!s.igUserId,
        // Which Page and which Instagram account this group holds (null = none).
        facebookPage: accountName("META_FACEBOOK", s.fbPageId),
        instagram: s.igUserId ? (s.igUsername ? `@${s.igUsername}` : accountName("META_INSTAGRAM", s.igUserId)) : null,
        // The switch starts OFF for a new shop; "paused" means the page's access expired.
        automaticReplies: !s.automationEnabled ? "off (it starts off for a new shop; the owner has not necessarily touched it)" : s.pausedReason ? `paused (${s.pausedReason})` : s.rulesOnly ? REPLIES_RULES_ONLY : s.commentRepliesOff ? REPLIES_MESSAGES_ONLY : "on",
        aiWrittenReplies: !!s.aiReplies,
        autoPosts: s.autoMode,
        autoPostsPerDay: s.autoMode === "OFF" ? undefined : s.autoPerDay,
        dailyVideo: video ? s.videoAutoMode : undefined,
        setupInterview: profiles ? (interviewDone(profiles.get(s.id) ?? null) ? "done" : "not done yet") : undefined,
        business: businessOf(profiles?.get(s.id) ?? null),
      };
    }),
    connectedAccounts: connections,
    ...(telegram ? { telegramConnected: true } : {}),
    // Nothing connected at all (no Page, Instagram, TikTok, YouTube, WhatsApp): the chat puts the Connect buttons under its answer.
    ...(!connections.facebook.connected && !connections.instagram.connected && !connections.tiktok.connected && !connections.youtube.connected && !stores.some((s) => s.waPhoneNumberId) && !telegram
      ? { nothingConnected: "No account is connected yet. When the person asks for anything that needs one (post, reply, orders, comments, messages, selling), call show_accounts in the same turn so the Connect buttons are under your answer, and say in one or two sentences that they press Connect for Facebook, Instagram, TikTok or WhatsApp first. Never answer with only questions." }
      : {}),
    // The words allowance is real on every plan (Free has a small one) and can be used up. Only a workspace with no allowance at all reads as none.
    // The optional features stop there only without a top-up balance: with one they go on from it.
    aiAllowance: allowance && !aiNotInPlan(allowance) ? { percentUsed: allowance.percent, optionalFeaturesStopAtPercent: Math.round(OPTIONAL_SHARE * 100), ...(allowance.creditUsd > 0 ? { optionalFeaturesGoOnFromTopUp: true } : {}), fullAgain: allowanceComesBack(allowance) } : null,
    // AI pictures and videos are a separate question: a Free plan has none of them ("comes with a paid plan"), which is not "used up".
    aiPicturesAndVideosNotInPlan: notInPlan ? `${notInPlan} Give the Upgrade link (get_plan).` : undefined,
    aiVideos: media.videos ? undefined : videos ? { ...(videos.byCredit ? { madeThisMonth: videos.LITE.used + videos.PRO.used, moreFromAiCredit: Math.max(videos.LITE.left, videos.PRO.left), aStoryCostsAboutTwice: true } : { leftThisMonthFastModel: videos.LITE.left, leftThisMonthStrongModel: videos.PRO.left }), blockedUntilTomorrow: videos.today.used >= videos.today.max ? true : undefined } : undefined,
    aiPicturesLeft: media.pictures || !images ? undefined : images.byCredit ? { madeThisMonth: images.used, moreFromAiCredit: images.month } : images,
    ...(byCredit ? { planHasNoCount: NO_COUNT_NOTE } : {}),
    messagesWaitingForOwnerThisWeek: waiting,
    automaticRules: rules ? { active: rules.filter((r) => r.status === "ACTIVE").reduce((n, r) => n + r._count._all, 0), paused: rules.filter((r) => r.status !== "ACTIVE").reduce((n, r) => n + r._count._all, 0) } : undefined,
    productNames: products.map((p) => p.name.slice(0, 80)),
  };
}
