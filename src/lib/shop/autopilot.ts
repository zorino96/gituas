// Shop autopilot: in each store's posting hours it picks a product, writes a caption and
// either prepares the post (DRAFT) or posts it to the store's Facebook Page and Instagram
// (PUBLISH, paid plans). TikTok and YouTube are never posted here: the prepared post opens
// in Publish for the merchant's one tap. Prices come from the product, never from the AI.
// A Meta side whose access is refused (./broken.ts) is left out and noted; the other side and the Telegram channels go on.

import { aiFor, type AiOptions } from "@/lib/ai/for-store";
import type { Prisma } from "@/generated/prisma/client";
import { isOutsideShop } from "@/lib/workspace/outside";
import { completeJson } from "@/lib/ai/provider";
import { db } from "@/lib/db";
import { isJpegPath, isOwnBlobUrl } from "@/lib/merchant/caption";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import { tellOwners } from "@/lib/merchant/failed-posts";
import { failureReason } from "@/lib/merchant/post-reason";
import { publishForWorkspace, type PublishInput, type PublishOutcome } from "@/lib/merchant/publish-core";
import { ACCOUNT_GONE } from "@/lib/publishers/failure";
import { noteFault } from "@/lib/ops/fault-words";
import { loadAutopilotSignals } from "@/lib/orders/audience";
import { brokenSides } from "./broken";
import { effectiveMode, isDue, isShopAutoMode, pickProduct, SLOT_GUARD_MS, slotHours } from "./autopilot-plan";
import { cityHashtags } from "@/lib/orders/hashtags";
import { formatMoney } from "./money";
import { hasLinkOrPhone, loadProfile, profileLines, type Profile } from "./profile";
import { numbersIn } from "./smart";
import { PLAN_SELECT } from "./plans";
import { planInForce } from "./tenant-plans";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { hashtagsForTelegram } from "@/lib/telegram/rules";

/**
 * Stores posted per tick; the cron route has 60 seconds in all and one post can take ~40.
 * ponytail: 1 per 5-minute tick = 12 stores per slot hour; move to its own route or a queue past that.
 */
const PER_TICK = 1;
const IG_DEADLINE_MS = 20_000;

export interface AutoDraft {
  productId: string;
  caption: string;
  media: { url: string; pathname: string; type: "IMAGE" };
  at: string;
}

/** What stays in Store.autoDraft: the last prepared post, what did not go out of it, and why a later turn made none. */
export type StoredDraft = Partial<AutoDraft> & {
  failed?: { target: PublishOutcome["target"]; error: string }[];
  skipped?: { why: "noProducts" | "noPhoto" | "noStock" | "recent"; at: string };
};

const saveDraft = (storeId: string, draft: StoredDraft) => db.store.update({ where: { id: storeId }, data: { autoDraft: draft as unknown as Prisma.InputJsonValue } });

/** What did not go out is kept beside the draft, for the Auto posts screen, and pushed to the owner. Never throws. */
// `leftOut`: the refused sides nothing was sent to. They are kept, not pushed: the owner was told when the connection stopped.
async function noteNotPosted(store: { id: string; tenantId: string }, draft: AutoDraft, outcomes: PublishOutcome[], leftOut: PublishOutcome[] = []): Promise<void> {
  const row = (o: PublishOutcome) => ({ target: o.target, error: o.error ?? "" });
  const failed = outcomes.filter((o) => !o.ok && !o.pending).map(row);
  if (!failed.length && !leftOut.length) return;
  await Promise.resolve()
    .then(() => saveDraft(store.id, { ...draft, failed: [...failed, ...leftOut.map(row)] }))
    .catch((e) => console.error("[shop-autopilot] noting a failure:", e instanceof Error ? e.message : "unknown error"));
  if (!failed.length) return;
  await tellOwners(
    store.tenantId,
    "autopilot",
    (lang) => ({ title: POSTS_WORDS[lang].pushTitle, body: [...new Set(failed.map((f) => failureReason(f.target, f.error, lang)))].join(" ") }),
    "/app/autopilot",
  );
}

/** The language of an automatic post: the owner's choice; with none, English outside Iraq and Sorani in it. */
type PostLang = "ckb" | "ar" | "en";

