// The shop's confirmed tools, run for real. This is the part of "the owner pressed Confirm" that does the work, kept in a plain
// module (NOT "use server": the exports of a server-action file become public endpoints, and these must only be called from
// code that already checked the session, the role and that the card was confirmed).
//
// Two callers share it: runToolAction (the classic assistant screen) and the chat's write tools (src/lib/chat/tools/writes.ts).
// Each tool goes through the same server action the app's own screens use, with that action's own checks and limits.

import { plainReason } from "@/lib/plain-reason";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { isSoon } from "@/lib/platform/coming-soon";
import { OWNER_PHOTOS_MAX } from "@/lib/advideo/owner-photos";
import { parseVideoAutoPlan } from "@/lib/advideo/plan";
import { excerptOf, resolveVideoPost, stripVoicePhrase } from "@/lib/advideo/source-post";
import { imageEnabled } from "@/lib/ai/image";
import type { ToolName } from "@/lib/assistant/tools";
import type { ChatAttachment } from "@/lib/chat/types";
import { db } from "@/lib/db";
import type { Dict } from "@/lib/i18n";
import { isJpegPath, isOwnBlobUrl } from "@/lib/merchant/caption";
import type { PublishInput } from "@/lib/merchant/publish-core";
import { scopedAccount } from "@/lib/oauth/account-scope";
import { accountsPhraseOf } from "@/lib/shop/brand-name";
import { replySwitches, type ReplyPlace } from "@/lib/shop/reply-switches";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { publishAction, saveWhatsAppAction } from "../actions";
import { archiveProductAction, saveProductAction, saveStoreSettingsAction } from "../automation/actions";
import { editAiImageAction, generateAiImageAction } from "../publish/ai-image-action";
import { schedulePublishAction } from "../publish/schedule-actions";
import { videoChoice } from "../video/choice";
import { createVideoAction, saveVideoAutoAction } from "../video/actions";
import { hasPlanArgs, ideaLength, mergeDailyPlan, PLAN_IDEA_MAX, type DailyArgs } from "../video/daily-plan";
import type { VideoFacts } from "../video/story-form";
import { loadAccountLists, loadConnections, type AccountLists, type Connections } from "../data";
import { inZone } from "@/lib/time-zone";
import { shopCurrency } from "@/lib/workspace/outside";
import { currentZone } from "@/lib/zone-scope";

export type ToolResult =
  | {
      ok: true;
      text: string;
      /** A picture made: the screen keeps it as an attachment, ready for "post it". */
      media?: { url: string; pathname: string; kind: "image" | "video"; name: string };
      /** A video being made: the screen asks after it. */
      jobId?: string;
      /** A post scheduled: the chat links it to its thread so the result comes back into it (src/lib/chat/jobs.ts). */
      scheduled?: { id: string; runAt: string };
      /** post_now / schedule_post: each target with the account it went (or will go) to and, once posted, the post's link. */
      posts?: PostLine[];
    }
  | { ok: false; error: string };

/** One target of a post as the result tells it. `account` is "" when its name is not known. */
export interface PostLine {
  platform: string;
  account: string;
  ok?: boolean;
  /** Still processing on the platform (Instagram video): not live yet, `ok` is false until it finishes by itself. */
  pending?: boolean;
  url?: string;
  /** Facebook: the video went out as a Reel. */
  reel?: boolean;
  /** Why this target did not go out: the platform's reason in plain words, with the next step. */
  error?: string;
}

const platformOf = (tg: string) => (tg === "FB" ? "Facebook" : tg === "IG" ? "Instagram" : tg);

const ID = /^a\d{1,2}$/;

/** The files the owner attached to THIS request (see storyAttachmentsNotUsed for how they are told apart). */
function requestFiles(atts: readonly ChatAttachment[], latest?: readonly string[] | null, madeName?: string): ChatAttachment[] {
  if (latest === null || (latest && latest.length === 0)) return [];
  // The classic screen has no message ids: a picture it made itself is told apart by its name (the dictionary's "AI picture").
  return latest ? atts.filter((x) => latest.includes(x.id)) : atts.filter((x) => x.name !== madeName);
}

/**
 * The pictures of the owner's LATEST message that a story uses as its photos (the first OWNER_PHOTOS_MAX, in the order he attached them): they come
 * before any Wikimedia Commons photograph and need no credit. A picture the chat made itself and a file of an earlier message are not part of this
 * request (by id, not by name).
 */
export function storyPictures(atts: readonly ChatAttachment[], latest?: readonly string[] | null, madeName?: string): ChatAttachment[] {
  return requestFiles(atts, latest, madeName)
    .filter((x) => x.kind === "image")
    .slice(0, OWNER_PHOTOS_MAX);
}