async function writeCaption(name: string, description: string | null, lang: PostLang, outside: boolean, ai?: AiOptions, biz?: Profile | null): Promise<string> {
  const about = profileLines(biz ?? null, { lang, audience: "caption" });
  const language = lang === "en" ? "English" : lang === "ar" ? (outside ? "Arabic (Arabic script)" : "Arabic (Iraqi, Arabic script)") : "Sorani Kurdish (Arabic script)";
  const shops = outside ? "small online shops" : "shops in Iraqi Kurdistan";
  // The call at the end follows what the owner wants from their page.
  const ending = biz?.goal === "grow" || biz?.goal === "monetize" ? "End with a call to follow the page." : "End with a call to message the page.";
  try {
    const { data } = await completeJson<{ text: string }>(
      {
        system: `You write short social media texts for ${shops}. Reply with JSON only: {"text": "<the text>"}`,
        user: `Write a ${language} caption for this product.
Product: """${name.slice(0, 120)}"""
${description ? `About it: """${description.slice(0, 600)}"""` : ""}
${about.length ? `About the business (confirmed by the owner):\n${about.join("\n")}\n` : ""}Rules:
- 2 to 3 short lines, a curiosity hook first.
- No price, size, quantity or delivery fee: the price is added separately.
- ${ending} No hashtags. At most two emoji.`,
        strength: "fast",
        tier: "haiku",
        meter: ai?.meter,
        maxTokens: 400,
        budgetMs: 15_000,
      },
      (d) => (typeof (d as { text?: unknown })?.text === "string" ? (d as { text: string }) : null),
    );
    const text = data.text.trim();
    // With a profile the caption is public and goes out with no review: no link, handle or phone, and no number the product does not have.
    const allowed = new Set(numbersIn(`${name} ${description ?? ""}`));
    const clean = !biz || (!hasLinkOrPhone(text) && numbersIn(text).every((n) => allowed.has(n)));
    if (text && clean) return text;
  } catch (e) {
    console.error("[shop-autopilot] caption failed:", e instanceof Error ? e.message : "unknown error");
  }
  return [name, description?.trim()].filter(Boolean).join("\n");
}

function priceLine(variants: { amountMinor: number; currency: string; inStock: boolean }[], lang: PostLang = "ckb"): string {
  const live = variants.filter((v) => v.inStock && v.amountMinor > 0);
  if (!live.length) return "";
  const low = live.reduce((a, b) => (b.amountMinor < a.amountMinor ? b : a));
  const from = live.some((v) => v.currency === low.currency && v.amountMinor !== low.amountMinor);
  return `💰 ${from ? (lang === "ar" ? "من " : lang === "en" ? "From " : "لە ") : ""}${formatMoney(low.amountMinor, low.currency, lang)}`;
}

async function runStore(store: {
  id: string;
  tenantId: string;
  plan: string;
  planPaidUntil: Date | null;
  autoMode: string;
  autoPerDay: number;
  autoLastAt: Date | null;
  autoDraft?: unknown;
  fbPageId: string | null;
  igUserId: string | null;
  pausedReason?: string | null;
}, now: number): Promise<"skipped" | "drafted" | "published" | "failed"> {
  if (!isShopAutoMode(store.autoMode) || store.autoMode === "OFF") return "skipped";
  // Posted within the last slot: nothing to read yet. (This runs every minute for every store.)
  if (store.autoLastAt && now - store.autoLastAt.getTime() < SLOT_GUARD_MS) return "skipped";
  const profile = await loadAutopilotSignals(store.tenantId);
  if (!isDue(store.autoLastAt, slotHours(profile.hours, store.autoPerDay), now)) return "skipped";

  const refused = brokenSides(store.pausedReason);
  const fb = !!store.fbPageId && !refused.includes("META_FACEBOOK");
  const ig = !!store.igUserId && !refused.includes("META_INSTAGRAM");
  // Nowhere left to post: the turn waits, unspent, for the reconnect.
  if (refused.length && !fb && !ig && !(await autopostChannels(store)).length) return "skipped";

  // Claim the slot first, so an overlapping tick never posts the same slot twice.
  const claim = await db.store.updateMany({
    where: { id: store.id, autoLastAt: store.autoLastAt },
    data: { autoLastAt: new Date(now) },
  });
  if (claim.count !== 1) return "skipped";

  const products = await db.product.findMany({
    where: { storeId: store.id, active: true },
    select: { id: true, name: true, description: true, photos: true, autoPostedAt: true, variants: { select: { amountMinor: true, currency: true, inStock: true } } },
  });
  const usable = products.map((p) => ({
    ...p,
    photos: p.photos.filter((u) => isOwnBlobUrl(u, store.tenantId) && isJpegPath(new URL(u).pathname)),
    inStock: p.variants.length === 0 || p.variants.some((v) => v.inStock),
  }));
  const product = pickProduct(usable, profile.products, now);
  if (!product) {
    // Said on the Auto posts screen, so a day without a post is never a day without a reason.
    const why = !usable.length ? "noProducts" : !usable.some((p) => p.photos.length) ? "noPhoto" : !usable.some((p) => p.photos.length && p.inStock) ? "noStock" : "recent";
    await Promise.resolve()
      .then(() => saveDraft(store.id, { ...((store.autoDraft ?? {}) as StoredDraft), skipped: { why, at: new Date(now).toISOString() } }))
      .catch((e) => console.error("[shop-autopilot] noting a skipped turn:", e instanceof Error ? e.message : "unknown error"));
    return "skipped";
  }
  const full = usable.find((p) => p.id === product.id)!;

  const url = full.photos[0];
  const outside = await isOutsideShop(store.tenantId);
  // Hashtags of the cities its buyers come from, in both scripts: how Kurdish shoppers find sellers. None outside Iraq.
  const tags = outside ? "" : cityHashtags(profile.cities).join(" ");
  const biz = await loadProfile(store.id);
  const lang: PostLang = biz?.language ?? (outside ? "en" : "ckb");
  const caption = [await writeCaption(full.name, full.description, lang, outside, aiFor(store), biz), priceLine(full.variants, lang), tags].filter(Boolean).join("\n\n");
  const draft: AutoDraft = { productId: full.id, caption, media: { url, pathname: new URL(url).pathname.slice(1), type: "IMAGE" }, at: new Date(now).toISOString() };
  await db.product.update({ where: { id: full.id }, data: { autoPostedAt: new Date(now) } });
  await saveDraft(store.id, draft);
  // Read only now, for a store that really posts: this runs every minute for every store. A failed read counts as Free (a draft).
  const mode = store.autoMode === "PUBLISH" ? effectiveMode(store.autoMode, (await planInForce(store)).name, null) : store.autoMode;
  if (mode !== "PUBLISH") return "drafted";

  // Telegram channels that asked for the autopilot posts (flag on only). Read before the FB/IG block; posted after it, on its own.
  const tgChats = await autopostChannels(store);
  const targets = [fb ? "FB" : null, ig ? "IG" : null].filter((x): x is "FB" | "IG" => !!x);
  const leftOut: PublishOutcome[] = [store.fbPageId && !fb ? "FB" : null, store.igUserId && !ig ? "IG" : null]
    .filter((x): x is "FB" | "IG" => !!x)
    .map((target) => ({ target, ok: false, error: ACCOUNT_GONE }));
  // A shop with a channel but no Facebook Page or Instagram account still posts to the channel; the run itself ends as it always did.
  if (!targets.length && tgChats.length) {
    await noteNotPosted(store, draft, await postToChannels(store, full, caption, tags, draft.media, tgChats), leftOut);
    return "drafted";
  }
  if (!targets.length) return "drafted";
  const input: PublishInput = {
    caption,
    targets,
    media: draft.media,
    productId: full.id,
    igDeadlineMs: IG_DEADLINE_MS,
    accounts: { ...(fb ? { FB: [store.fbPageId!] } : {}), ...(ig ? { IG: [store.igUserId!] } : {}) },
  };
  const r = await publishForWorkspace({ id: store.tenantId, role: "OWNER" }, input);
  const ok = Array.isArray(r) && r.some((o) => o.ok || o.pending);
  await db.auditLog.create({
    data: {
      tenantId: store.tenantId,
      actor: "SYSTEM",
      action: ok ? "shop.autopilot_publish" : "shop.autopilot_failed",
      reasoning: ok ? `Autopilot posted "${full.name}".` : `Autopilot could not post "${full.name}".`,
      metadata: { productId: full.id, result: (Array.isArray(r) ? r : [r]) as unknown as Prisma.InputJsonValue },
    },
  });
  // Rows per platform were told by the publish core; a post refused before it got that far was not.
  if (!ok && !Array.isArray(r)) noteFault("publish", "autopilot refused", store.tenantId);
  const channels = tgChats.length ? await postToChannels(store, full, caption, tags, draft.media, tgChats) : [];
  await noteNotPosted(store, draft, [...(Array.isArray(r) ? r : targets.map((target) => ({ target, ok: false, error: r.error }))), ...channels], leftOut);
  return ok ? "published" : "failed";
}