/**
 * What a story cannot use of the files the owner attached to their LATEST message: a video (Gituas cannot learn from a video yet) and the pictures
 * beyond the first six (a story takes at most six of the owner's pictures; those it takes are used as its photos, see storyPictures). `latest` is
 * the ids of the files of that message (null when they cannot be read: nothing is claimed; left out, as the classic assistant screen does, every
 * file given counts, because that screen only sends the files of the request in hand). A picture the chat made itself, and a file from an earlier
 * message, are not part of this request, so they are never counted (by id, not by any name). The card and the result both say it, in the owner's words.
 */
export function storyAttachmentsNotUsed(atts: readonly ChatAttachment[], latest?: readonly string[] | null, madeName?: string): { video: boolean; picture: boolean } {
  const mine = requestFiles(atts, latest, madeName);
  return { video: mine.some((x) => x.kind === "video"), picture: mine.filter((x) => x.kind === "image").length > OWNER_PHOTOS_MAX };
}

/**
 * The words that come back after a video was started: the facts of the job as it really is (read from the stored job by the action: its
 * shape, language and photographs), what the owner attached that is not used, and the review's outcome. The chat repeats ONLY this, so it
 * can never claim a shape, a language or a platform that was not made. What cannot be done comes FIRST.
 */
function videoStartedText(
  t: Dict,
  r: { reviewed?: { summary: string }; reviewSkipped?: { summary: string }; facts?: VideoFacts },
  story: boolean,
  atts: readonly ChatAttachment[],
  latest: readonly string[] | null | undefined,
): string {
  const a = t.assistant;
  const lines: string[] = [];
  if (story) {
    const unused = storyAttachmentsNotUsed(atts, latest, a.done.pictureName);
    if (unused.video) lines.push(a.done.videoNotUsedVideo);
    if (unused.picture) lines.push(a.done.videoNotUsedPicture);
    // The pictures the story really kept are read back from the stored job (facts.ownPictures), never from what was asked.
    if (r.facts?.ownPictures) lines.push(a.done.videoOwnPictures(r.facts.ownPictures));
  }
  lines.push(a.done.videoStarted);
  const facts = r.facts;
  if (facts) {
    lines.push(facts.format === "wide" ? a.done.videoFormatWide : a.done.videoFormatVertical);
    lines.push(a.done.videoLanguage(a.fields.languages?.[facts.lang] ?? facts.lang));
    // The length the owner is told is the one the writer really aims for: a real story aims shorter when the idea asks for a short video (and says
    // it cannot promise it), a fiction and an ad have one length.
    lines.push(facts.kind === "story" ? (facts.photos === "fiction" ? a.done.videoLengthFiction : a.done.videoLengthStory) : a.done.videoLengthAd);
    if (facts.kind === "story") {
      if (facts.photos === "fiction") lines.push(a.done.videoFiction);
      else {
        // A story told from the text the owner gave says so: no article is looked up.
        lines.push(facts.source === "owner" ? a.done.videoCaseOwner : a.done.videoCase);
        if (facts.photos === "off") lines.push(a.done.videoPhotosOff);
        else lines.push(a.done.videoPhotosOn, a.done.videoCredits);
      }
      // A single video is not uploaded to YouTube from here: the owner downloads it and adds it in Publish or in YouTube Studio.
      lines.push(a.done.videoNotYouTube);
    }
  }
  if (r.reviewed) lines.push(t.publish.ai.reviewedNote(r.reviewed.summary));
  else if (r.reviewSkipped) lines.push(r.reviewSkipped.summary);
  // A story whose idea was not reviewed went to the video maker exactly as the owner wrote it: said, so the owner knows what "review off" did.
  else if (story) lines.push(a.done.videoUsedAsWritten);
  return lines.join("\n");
}

/** Only the workspace's own uploads count as attachments. The classic screen sends at most ten; a chat thread can hold more (a..a99). */
export function cleanAttachments(raw: unknown, tenantId: string, max = 10): ChatAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatAttachment[] = [];
  for (const x of raw.slice(0, max)) {
    const a = x as Partial<ChatAttachment> | null;
    if (!a || typeof a.id !== "string" || !ID.test(a.id) || typeof a.url !== "string" || typeof a.pathname !== "string") continue;
    // Documents (PDF/TXT) are for the model to read only: never a file a post, story or video can use.
    if (a.kind !== "image" && a.kind !== "video") continue;
    if (!isOwnBlobUrl(a.url, tenantId) || !a.pathname.startsWith(`merchant/${tenantId}/`) || a.pathname.includes("..")) continue;
    out.push({ id: a.id, url: a.url, pathname: a.pathname, kind: a.kind, name: String(a.name ?? "").slice(0, 80) });
  }
  return out;
}

/**
 * The shop an action is for, and the product it names: the product's shop when a product is named (by its id as the product list
 * gives it, its exact name, or a name that only one product contains), else the shop of the connected account, else the oldest.
 * Used both when a card is made (so it can show the shop) and when it runs.
 *
 * A product is looked up in the database by what was named, never searched among a first batch of rows: a shop may hold any number
 * of products, and an id from list_products must work for every one of them. `shopCount` is how many shops the workspace has (up to
 * 15), so a result can name the shop it acted on when there are several.
 */
export async function resolveShop(tenantId: string, connectedIds: string[], productHint: unknown, shopId?: unknown) {
  const hint = typeof productHint === "string" ? productHint.trim() : "";
  const [stores, found] = await Promise.all([
    db.store.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" }, take: 15, select: { id: true, name: true, igUsername: true, fbPageId: true, igUserId: true, videoLang: true, automationEnabled: true, commentRepliesOff: true, rulesOnly: true } }),
    hint ? findProduct(tenantId, hint) : Promise.resolve(null),
  ]);
  // A shop the card pinned (a setting for one named shop): that shop exactly, or none when it was removed since.
  const pinned = typeof shopId === "string" && shopId.trim() ? shopId.trim() : "";
  let store = pinned
    ? stores.find((s) => s.id === pinned)
    : (stores.find((s) => (!!s.fbPageId && connectedIds.includes(s.fbPageId)) || (!!s.igUserId && connectedIds.includes(s.igUserId))) ?? stores[0]);
  if (!store) return { ok: false as const, why: "noShop" as const };
  let productId: string | null = null;
  let productName: string | null = null;
  if (hint) {
    if (!found) return { ok: false as const, why: "productNotFound" as const };
    productId = found.id;
    productName = found.name;
    store = stores.find((s) => s.id === found.storeId) ?? store;
  }
  // The card and the result say which Page and Instagram account the change is for, by the names they have now (the stored name of a store
  // is the account's name from when it was made). With several shops one that has no account is still named, by its place in the list.
  const named = await accountsPhraseOf({ tenantId, name: store.name, igUsername: store.igUsername, fbPageId: store.fbPageId, igUserId: store.igUserId });
  const shopName = named || (stores.length > 1 ? `#${stores.indexOf(store) + 1}` : "");
  return { ok: true as const, store, productId, productName, shopName, shopCount: stores.length };
}

type FoundProduct = { id: string; name: string; storeId: string };
const PRODUCT_PICK = { id: true, name: true, storeId: true } as const;

/**
 * The one product of this workspace that a hint names: by id first, then by exact name, then by a name that only one product
 * contains. More than one candidate at a step, or none at all, is no product (null). The database does the narrowing; the checks
 * after it are the same rule in plain code, so a result can never be looser than the rule.
 */
async function findProduct(tenantId: string, hint: string): Promise<FoundProduct | null> {
  const scope = { active: true, store: { tenantId } };
  const want = hint.toLowerCase();
  const [byKey, partial] = await Promise.all([
    db.product.findMany({ where: { ...scope, OR: [{ id: hint }, { name: { equals: hint, mode: "insensitive" } }] }, select: PRODUCT_PICK, take: 5 }),
    db.product.findMany({ where: { ...scope, name: { contains: hint, mode: "insensitive" } }, select: PRODUCT_PICK, take: 3 }),
  ]);
  // An id from the product list names exactly one product; a name may be shared, so it is matched as before.
  const byId = byKey.filter((p) => p.id === hint);
  const exact = byKey.filter((p) => p.name.trim().toLowerCase() === want);
  const loose = byId.length ? byId : exact.length ? exact : partial.filter((p) => p.name.toLowerCase().includes(want));
  return loose.length === 1 ? loose[0] : null;
}

/** Why a post cannot go out, as a code that is also the key of the wording in `t.assistant.errors`. The chat's card uses the same check. */
export type PostProblem =
  | { why: "notConnected"; platform: "Facebook" | "Instagram" }
  | { why: "severalAccounts" | "badAction" | "needJpeg" | "needMediaForStory" | "storyOneMedia" | "carouselFbPhotosOnly" };

/** The connection provider behind each post target. */
const POST_PROVIDER = { FB: "META_FACEBOOK", IG: "META_INSTAGRAM" } as const;

/**
 * The accounts the chat posts as, in the shape publishForWorkspace takes (account ids per platform): the ones the person chose in the
 * chat for the platforms of this post. Nothing when the person chose none; the post then goes to the platform's only account, or is
 * refused when it has several (postProblem).
 */