/** Row ids of the channels that take the autopilot posts (at most 5). Empty with the flag off, and on any read error. Never throws. */
async function autopostChannels(store: { id: string; tenantId: string }): Promise<string[]> {
  if (!telegramEnabledFor(store.tenantId)) return [];
  try {
    const rows = await db.telegramChat.findMany({ where: { storeId: store.id, autopost: true, canPost: true }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 5 });
    return rows.map((r) => r.id);
  } catch (e) {
    console.error("[shop-autopilot] telegram channels failed:", e instanceof Error ? e.message : "unknown error");
    return [];
  }
}

/** The second, separate post to the channels: its own audit row, and its result never reaches the Facebook / Instagram outcome. Never throws; answers what the channels said. */
async function postToChannels(
  store: { tenantId: string },
  full: { id: string; name: string },
  caption: string,
  cityTags: string,
  media: AutoDraft["media"],
  chatIds: string[],
): Promise<PublishOutcome[]> {
  try {
    // Telegram's own hashtag form (letters, digits, underscores): the Facebook / Instagram ones can carry characters it would not link.
    const body = cityTags && caption.endsWith(cityTags) ? caption.slice(0, caption.length - cityTags.length).trimEnd() : caption;
    const tg = hashtagsForTelegram(cityTags.split(/\s+/).filter(Boolean)).join(" ");
    const r = await publishForWorkspace(
      { id: store.tenantId, role: "OWNER" },
      { caption: [body, tg].filter(Boolean).join("\n\n"), targets: ["TG"], media, productId: full.id, accounts: { TG: chatIds } },
    );
    const ok = Array.isArray(r) && r.some((o) => o.ok);
    await db.auditLog.create({
      data: {
        tenantId: store.tenantId,
        actor: "SYSTEM",
        action: ok ? "shop.autopilot_telegram" : "shop.autopilot_telegram_failed",
        reasoning: ok ? `Autopilot posted "${full.name}" to Telegram.` : `Autopilot could not post "${full.name}" to Telegram.`,
        metadata: { productId: full.id, result: (Array.isArray(r) ? r : [r]) as unknown as Prisma.InputJsonValue },
      },
    });
    if (!ok && !Array.isArray(r)) noteFault("publish", "autopilot telegram refused", store.tenantId);
    return Array.isArray(r) ? r : [{ target: "TG", ok: false, error: r.error }];
  } catch (e) {
    console.error("[shop-autopilot] telegram post failed:", e instanceof Error ? e.message : "unknown error");
    return [];
  }
}

/** Stores read per page, pages per tick, and the time the scan may take: stores that are not due never hide one that is. */
const SCAN_PAGE = 50;
const SCAN_PAGES = 10;
const SCAN_BUDGET_MS = 20_000;

/** One tick for every store with the autopilot on. Never throws; one failing store does not stop the rest. */
export async function runShopAutopilot(now = Date.now()): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const seen: string[] = [];
  const started = Date.now();
  let worked = 0;
  for (let page = 0; page < SCAN_PAGES && worked < PER_TICK && Date.now() - started < SCAN_BUDGET_MS; page++) {
    const stores = await db.store.findMany({
      where: {
        autoMode: { in: ["DRAFT", "PUBLISH"] },
        // A token mark stops one Meta side, not the store: runStore leaves that side out.
        AND: [{ OR: [{ pausedReason: null }, { pausedReason: { startsWith: "token" } }] }],
        // A store that posted within the last slot is skipped anyway: keep it out of the way of the ones that are waiting.
        OR: [{ autoLastAt: null }, { autoLastAt: { lt: new Date(now - SLOT_GUARD_MS) } }],
        ...(seen.length ? { id: { notIn: seen } } : {}),
      },
      orderBy: { autoLastAt: { sort: "asc", nulls: "first" } },
      select: { id: true, tenantId: true, ...PLAN_SELECT, autoMode: true, autoPerDay: true, autoLastAt: true, autoDraft: true, fbPageId: true, igUserId: true, pausedReason: true },
      take: SCAN_PAGE,
    });
    for (const s of stores) {
      if (worked >= PER_TICK) break;
      seen.push(s.id);
      const r = await runStore(s, now).catch((e) => {
        console.error("[shop-autopilot] store failed:", e instanceof Error ? e.message : "unknown error");
        return "failed" as const;
      });
      counts[r] = (counts[r] ?? 0) + 1;
      if (r !== "skipped") worked++;
    }
    if (stores.length < SCAN_PAGE) break;
  }
  return counts;
}