export function chosenPostAccounts(targets: readonly ("FB" | "IG")[]): NonNullable<PublishInput["accounts"]> | undefined {
  const out: NonNullable<PublishInput["accounts"]> = {};
  for (const tg of targets) {
    const id = scopedAccount(POST_PROVIDER[tg]);
    if (id) out[tg] = [id];
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The name of the account a post goes to: the publisher's own name for it, else the name of that id in the workspace's list, else the
 * platform's only account (a post with no choice goes there). "" when none is known: then nothing is named rather than a guess.
 */
export function postAccountName(tg: "FB" | "IG", lists: AccountLists, accountId?: string, accountName?: string, conns?: Connections): string {
  if (accountName) return accountName;
  const list = lists[POST_PROVIDER[tg]] ?? [];
  const id = accountId ?? scopedAccount(POST_PROVIDER[tg]);
  const named = id ? list.find((x) => x.id === id)?.name : list.length === 1 ? list[0].name : undefined;
  if (named) return named;
  // The connection's own name, only when it is that same account (or the platform's one account).
  const conn = conns?.[POST_PROVIDER[tg]];
  if (!conn?.name) return "";
  if (id) return id === conn.accountId ? conn.name : "";
  return list.length <= 1 ? conn.name : "";
}

/**
 * The attached files of a carousel (post_now / schedule_post medias, 2 to 10 ids), in order; null when the post has no list;
 * "bad" when an id is not one of the files attached in this chat.
 */
export function carouselFiles(args: Record<string, unknown>, atts: readonly ChatAttachment[]): ChatAttachment[] | "bad" | null {
  if (!Array.isArray(args.medias) || args.medias.length < 2) return null;
  const files = (args.medias as unknown[]).map((id) => atts.find((x) => x.id === id));
  return files.every((x): x is ChatAttachment => !!x) ? files : "bad";
}

export async function postProblem(tenantId: string, args: Record<string, unknown>, atts: ChatAttachment[], conns: Connections): Promise<PostProblem | null> {
  const targets = args.targets as ("FB" | "IG")[];
  const connected = { FB: !!conns.META_FACEBOOK.connected, IG: !!conns.META_INSTAGRAM.connected };
  for (const tg of targets) if (!connected[tg]) return { why: "notConnected", platform: tg === "FB" ? "Facebook" : "Instagram" };
  // With several Pages (or Instagram accounts) the person chooses which; nothing is guessed here. In the chat the choice is the Accounts
  // sheet: a platform whose account was chosen there is not "several" any more, and the post is sent to that account (chosenPostAccounts).
  const lists = await loadAccountLists(tenantId);
  const unchosen = (tg: "FB" | "IG") => targets.includes(tg) && lists[POST_PROVIDER[tg]].length > 1 && !scopedAccount(POST_PROVIDER[tg]);
  if (unchosen("FB") || unchosen("IG")) return { why: "severalAccounts" };
  const m = args.media ? atts.find((x) => x.id === args.media) : undefined;
  if (args.media && !m) return { why: "badAction" };
  // A carousel: every id is an attached file, and the list is checked as a whole (nothing is dropped or turned into another post).
  const listed = carouselFiles(args, atts);
  if (listed === "bad") return { why: "badAction" };
  if (listed) {
    if (args.surface === "STORY") return { why: "storyOneMedia" };
    if (targets.includes("FB") && listed.some((x) => x.kind === "video")) return { why: "carouselFbPhotosOnly" };
    if (targets.includes("IG") && listed.some((x) => x.kind === "image" && !isJpegPath(x.pathname))) return { why: "needJpeg" };
    return null;
  }
  // A story is exactly one attached picture or video; there is no text-only story.
  if (args.surface === "STORY" && !m) return { why: "needMediaForStory" };
  if (m && m.kind === "image" && targets.includes("IG") && !isJpegPath(m.pathname)) return { why: "needJpeg" };
  return null;
}

export interface ShopToolInput {
  tenantId: string;
  /** The person's language: the words of the result. */
  t: Dict;
  /** A shop tool of src/lib/assistant/tools.ts, with its arguments already parsed by that tool's schema. */
  tool: ToolName;
  args: Record<string, unknown>;
  /** Already cleaned (cleanAttachments, or the chat's own list): the workspace's uploads only. */
  attachments: ChatAttachment[];
  /** "Let Gituas review my idea first": the same switch as in Publish and in the Video section. */
  review: boolean;
  /** How long an Instagram post may be waited for (ms): the chat gives the confirm request's remaining time, the classic screen none. */
  igDeadlineMs?: number;
  /** The chat's own deadline (epoch ms): a video started from the chat prepares its script and voice inside the same function, so it stops in time (createVideoAction). */
  deadline?: number;
  /** The catalog model of the chat that confirmed the tool (make_video: the video's writers try it first). */
  aiModel?: string;
  /** The ids of the files attached to the owner's latest message (null: unknown). A story's "not used" lines are about these only. */
  latestAttachmentIds?: readonly string[] | null;
}

/** Runs one confirmed shop tool. The caller has checked the session, the role, the card's one-time claim and the daily caps. */
export async function runShopTool(input: ShopToolInput): Promise<ToolResult> {
  return (await runShopToolNamed(input)).result;
}

/** What a run did and the shop it acted on, so a caller (the chat) can name that shop in its answer when the workspace has several. */
export interface ShopToolRun {
  result: ToolResult;
  shopName: string;
  shopCount: number;
}

/** runShopTool, with the shop it acted on. The classic assistant screen only needs the result; the chat names the shop. */
export async function runShopToolNamed(input: ShopToolInput): Promise<ShopToolRun> {
  const { tenantId, t, args } = input;

  // The shop the action is for (the same rule as the card used to show it).
  const conns = await loadConnections(tenantId);
  const connectedIds = [conns.META_FACEBOOK.accountId, conns.META_INSTAGRAM.accountId].filter((id): id is string => !!id);
  const shop = await resolveShop(tenantId, connectedIds, args.product, args.shop);
  if (!shop.ok) return { result: { ok: false, error: t.assistant.errors[shop.why] }, shopName: "", shopCount: 0 };
  return { result: await perform(input, conns, shop), shopName: shop.shopName, shopCount: shop.shopCount };
}

async function perform(input: ShopToolInput, conns: Connections, shop: Extract<Awaited<ReturnType<typeof resolveShop>>, { ok: true }>): Promise<ToolResult> {
  const { tenantId, t, tool, args, attachments: atts, review } = input;
  const a = t.assistant;
  const { store, productId } = shop;
  const att = (id: unknown) => atts.find((x) => x.id === id);
  const tier = (await limitsOf(tenantId)).videos.PRO > 0 ? "PRO" : "LITE";

  switch (tool) {
    case "make_picture": {
      if (!imageEnabled()) return { ok: false, error: a.errors.featureOff };
      const refUrls = ((args.references as string[]) ?? []).map((id) => att(id)).filter((x) => x?.kind === "image").map((x) => x!.url);
      const r = await generateAiImageAction({ idea: String(args.idea), productId, refUrls, shape: args.shape === "portrait" ? "portrait" : "square", review, ...(typeof args.model === "string" && args.model.trim() ? { model: args.model.trim() } : {}) });
      if (!r.ok) return { ok: false, error: r.error };
      const how = r.reviewed ? t.publish.ai.reviewedNote(r.summary) : t.publish.ai.sentAsWritten;
      return { ok: true, text: `${a.done.picture}\n${how}`, media: { url: r.media.url, pathname: r.media.pathname, kind: "image", name: a.done.pictureName } };
    }
    case "edit_picture": {
      if (!imageEnabled()) return { ok: false, error: a.errors.featureOff };
      // The source and the extra pictures are attachments of this chat (a video is never one of them); the plan's picture allowance pays one picture.
      const source = att(args.source);
      if (source?.kind !== "image") return { ok: false, error: t.publish.ai.errors.refs };
      const extraUrls = ((args.extra as string[]) ?? []).map((id) => att(id)).filter((x) => x?.kind === "image").map((x) => x!.url);
      const texts = Array.isArray(args.texts) ? (args.texts as { from?: string; to: string }[]) : [];
      const r = await editAiImageAction({ instruction: String(args.instruction), sourceUrl: source.url, extraUrls, texts, ...(typeof args.model === "string" && args.model.trim() ? { model: args.model.trim() } : {}) });
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, text: a.done.pictureEdited, media: { url: r.media.url, pathname: r.media.pathname, kind: "image", name: a.done.pictureEditedName } };
    }
    case "make_video": {
      if (!adVideoEnabled()) return { ok: false, error: a.errors.featureOff };
      // The language and the kind only when the model gave them: left out, the store's own video language decides the language, and the kind
      // is an ad when a product is named (productId below), else what the page is for (the action resolves them, with the same rule as the card).
      // A story's review is the owner's choice: what the tool's arguments say (the owner asked in words), else the "review my idea" switch of the
      // chat as the owner has it now. With the switch OFF and no word about it, the idea goes straight to the video maker exactly as written
      // (the story is literal). An ad keeps the switch the owner set for ideas in general.
      const choice = await videoChoice(store.id, store.videoLang, { lang: args.language, kind: args.kind, hasProduct: !!productId });
      const reviewNow = choice.kind === "story" && typeof args.review === "boolean" ? args.review : review;
      // An ad made from one of the shop's own posts: the one the model named (it must be one of the connected accounts' latest posts), else, when the
      // ad has no product and no attached picture, the post whose words best match the idea. No post = the video is made as it always was.
      let postId: string | undefined;
      let postAuto = false;
      if (choice.kind !== "story") {
        const left = typeof input.deadline === "number" ? input.deadline - Date.now() - 30_000 : 8_000;
        const found = await resolveVideoPost({
          tenantId,
          idea: stripVoicePhrase(String(args.idea)),
          postId: typeof args.post === "string" ? args.post : null,
          kind: "ad",
          hasProduct: !!productId,
          hasPictures: storyPictures(atts, input.latestAttachmentIds, a.done.pictureName).length > 0,
          budgetMs: Math.max(0, Math.min(8_000, left)),
        });
        if (!found.ok) return { ok: false, error: t.video.errors.postGone };
        if (found.post) {
          postId = found.post.id;
          postAuto = found.auto;
        }
      }
      const r = await createVideoAction(store.id, {
        tier,
        topic: String(args.idea),
        productId,
        voice: "shilan",
        publish: false,
        targets: [],
        review: reviewNow,
        ...(input.aiModel ? { aiModel: input.aiModel } : {}),
        // The chat's turn and the video's script and voice share one 60 s function: the writer is held to the chat's deadline.
        ...(typeof input.deadline === "number" ? { deadline: input.deadline } : {}),
        ...(typeof args.language === "string" ? { lang: args.language } : {}),
        ...(typeof args.kind === "string" ? { kind: args.kind } : {}),
        // Wikimedia Commons photographs of a real story: only an explicit true or false is passed on (left out, they are on).
        ...(typeof args.photos === "boolean" ? { photos: args.photos } : {}),
        // The shape of a story (wide 16:9 for YouTube): only "wide" or "vertical" is passed on; an ad ignores it (the action decides).
        ...(args.format === "wide" || args.format === "vertical" ? { format: args.format } : {}),
        // The pictures the owner attached to this request are a story's photos, before any Wikimedia photograph (an ad has its own reference pictures).
        ...(choice.kind === "story" ? { photoUrls: storyPictures(atts, input.latestAttachmentIds, a.done.pictureName).map((x) => x.url) } : {}),
        ...(postId ? { postId } : {}),
      });
      if (!r.ok) return { ok: false, error: r.error };
      // Which post the ad was really made from, read back from the stored job (never from what was asked).
      const fromPost = r.facts?.post ? a.done.videoFromPost(t.platform[r.facts.post.platform], excerptOf(r.facts.post.text), r.facts.post.picture, postAuto) : "";
      return { ok: true, text: [videoStartedText(t, r, choice.kind === "story", atts, input.latestAttachmentIds), fromPost].filter(Boolean).join("\n"), jobId: r.id };
    }
    case "post_now":
    case "schedule_post": {
      const problem = await postProblem(tenantId, args, atts, conns);
      if (problem) {
        const why = problem.why;
        // The carousel and story refusals are the publish screen's own sentences (one wording for the screen, the chat and the AI apps).
        return { ok: false, error: why === "notConnected" ? a.errors.notConnected(problem.platform) : why === "storyOneMedia" || why === "carouselFbPhotosOnly" ? t.actions.publish[why] : a.errors[why] };
      }
      const targets = args.targets as ("FB" | "IG")[];
      const m = args.media ? att(args.media) : undefined;
      // A carousel: one post with these files in order (the first also stays in `media`, as the publishing core expects).
      const carouselList = carouselFiles(args, atts);
      const asMedia = (x: ChatAttachment) => ({ url: x.url, pathname: x.pathname, type: x.kind === "image" ? ("IMAGE" as const) : ("VIDEO" as const) });
      // The accounts the person chose in the chat (a scheduled post keeps them: the job that publishes it later has no chat to ask).
      const accounts = chosenPostAccounts(targets);
      const lists = await loadAccountLists(tenantId);
      // A 24-hour Story: no caption and no product tag (a story is not a post people comment on); everything else is as a normal post.
      const story = args.surface === "STORY";
      const post = {
        caption: story ? "" : String(args.caption ?? ""),
        targets,
        ...(Array.isArray(carouselList) ? { media: asMedia(carouselList[0]), mediaList: carouselList.map(asMedia) } : m ? { media: asMedia(m) } : {}),
        ...(productId && !story ? { productId } : {}),
        ...(accounts ? { accounts } : {}),
        ...(story ? { surface: "STORY" as const } : {}),
        // One Facebook video: Reel or normal video, and the AI label (G-13). AUTO is the core's own default, so it is not sent.
        ...(!story && targets.includes("FB") && (args.fbVideo === "REEL" || args.fbVideo === "VIDEO") ? { fbVideo: args.fbVideo as "REEL" | "VIDEO" } : {}),
        ...(!story && targets.includes("FB") && args.aiGenerated === true ? { aiGenerated: true } : {}),
      };
      if (tool === "schedule_post") {
        const r = await schedulePublishAction(post, String(args.when));
        if (!r.ok) return { ok: false, error: r.error };
        // The accounts it will post as, by name: never the shop's other accounts.
        const later = targets.map((tg) => ({ platform: platformOf(tg), account: postAccountName(tg, lists, accounts?.[tg]?.[0], undefined, conns) }));
        const names = later.map((x) => (x.account ? `${x.platform} (${x.account})` : x.platform));
        const scheduledText = story ? a.done.scheduledStory : a.done.scheduled;
        return { ok: true, text: `${inZone(scheduledText(String(args.when).replace("T", " ")), currentZone(), t)}\n${names.join("\n")}`, scheduled: { id: r.id, runAt: r.runAt }, posts: later };
      }
      const r = await publishAction(input.igDeadlineMs && targets.includes("IG") ? { ...post, igDeadlineMs: input.igDeadlineMs } : post);
      if (!r.ok) return { ok: false, error: r.error };
      const went = r.results.some((o) => o.ok || o.pending);
      // Each target says the account it really went to and the post's link: the person (and an AI app) must never read an account that was not posted to.
      const posts: PostLine[] = r.results.map((o) => ({
        platform: platformOf(o.target),
        account: o.target === "FB" || o.target === "IG" ? postAccountName(o.target, lists, o.accountId ?? accounts?.[o.target]?.[0], o.accountName, conns) : o.accountName ?? "",
        ok: !!o.ok,
        ...(o.pending && !o.ok ? { pending: true } : {}),
        ...(o.url && (o.ok || o.pending) ? { url: o.url } : {}),
        ...(o.reel ? { reel: true } : {}),
        ...(!o.ok && !o.pending && o.error ? { error: plainReason(o.error, platformOf(o.target)) } : {}),
      }));
      // Still processing (Instagram video) is not "done": the line says so in the publisher's own words, so nobody reports it as live.
      const lines = posts.map((x, i) => {
        const o = r.results[i];
        const mark = o && o.pending && !o.ok ? (o.error || a.done.okMark) : x.ok ? a.done.okMark : x.error ? `${a.done.failMark}. ${x.error}` : a.done.failMark;
        return `${x.account ? `${x.platform} (${x.account})` : x.platform}: ${mark}${x.url ? ` ${x.url}` : ""}`;
      });
      return went ? { ok: true, text: `${story ? a.done.postedStory : a.done.posted}\n${lines.join("\n")}`, posts } : { ok: false, error: `${a.done.postFailed}\n${lines.join("\n")}` };
    }
    case "set_auto_replies": {
      const next = replySwitches(store, { on: !!args.on, where: args.where as ReplyPlace | undefined });
      if (!next) return { ok: false, error: a.errors.commentsAlone };
      const both = !args.where || args.where === "both";
      // Stopping the comments of a rules-only shop switches nothing on: only the comment switch is sent, and it stays rules-only.
      const stays = !!store.rulesOnly && !args.on;
      const r = await saveStoreSettingsAction(store.id, both ? { automationEnabled: next.automationEnabled } : stays && next.automationEnabled ? { commentRepliesOff: next.commentRepliesOff } : next);
      return r.ok ? { ok: true, text: !next.automationEnabled ? a.done.repliesOff : stays ? a.done.repliesRulesOnly : next.commentRepliesOff ? a.done.repliesMessagesOnly : a.done.repliesOn } : { ok: false, error: r.error };
    }
    case "set_autopilot": {
      const r = await saveStoreSettingsAction(store.id, { autoMode: String(args.mode), ...(typeof args.perDay === "number" ? { autoPerDay: args.perDay } : {}) });
      return r.ok ? { ok: true, text: a.done.setting } : { ok: false, error: r.error };
    }
    case "set_shop_options": {
      const r = await saveStoreSettingsAction(store.id, {
        ...(typeof args.likeComments === "boolean" ? { likeComments: args.likeComments } : {}),
        ...(typeof args.autoHideSpam === "boolean" ? { autoHideSpam: args.autoHideSpam } : {}),
        ...(typeof args.aiReplies === "boolean" ? { aiReplies: args.aiReplies } : {}),
        ...(typeof args.expiryDays === "number" ? { expiryDays: args.expiryDays } : {}),
        ...(typeof args.defaultDm === "string" ? { defaultDm: args.defaultDm } : {}),
        ...(typeof args.deliveryFee === "string" ? { deliveryFee: args.deliveryFee } : {}),
        ...(typeof args.deliveryTime === "string" ? { deliveryTime: args.deliveryTime } : {}),
        ...(typeof args.aiBrief === "string" ? { aiBrief: args.aiBrief } : {}),
      });
      return r.ok ? { ok: true, text: a.done.setting } : { ok: false, error: r.error };
    }
    case "add_product": {
      const photos = ((args.photos as string[]) ?? []).map((id) => att(id)).filter((x) => x?.kind === "image").map((x) => x!.url);
      const r = await saveProductAction(store.id, null, {
        name: String(args.name),
        description: String(args.description ?? ""),
        photos,
        // Dinar in Iraq; outside, the shop's own currency, as on the Products screen.
        variants: [{ label: "", price: String(args.price), currency: await shopCurrency(tenantId), inStock: args.inStock !== false }],
      });
      return r.ok ? { ok: true, text: a.done.productAdded } : { ok: false, error: r.error };
    }
    case "archive_product": {
      if (!productId) return { ok: false, error: a.errors.productNotFound };
      const r = await archiveProductAction(store.id, productId);
      return r.ok ? { ok: true, text: a.done.productHidden } : { ok: false, error: r.error };
    }
    case "set_whatsapp_number": {
      const r = await saveWhatsAppAction(String(args.number));
      return r.ok ? { ok: true, text: a.done.numberSaved } : { ok: false, error: r.error };
    }
    case "set_daily_video": {
      if (!adVideoEnabled()) return { ok: false, error: a.errors.featureOff };
      // What the card did not show is left as it was: the mode, the hour, the kind of video and the video language already chosen stay.
      const cur = await db.store.findUnique({ where: { id: store.id }, select: { videoAutoHour: true, videoAutoTier: true, videoAutoMode: true, videoAutoPlan: true } });
      const keepTier = cur?.videoAutoTier === "LITE" || cur?.videoAutoTier === "PRO" ? cur.videoAutoTier : tier;
      const keepHour = typeof cur?.videoAutoHour === "number" ? cur.videoAutoHour : 19;
      // The daily plan, in the owner's own words (the idea exactly as they said it): built on top of the plan already saved, and checked here as the
      // card did, because this runs after Confirm and for the classic screen too: the idea is not cut, YouTube is never chosen for the owner, every
      // platform named is really there, and a daily video that posts by itself has somewhere to post to.
      let plan: ReturnType<typeof parseVideoAutoPlan> = null;
      const saved = parseVideoAutoPlan(cur?.videoAutoPlan);
      if (hasPlanArgs(args)) {
        const dailyArgs = args as DailyArgs;
        if (typeof dailyArgs.idea === "string" && ideaLength(dailyArgs.idea) > PLAN_IDEA_MAX) return { ok: false, error: a.errors.planIdeaLong };
        const fallbackKind = (await videoChoice(store.id, store.videoLang, { kind: dailyArgs.kind, hasProduct: false })).kind;
        const merged = mergeDailyPlan(dailyArgs, saved, fallbackKind);
        if (merged.needs === "youtube") return { ok: false, error: a.errors.youtubeNeeds };
        plan = parseVideoAutoPlan(merged.raw);
        if (!plan) return { ok: false, error: a.errors.badAction };
        if (plan.targets.includes("FB") && !store.fbPageId) return { ok: false, error: a.errors.notConnected("Facebook") };
        if (plan.targets.includes("IG") && !store.igUserId) return { ok: false, error: a.errors.notConnected("Instagram") };
        if (plan.targets.includes("YT") && !conns.YOUTUBE.connected) return { ok: false, error: a.errors.notConnected("YouTube") };
      }
      const after = plan ?? saved;
      // A daily video that posts by itself needs somewhere to post to once it has a plan of its own (without a plan it posts as it always did).
      const modeAfter = typeof args.mode === "string" ? args.mode : cur?.videoAutoMode;
      if (modeAfter === "PUBLISH" && after && after.targets.length === 0) return { ok: false, error: a.errors.planTargets };
      // The mode and the language are saved only when the card showed them: left out (the owner only changed the language or the hour),
      // the daily video stays on or off as it was and the store's video language stays as it is (the action does not touch them).
      const r = await saveVideoAutoAction(store.id, {
        ...(typeof args.mode === "string" ? { mode: args.mode } : {}),
        tier: keepTier,
        hour: typeof args.hour === "number" ? args.hour : keepHour,
        ...(typeof args.language === "string" ? { lang: args.language } : {}),
        ...(plan ? { plan } : {}),
      });
      if (!r.ok) return { ok: false, error: r.error };
      if (!plan) return { ok: true, text: a.done.setting };
      // What the saved plan really does, said once: it follows the owner's own plan, a general idea gets a different real case each day, a story told
      // from memory or about a very recent case waits as a draft, and, while Google's review lasts, YouTube keeps every upload Private.
      const facts = [a.done.setting, a.done.dailyPlan, a.done.dailyCase];
      if (plan.kind === "story" && modeAfter === "PUBLISH") facts.push(a.done.dailyWaits);
      if (plan.targets.includes("YT") && isSoon("youtube_public")) facts.push(t.publish.ytPrivate);
      return { ok: true, text: facts.join("\n") };
    }
    default:
      // A tool that is not on the shop's list.
      return { ok: false, error: a.errors.badAction };
  }
}
