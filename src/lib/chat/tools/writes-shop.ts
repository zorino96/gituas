// The eleven write tools the classic assistant already had, with the same names and arguments (their schemas are
// SCHEMAS of src/lib/assistant/tools.ts). The card says what will happen and refuses what cannot work; the run goes
// through runShopTool, so every check of the old confirm path (connected accounts, several Pages refused unless the person chose one
// in the chat, JPEG for Instagram, product matching, plan limits, the image and video switches) is the one and only copy.

import { postProblem, storyAttachmentsNotUsed, storyPictures, type PostProblem } from "@/app/app/assistant/run-shop-tool";
import { isSoon } from "@/lib/platform/coming-soon";
import { videoChoice } from "@/app/app/video/choice";
import { hasPlanArgs, ideaLength, mergeDailyPlan, PLAN_IDEA_MAX, type DailyArgs } from "@/app/app/video/daily-plan";
import { storyTooShort, wantsWide } from "@/app/app/video/story-form";
import type { Connections } from "@/app/app/data";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { storyFictionAsked } from "@/lib/advideo/lang";
import { ownerFactsOf } from "@/lib/advideo/owner-source";
import { parseVideoAutoPlan, type VideoAutoPlan } from "@/lib/advideo/plan";
import { excerptOf, resolveVideoPost, stripVoicePhrase } from "@/lib/advideo/source-post";
import { imageEnabled } from "@/lib/ai/image";
import { addedWords } from "@/lib/assistant/added-words";
import { plainName } from "@/lib/assistant/ask";
import { CAROUSEL_POST_ARGS, DAILY_VIDEO_RULE, moneyLabels, proposalLines, SCHEMAS, STORY_POST_ARGS, STORY_VIDEO_ARGS, STORY_VIDEO_RULES, VIDEO_HONESTY_RULE, type ToolName } from "@/lib/assistant/tools";
import { defineWrite, type Card, type CardLine, type ToolCtx, type WriteTool } from "@/lib/chat/types";
import { db } from "@/lib/db";
import { feeCurrency, isOutsideShop, shopCurrency } from "@/lib/workspace/outside";
import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { captionProblems, type Target } from "@/lib/merchant/caption";
import { normalizePhone } from "@/lib/merchant/phone";
import { isSkippedTime, localToUtc, scheduleProblem } from "@/lib/merchant/schedule";
import { clockWords, inZone } from "@/lib/time-zone";
import { currentZone } from "@/lib/zone-scope";
import { scopedAccount } from "@/lib/oauth/account-scope";
import { mediaNotInPlanNote } from "@/lib/ai/not-in-plan";
import { parsePrice } from "@/lib/shop/forms";
import { replySwitches } from "@/lib/shop/reply-switches";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { instagramPhrase, pagePhrase } from "./reads-accounts";
import { pageTextsOf } from "./reads-web";
import { chatLangOf } from "../language";
import { withMediaModel } from "../media-choice";
import { TIKTOK_TOOL_NOTE } from "../tiktok-words";
import { attachmentsOf, clip, latestAttachmentIds, pinOf, platformName, refuse, runShop, shopFor } from "./writes-common";
import { ruleShopFor } from "./reads-rules";

/**
 * The shop a setting (automatic replies, the shop's switches and texts) is for, pinned on the card so the change lands there. `hint`: the
 * shop the owner named (its name, @handle, "#2" or id). Without one, a chat whose Facebook Page and Instagram account belong to two
 * different shops is not guessed: the model is told which two, and to pass the one the owner meant (never to send the owner to change the
 * chat's accounts, which is not needed).
 */
const SHOP_ARG =
  "shop: which shop this is for when the workspace has several: its name or @handle, as show_accounts or get_settings name it (for example \"Gituas\"). When the owner names a Page or an account, pass that shop; it works for any shop of the workspace, whatever the chat's own accounts are. Left out, the chat's shop.";

async function settingShopFor(ctx: ToolCtx, hint: unknown) {
  const want = typeof hint === "string" ? hint.trim() : "";
  if (want) {
    const named = await ruleShopFor(ctx, want);
    // The reply switches of that shop, which the rule lookup does not read.
    const sw = await db.store.findUnique({ where: { id: named.store.id }, select: { automationEnabled: true, commentRepliesOff: true, rulesOnly: true } });
    const base = await shopFor(ctx);
    return { ...base, shopName: named.shopName, shopCount: named.shopCount, store: { ...base.store, ...named.store, ...(sw ?? {}) }, pin: { shop: named.store.id } };
  }
  const shop = await shopFor(ctx);
  if (shop.shopCount > 1) {
    const fb = shop.conns.META_FACEBOOK.accountId;
    const ig = shop.conns.META_INSTAGRAM.accountId;
    if (fb && ig) {
      const stores = await db.store.findMany({ where: { tenantId: ctx.tenantId, OR: [{ fbPageId: fb }, { igUserId: ig }] }, select: { id: true, name: true, igUsername: true, fbPageId: true } });
      if (new Set(stores.map((s) => s.id)).size > 1) {
        const label = (s: (typeof stores)[number]) => `"${clip(s.name || (s.igUsername ? `@${s.igUsername}` : s.id), 60)}" (${s.fbPageId === fb ? "its Facebook Page" : "its Instagram account"})`;
        refuse(
          `The chat's Facebook Page and Instagram account belong to two different shops: ${stores.map(label).join(" and ")}. Pass shop with the one the owner means; when the owner named a Page or account (for example "only the Gituas page"), that is the shop, so call this tool again with it now. Do not ask the owner to change the chat's accounts: that is not needed.`,
        );
      }
    }
  }
  // No shop named: the run picks the shop by the same rule as this card, so nothing needs pinning.
  return { ...shop, pin: undefined };
}
import { CARD, LABEL, NEW } from "./writes-words";
import { chooseTier } from "@/lib/ai/meter";
import { EDIT_NOTES, EDIT_WORDS, editCardLines, editDoesSomething, editProblem, type EditArgs, type EditSpec } from "@/lib/videoedit/spec";
import { brandLogoUrl, startVideoEdit } from "@/lib/videoedit/queue";
import { linkChatJob } from "../jobs";

/** The texts of set_shop_options that an empty string clears. The card has to say so: an empty value would otherwise show no line at all. */
const CLEARABLE = ["defaultDm", "aiBrief", "deliveryTime", "deliveryFee"] as const;

/**
 * The card of one of the shop's tools: the app's own title and labels, the exact values, and the shop it is for. A product the model
 * named loosely (a part of the name, or its id) is shown by the name it resolved to, so the person sees what will really be used,
 * and is pinned to the id it resolved to, so Confirm acts on that same product. A text that is cleared is shown as cleared.
 */
function cardOf(
  ctx: ToolCtx,
  tool: ToolName,
  args: object,
  shop: { shopName: string; productId?: string | null; productName?: string | null; conns?: Connections },
  /**
   * make_video: the language, kind and shape the video will really be made in; `latest`: the ids of the files of the owner's latest message
   * (null: unknown, nothing is claimed about attachments); `wideAuto`: Gituas itself set the shape to wide because the owner's words say YouTube.
   */
  video?: { lang: string; kind: string; format: string; latest?: readonly string[] | null; wideAuto?: boolean },
  /** The currency of the price or delivery fee when it is not the dinar (a shop outside Iraq): the labels say so. */
  money = "IQD",
): Card {
  const t = dict(ctx.lang);
  const files = Object.fromEntries(attachmentsOf(ctx).map((x) => [x.id, plainName(x.name) || x.kind]));
  const shown: Record<string, unknown> = shop.productName ? { ...args, product: shop.productName } : { ...args };
  if (tool === "set_shop_options") for (const k of CLEARABLE) if (shown[k] === "") shown[k] = CARD.cleared[ctx.lang];
  // A video always shows the language it will be made in (the one asked, else the shop's video language, else Sorani), and a story says
  // so, shows its shape (vertical 9:16 unless it was asked wide) and shows no product (a story has none). An ad is always vertical and shows no shape.
  if (video) {
    shown.language = video.lang;
    if (video.kind === "story") {
      shown.kind = "story";
      shown.format = video.format;
      delete shown.product;
    } else {
      delete shown.kind;
      delete shown.format;
    }
  }
  const f = t.assistant.fields;
  const fields = moneyLabels(f, money);
  const lines = proposalLines({ tool, args: shown }, { ...fields, when: inZone(t.assistant.fields.when, currentZone(), t) }, { files, shop: shop.shopName });
  if (video?.kind === "story") {
    // Every story is told from a real documented case (the one the idea names, or one Gituas chooses), or, when the idea says fiction, invented
    // and said so (src/lib/advideo/lang.ts storyFictionAsked). The photographs are the free ones from Wikimedia Commons where they are found,
    // unless switched off.
    // When the owner pasted the facts (news reports, a long brief), the story is told from that text and never from an article (owner-source.ts).
    const ownText = ownerFactsOf((args as { idea?: unknown }).idea as string | undefined) !== null;
    const fiction = !ownText && storyFictionAsked((args as { idea?: unknown }).idea as string | undefined);
    const noPhotos = (args as { photos?: unknown }).photos === false;
    const note = ownText ? CARD.videoStoryOwnText : fiction ? CARD.videoStoryFiction : noPhotos ? CARD.videoStoryRealNoPhotos : CARD.videoStoryReal;
    lines.push({ label: NEW.field.note[ctx.lang], value: note[ctx.lang] });
    // The length and the YouTube sentence sit here too, BEFORE Confirm: the owner who asked for 30 seconds or for YouTube reads what is really made.
    lines.push({ label: t.assistant.fields.length, value: fiction ? t.assistant.done.videoLengthFiction : t.assistant.done.videoLengthStory });
    // The pictures the owner attached are the story's own photos (before any Wikimedia photograph, no credit): said before Confirm.
    const own = storyPictures(attachmentsOf(ctx), video.latest ?? null);
    if (own.length) lines.push({ label: CARD.ownPicturesLabel[ctx.lang], value: t.assistant.done.videoOwnPictures(own.length) });
    lines.push({ label: t.assistant.fields.youtube, value: t.assistant.done.videoNotYouTube });
    if (video.wideAuto) lines.push({ label: NEW.field.note[ctx.lang], value: CARD.videoWideAuto[ctx.lang] });
    // What the owner attached to this message and a story cannot use is said FIRST, on the card, before Confirm: never in silence.
    const unused = storyAttachmentsNotUsed(attachmentsOf(ctx), video.latest ?? null);
    const first: CardLine[] = [];
    if (unused.video) first.push({ label: CARD.notUsedLabel[ctx.lang], value: t.assistant.done.videoNotUsedVideo });
    if (unused.picture) first.push({ label: CARD.notUsedLabel[ctx.lang], value: t.assistant.done.videoNotUsedPicture });
    lines.unshift(...first);
  }
  // A post names the Page / Instagram account it goes to, right after "where" (the first line), when the person chose it in the chat.
  if (tool === "post_now" || tool === "schedule_post") lines.splice(1, 0, ...chosenAccountLine(ctx.lang, (args as { targets?: string[] }).targets ?? [], shop.conns));
  return {
    title: (t.assistant.tools as Record<string, string>)[tool] ?? tool,
    lines,
    ...pinOf(args as { product?: unknown }, { productId: shop.productId ?? null }),
  };
}

/**
 * "To: the Facebook Page «X» + the Instagram account @y": the accounts a post will go to, from the connections as the chat sees them
 * (narrowed to the chosen account). Only a platform the person chose an account for gets a name; with one account there is nothing to
 * tell apart, and a platform with several and no choice never reaches a card (postProblem).
 */
function chosenAccountLine(lang: Lang, targets: readonly string[], conns?: Connections): CardLine[] {
  if (!conns) return [];
  const parts: string[] = [];
  const fb = scopedAccount("META_FACEBOOK");
  if (fb && targets.includes("FB") && conns.META_FACEBOOK.connected) parts.push(pagePhrase(lang, clip(conns.META_FACEBOOK.name ?? fb, 60)));
  const ig = scopedAccount("META_INSTAGRAM");
  if (ig && targets.includes("IG") && conns.META_INSTAGRAM.connected) parts.push(instagramPhrase(lang, clip(conns.META_INSTAGRAM.name ?? ig, 60)));
  return parts.length ? [{ label: NEW.field.to[lang], value: parts.join(" + ") }] : [];
}

/** A plan with no AI pictures (or videos) is told first, before the account, the files or the model are asked about. Limits that cannot be read stop nothing. */
async function needInPlan(ctx: ToolCtx, kind: "pictures" | "videos") {
  const limits = await limitsOf(ctx.tenantId).catch(() => null);
  const note = mediaNotInPlanNote(limits, { pictures: kind === "pictures", videos: kind === "videos" });
  if (note) refuse(`${note} Nothing was made. Call get_plan so the Upgrade link is under your answer. Do not ask for an account, a product, a photo or a model for it. Offer what works now: write the caption or the idea as text.`);
}

/** Every id must be a file attached in this chat (and a picture where a picture is needed). The model must never invent one. */
function needFiles(ctx: ToolCtx, ids: readonly string[], what: string, kind: "image" | "video" | "any" = "any") {
  const have = attachmentsOf(ctx);
  for (const id of ids) {
    const f = have.find((x) => x.id === id);
    if (!f) return refuse(`"${id}" is not one of the files attached in this chat. Use an id from the attachment list; never invent one.`);
    if (kind === "image" && f.kind !== "image") return refuse(`"${id}" is a video, but ${what} needs a picture.`);
    if (kind === "video" && f.kind !== "video") return refuse(`"${id}" is a picture, but ${what} needs a video. Say so in one line and offer the nearest thing: edit_picture to change the picture, or make_video to make a short video from pictures.`);
  }
}

const POST_PROBLEM = (p: PostProblem): string => {
  switch (p.why) {
    case "notConnected":
      return `${p.platform} is not connected. The person connects it with the Connect button that show_accounts puts in the chat: call show_accounts now so the button is under your answer, and say in one line to tap it.`;
    case "severalAccounts":
      return "There are several Facebook Pages or Instagram accounts connected, and the person has not chosen which one the chat posts as, so it would have to guess. Call show_accounts: it puts the Choose button in the chat. Say that a choice takes effect from their next message, then post once they have chosen.";
    case "badAction":
      return "The media id is not one of the files attached in this chat. Use an id from the attachment list.";
    case "needJpeg":
      return "Instagram takes only JPEG pictures and the attached picture is not a JPEG. Ask the person for a JPEG file.";
    case "needMediaForStory":
      return "A story needs exactly one attached picture or video. Ask the person to attach it first.";
    case "storyOneMedia":
      return "A story takes exactly one file, so it cannot be a carousel. Post the files together as a normal carousel (surface left out), or choose one file for the story. Ask the person which.";
    case "carouselFbPhotosOnly":
      return "A Facebook post with several files takes pictures only; a video cannot be part of it. Offer to post the video on its own, or the pictures as the carousel (Instagram can take pictures and the video together). Do not drop the video yourself.";
  }
};

/** What post_now and schedule_post share: the post must be whole, fit the platforms, and be possible with the connected accounts. */
async function checkPost(ctx: ToolCtx, args: { caption: string; targets: ("FB" | "IG")[]; media?: string; medias?: string[]; product?: string; when?: string; surface?: "FEED" | "STORY" }) {
  const targets = [...new Set(args.targets)];
  const story = args.surface === "STORY";
  // A carousel (2 to 10 files): its files count as the post's media; the list wins over a single `media`.
  const listed = args.medias && args.medias.length >= 2 ? args.medias : null;
  const hasMedia = !!args.media || !!listed;
  if (story && listed) refuse(POST_PROBLEM({ why: "storyOneMedia" }));
  if (story && !args.media) refuse("A story needs exactly one attached picture or video. Ask the person to attach it first.");
  if (!args.caption && !hasMedia) refuse("A post needs a caption or an attached picture or video.");
  if (targets.includes("IG") && !hasMedia) refuse("Instagram posts need an attached picture or video.");
  needFiles(ctx, listed ?? (args.media ? [args.media] : []), "the post");
  // A story sends no caption, so a long one is harmless.
  const tooLong = story ? undefined : captionProblems(args.caption, targets as Target[])[0];
  if (tooLong) refuse(tooLong.problem === "hashtags" ? "Instagram allows at most 30 hashtags in one caption." : `The caption is too long for ${platformName(tooLong.target as "FB" | "IG")}.`);
  if (args.when !== undefined) {
    const zone = currentZone();
    const problem = scheduleProblem(targets, localToUtc(args.when, zone), new Date(), dict("en").actions.publish, isSkippedTime(args.when, zone));
    if (problem) refuse(`${problem} ${clockWords("(The time is Baghdad time, between 10 minutes and 60 days from now.)", zone)}`);
  }
  const shop = await shopFor(ctx, args.product);
  const problem = await postProblem(ctx.tenantId, args, attachmentsOf(ctx), shop.conns);
  if (problem) refuse(POST_PROBLEM(problem));
  return shop;
}

/**
 * The owner's own recent messages in this thread, oldest first (null when they cannot be read: then nothing can be judged and nothing is refused).
 * The last eight: an owner may name the topic a few messages before saying "yes, make it".
 */
async function ownerMessages(ctx: ToolCtx): Promise<string[] | null> {
  return (await threadTexts(ctx))?.owner ?? null;
}

/**
 * The owner's own messages (as above) and, beside them, the text of the pages the chat read in this thread (read_web_page): a page the owner
 * pointed to counts like facts the owner pasted, so a story's idea may say what the page says. One read of the thread serves both.
 */
async function threadTexts(ctx: ToolCtx): Promise<{ owner: string[]; pages: string } | null> {
  try {
    const { loadMessages } = await import("@/lib/chat/store");
    const rows = await loadMessages(ctx.threadId, { last: 60 });
    const own = rows.filter((r) => r.role === "user").slice(-8).map((r) => r.content);
    return own.length ? { owner: own, pages: pageTextsOf(rows) } : null;
  } catch {
    return null;
  }
}

/** How many of the owner's latest messages decide whether a story is wide: what they just said, not what they said a long time ago. */
const WIDE_LOOKBACK = 3;

const MODES = "mode is OFF, DRAFT (prepares it for the owner to review) or PUBLISH (does it by itself, publicly).";

/** The plan the shop's daily video already has, and the mode it is in (nothing known when the shop cannot be read). */
async function savedDaily(storeId: string): Promise<{ plan: VideoAutoPlan | null; mode: string | null }> {
  try {
    const row = await db.store.findUnique({ where: { id: storeId }, select: { videoAutoMode: true, videoAutoPlan: true } });
    return { plan: parseVideoAutoPlan(row?.videoAutoPlan), mode: typeof row?.videoAutoMode === "string" ? row.videoAutoMode : null };
  } catch {
    return { plan: null, mode: null };
  }
}

const DAILY_IDEA_TOO_LONG = `The daily video's idea can be at most ${PLAN_IDEA_MAX} characters. Tell the owner and ask them to shorten it; never cut or rewrite their words yourself.`;
const DAILY_NEEDS_YOUTUBE =
  "YouTube needs two answers that only the owner can give: who may watch the videos (youtubePrivacy: public, unlisted or private) and whether they are made for kids (youtubeMadeForKids: true or false). The owner has not said them. Ask ONE short question for both, in plain words, then propose again with their answers. Never choose them yourself.";
const DAILY_NEEDS_TARGETS =
  "A daily video that posts by itself needs publishTo: the platforms the owner named (FB, IG, YT). When they named none, use every Facebook Page and Instagram account that is connected (YT only when the owner has said who may watch and whether the videos are made for kids). Do not ask the owner which ones.";

/**
 * The card of set_daily_video. With no plan in the call it is the mode, the hour and the language as before. With a plan (the owner's idea, kind,
 * shape, review, photographs, platforms and YouTube answers) the card shows the WHOLE plan that Confirm will save (what the call carries on top of the
 * plan already saved) and says the plain facts before Confirm: what the daily video will do with the words, which case, what waits as a draft, and
 * that YouTube keeps uploads Private. It refuses what cannot work: an idea too long to keep whole, words the owner never said, a platform that is not
 * connected, a daily video that posts by itself with nowhere to post to, and YouTube without the owner's own two answers.
 */
async function dailyCard(ctx: ToolCtx, args: DailyArgs & { mode?: "OFF" | "DRAFT" | "PUBLISH"; hour?: number; language?: string }): Promise<Card> {
  const t = dict(ctx.lang);
  const shop = await shopFor(ctx);
  const { plan: saved, mode: savedMode } = await savedDaily(shop.store.id);
  if (!hasPlanArgs(args)) {
    // The plan the daily video already has is not changed, but switching it to PUBLISH needs somewhere to post to.
    if (args.mode === "PUBLISH" && saved && saved.targets.length === 0) refuse(DAILY_NEEDS_TARGETS);
    return cardOf(ctx, "set_daily_video", args, shop);
  }
  if (typeof args.idea === "string" && ideaLength(args.idea) > PLAN_IDEA_MAX) refuse(DAILY_IDEA_TOO_LONG);
  const fallbackKind = (await videoChoice(shop.store.id, shop.store.videoLang, { kind: args.kind, hasProduct: false })).kind;
  const kind = args.kind ?? saved?.kind ?? fallbackKind;
  const owner = await ownerMessages(ctx);
  // The idea is the owner's own words: a country, a people, an era or a year the owner never said is the model's addition (as in make_video).
  if (kind === "story" && typeof args.idea === "string" && args.idea.trim() && owner) {
    const added = addedWords(args.idea, owner.join("\n"));
    if (added.length) {
      refuse(`The idea has words the owner did not say: ${added.join(", ")}. The daily video's idea is the owner's own words, exactly as they said them: never add a country, a people, an era, a year, a genre or a name. Remove them and propose again with the owner's words only. Do not ask the owner anything.`);
    }
  }
  // The owner who says YouTube, 16:9, wide or landscape gets a wide story whatever the model remembered; Gituas sets it itself and the card says so.
  let given = args;
  let wideAuto = false;
  const alreadyWide = args.format === undefined && saved?.format === "wide";
  if (kind === "story" && args.format !== "wide" && !alreadyWide && owner && wantsWide(owner.slice(-WIDE_LOOKBACK).join("\n"))) {
    given = { ...args, format: "wide" };
    wideAuto = true;
  }
  const merged = mergeDailyPlan(given, saved, fallbackKind);
  if (merged.needs === "youtube") refuse(DAILY_NEEDS_YOUTUBE);
  const plan = parseVideoAutoPlan(merged.raw);
  if (!plan) refuse("The daily plan could not be read. Propose it again with the owner's own words.");
  if ((args.mode ?? savedMode) === "PUBLISH" && plan.targets.length === 0) refuse(DAILY_NEEDS_TARGETS);
  // Every platform named must be there: this shop's Facebook Page and Instagram account, and the workspace's YouTube channel.
  if (plan.targets.includes("FB") && !shop.store.fbPageId) refuse("This shop has no Facebook Page, so the daily video cannot post there. Do not ask the owner anything: leave FB out and say so in one line.");
  if (plan.targets.includes("IG") && !shop.store.igUserId) refuse("This shop has no Instagram account, so the daily video cannot post there. Do not ask the owner anything: leave IG out and say so in one line.");
  if (plan.targets.includes("YT") && !shop.conns.YOUTUBE.connected) {
    refuse("YouTube is not connected. The person connects it with the Connect button that show_accounts puts in the chat: call show_accounts now so the button is under your answer, and say in one line to tap it; do not leave YT out without saying it.");
  }
  const story = plan.kind === "story";
  const shown: Record<string, unknown> = {
    ...(args.mode !== undefined ? { mode: args.mode } : {}),
    ...(args.hour !== undefined ? { hour: args.hour } : {}),
    ...(args.language ? { language: args.language } : {}),
    idea: plan.brief,
    kind: plan.kind,
    ...(story ? { format: plan.format === "wide" ? "wide" : "vertical", photos: plan.photos } : {}),
    review: plan.review,
    publishTo: plan.targets,
    ...(plan.youtube ? { youtubePrivacy: plan.youtube.privacy, youtubeMadeForKids: plan.youtube.madeForKids } : {}),
  };
  const card = cardOf(ctx, "set_daily_video", shown, shop);
  const note = NEW.field.note[ctx.lang];
  const lines: CardLine[] = [...card.lines];
  if (wideAuto) lines.push({ label: note, value: CARD.videoWideAuto[ctx.lang] });
  if (story) {
    lines.push({ label: t.assistant.fields.length, value: storyFictionAsked(plan.brief) ? t.assistant.done.videoLengthFiction : t.assistant.done.videoLengthStory });
    lines.push({ label: note, value: t.assistant.done.dailyCase });
    if ((args.mode ?? savedMode) === "PUBLISH") lines.push({ label: note, value: t.assistant.done.dailyWaits });
  }
  if (plan.targets.includes("YT") && isSoon("youtube_public")) lines.push({ label: t.assistant.fields.youtube, value: t.publish.ytPrivate });
  // What Confirm saves is what the card shows, even if the saved plan changes meanwhile: the whole plan is stored with the run.
  const pin: Record<string, unknown> = {
    idea: plan.brief,
    kind: plan.kind,
    review: plan.review,
    photos: plan.photos,
    publishTo: plan.targets,
    ...(story ? { format: plan.format === "wide" ? "wide" : "vertical" } : {}),
    ...(plan.youtube ? { youtubePrivacy: plan.youtube.privacy, youtubeMadeForKids: plan.youtube.madeForKids } : {}),
  };
  return { ...card, lines, pin };
}

export const SHOP_WRITE_TOOLS: WriteTool[] = [
  defineWrite({
    name: "make_picture",
    description:
      "Make a NEW AI picture for a post or an ad (to change a picture the owner attached, use edit_picture instead). idea: what the picture should show, in the owner's words. shape: \"square\" (default) or \"portrait\" (4:5). " +
      "references: ids of attached pictures to follow, for example [\"a1\"] (only ids from the attachment list). product: the exact name, or the id from list_products, of the product it shows, if any. If the product is not in list_products yet, call research_product first (it learns the product from the shop's post or picture and the web and saves it without a price), then use the saved product. " +
      "It uses one of the shop's AI pictures and takes up to a minute; the finished picture is added to the chat's attachments so it can be posted next. " +
      "model: pass it ONLY when the owner named a picture model in their request (for example \"nano banana\"): the name the owner used or its OpenRouter id, else leave it out. When no model is chosen yet the tool itself asks the owner which model to make it with (quick-reply buttons with the prices appear under your message), so never ask that question yourself in words: say one short line and wait for the tap.",
    schema: SCHEMAS.make_picture,
    kinds: ["shop"],
    permission: "publish",
    risk: "money",
    long: true,
    textFields: ["idea"],
    label: (lang) => LABEL.make_picture[lang],
    async card(ctx, args) {
      if (!imageEnabled()) refuse("The picture maker is not set up on this server yet (it needs an OpenRouter or OpenAI key, which the app's owner adds). Say that in one line and do the nearest useful thing now: write the picture idea as a clear brief the owner can use, or offer to try again once it is set up.");
      await needInPlan(ctx, "pictures");
      needFiles(ctx, args.references, "a reference", "image");
      const shop = await shopFor(ctx, args.product);
      // Which model makes it: the one the owner named or chose before, else the card asks (cheapest first, with prices). See ../media-choice.ts.
      return withMediaModel(ctx, "picture", args, cardOf(ctx, "make_picture", args, shop), await chatLangOf(ctx));
    },
    execute: (ctx, args) => runShop(ctx, "make_picture", args),
  }),
  defineWrite({
    name: "edit_picture",
    description:
      "Change a picture the owner attached (this EDITS it; make_picture makes a new one): translate the text on it, remove or replace the background, recolour, add a logo or words, remove an object, extend or crop. Use it whenever the owner attaches a picture and wants it changed. " +
      "source: the id of the attached picture (only ids from the attachment list). instruction: what to change, in the owner's words; everything else on the picture stays as it is. " +
      "texts: when words must appear on the picture (a translation, a new label), first read the picture yourself, work out the exact new words (Sorani Kurdish, Arabic, English, any language; written right to left when Arabic script), and pass each as {from: the old text, when known, to: the exact new words}. Never leave the translating to the picture maker, and never put a phone number or a link there that the owner did not give. " +
      "extra: ids of a logo or a second attached picture to use in the edit. It takes one of the shop's AI pictures, like a new picture, and up to a minute; the finished picture is added to the chat's attachments so it can be posted next. " +
      "model: only when the owner named a picture model in their request; else leave it out (when none is chosen yet the tool itself asks with buttons under your message, so never ask that in words).",
    schema: SCHEMAS.edit_picture,
    kinds: ["shop"],
    permission: "publish",
    risk: "money",
    long: true,
    label: (lang) => LABEL.edit_picture[lang],
    async card(ctx, args) {
      if (!imageEnabled()) refuse("The picture maker is not set up on this server yet (it needs an OpenRouter or OpenAI key, which the app's owner adds). Say that in one line, and do the nearest useful thing now: write the exact new words for the picture (for example the translation) so the owner can add them, or offer the edit again once it is set up.");
      await needInPlan(ctx, "pictures");
      needFiles(ctx, [args.source, ...args.extra], "an edit", "image");
      const shop = await shopFor(ctx);
      return withMediaModel(ctx, "picture", args, cardOf(ctx, "edit_picture", args, shop), await chatLangOf(ctx), { edit: true });
    },
    execute: (ctx, args) => runShop(ctx, "edit_picture", args),
  }),
  defineWrite({
    name: "edit_video",
    description:
      "Edit the owner's OWN attached videos (this is not make_video, which makes a new AI video): cut a part or the start or end, cut a part out of the middle, join several videos, make it vertical 9:16 / square 1:1 / wide 16:9, speed it up or slow it down, mute it, add music, put words on it, add the shop's logo, burn subtitles. Use it whenever the owner attaches a video and wants anything done to it. " +
      "clips: the attached videos in the order they play, each {id, from?, to?} with from and to in SECONDS of that video (omit both for the whole video). To cut a part out of the middle, list the same id twice: {id, to: 10} then {id, from: 20}. " +
      "shape: vertical, square or wide; fit \"crop\" (default when a shape is given: fills the frame) or \"blur\" (keeps everything on a blurred background). speed: 0.25 to 4. mute: true removes the video's own sound. music: ambient, lofi or drive, a generated bed (with mute: true it replaces the sound; without it, it plays quietly under it). The owner's own audio files cannot be used. " +
      "text: [{text, at: top|middle|bottom, from?, to?}], up to 4, shown as written (Sorani, Arabic, any language, right to left when needed). logo: a corner (top-left, top-right, bottom-left, bottom-right) puts the shop's logo from its Brand tab there; logoFile: an attached picture to use instead. " +
      "subtitles: true writes what is said in the video as subtitles in the language spoken (this is the only part that uses the AI allowance); translateTo \"ckb\", \"ar\" or \"en\" also translates them. " +
      "Everything else is free inside the plan. It runs in the background (a minute or two for a short video, up to five minutes of video); the finished video is added to this chat as an attachment so it can be posted next, and nothing is posted by this tool. Do what the owner said with these options, in one call; if a detail is missing (a time, a corner), choose a sensible default and say which in one line. Never answer that a video cannot be edited.",
    schema: SCHEMAS.edit_video,
    kinds: ["shop"],
    permission: "publish",
    risk: "money",
    long: true,
    // Words burned into the owner's video get the same clean-up as a caption: a link or phone number the owner never typed is dropped.
    textFields: ["text.*.text"],
    label: (lang) => LABEL.edit_video[lang],
    async card(ctx, args) {
      const a = args as EditArgs;
      const bad = editProblem(a);
      if (bad) refuse(bad);
      if (!editDoesSomething(a)) refuse("Nothing is asked of the video yet. Ask the owner in one line what to do with it (cut, join, resize, speed, music, words, logo, subtitles), or offer the likely one.");
      needFiles(ctx, a.clips.map((c) => c.id), "an edit", "video");
      if (a.logoFile) needFiles(ctx, [a.logoFile], "a logo", "image");
      const lang = await chatLangOf(ctx);
      // What is asked but cannot be done is left out and SAID on the card (never a refusal): no saved logo, no AI allowance left for subtitles.
      const pin: Record<string, unknown> = {};
      const notes: CardLine[] = [];
      if (a.logo && !a.logoFile && !(await brandLogoUrl(ctx.tenantId))) {
        pin.logo = undefined;
        notes.push({ label: NEW.field.note[lang], value: EDIT_NOTES.noLogo[lang] });
      }
      const subtitlesAllowed = !a.subtitles || (await chooseTier({ scope: ctx.tenantId, essential: true }, "haiku").catch(() => null)) !== null;
      if (a.subtitles && !subtitlesAllowed) {
        pin.subtitles = false;
        pin.translateTo = undefined;
        notes.push({ label: NEW.field.note[lang], value: EDIT_NOTES.noSubtitles[lang] });
      }
      const files = Object.fromEntries(attachmentsOf(ctx).map((x) => [x.id, plainName(x.name) || x.kind]));
      const shown = { ...a, ...pin } as EditArgs;
      const lines = [...editCardLines(shown, lang, { files, logoFromBrand: !shown.logoFile, subtitlesAllowed }), ...notes];
      return { title: (dict(lang).assistant.tools as Record<string, string>).edit_video, lines, ...(Object.keys(pin).length ? { pin } : {}) };
    },
    async execute(ctx, args) {
      const a = args as EditArgs;
      const lang = await chatLangOf(ctx);
      const have = attachmentsOf(ctx);
      const clips: EditSpec["clips"] = [];
      for (const c of a.clips) {
        const f = have.find((x) => x.id === c.id);
        if (f?.kind !== "video") return { ok: false, text: `"${c.id}" is not a video attached in this chat. Use an id from the attachment list.` };
        clips.push({ url: f.url, ...(c.from !== undefined ? { from: c.from } : {}), ...(c.to !== undefined ? { to: c.to } : {}) });
      }
      let logo: EditSpec["logo"];
      if (a.logo) {
        const own = a.logoFile ? have.find((x) => x.id === a.logoFile && x.kind === "image")?.url : await brandLogoUrl(ctx.tenantId);
        if (own) logo = { corner: a.logo, url: own };
      }
      const spec: EditSpec = {
        clips,
        ...(a.shape ? { shape: a.shape, fit: a.fit ?? "crop" } : a.fit ? { fit: a.fit } : {}),
        ...(a.speed !== undefined && a.speed !== 1 ? { speed: a.speed } : {}),
        ...(a.mute ? { mute: true } : {}),
        ...(a.music ? { music: a.music } : {}),
        text: a.text,
        ...(logo ? { logo } : {}),
        ...(a.subtitles ? { subtitles: true, ...(a.translateTo ? { translateTo: a.translateTo } : {}) } : {}),
      };
      const started = await startVideoEdit({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: ctx.threadId, lang, spec });
      if (!started.ok) return { ok: false, text: EDIT_WORDS.busy[lang] };
      // The thread now waits for this job and gets the finished video as an attachment and one message (src/lib/chat/jobs.ts).
      await linkChatJob({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: ctx.threadId, kind: "videoedit", jobId: started.id, lang });
      return { ok: true, text: EDIT_WORDS.queued[lang], jobId: started.id };
    },
  }),
  defineWrite({
    name: "make_video",
    description:
      "Start a short AI video for the shop: an ad of about 35 seconds or a story of about 60 to 70 seconds (a story aims for about 30 seconds when its idea asks for a short video, with no promise). idea: what the video is about, in the owner's own words (up to 1200 characters, or up to 6000 when the owner pasted the facts; an ad's idea is cut to 300). The idea names the product or the subject ONLY: delivery words such as \"with voice\" or \"بە دەنگەوە\" are NOT part of it (every video has a voice; a trailing voice phrase is cut from an ad's idea). " +
      "When the owner talks about a product that is not in list_products, call research_product FIRST (it identifies the product from the shop's own post or a picture, learns it on the web and saves it without a price), then pass the saved product as product. Ask the owner only for what research_product says is missing (price, phone number, city or delivery area). " +
      "post: the id of one of the shop's OWN Facebook or Instagram posts (the id that list_facebook_posts or get_post_insights gives; it must be one of the connected accounts' latest posts). When the owner says \"this product\" and it is not in list_products (the catalog is empty or has no such product), find the post that shows it (list_facebook_posts, get_post_insights) and pass its id as post: the post's text is then the product's facts for the script and its picture is a scene photograph, so the video is about the REAL product and not an invention. An ad only. If you forget it, Gituas itself looks at the latest posts of an ad that has no product and no attached picture and uses the post that best matches the idea, if any. " +
      "The video language is the owner's choice: language is \"ckb\" (Sorani Kurdish), \"ar\" (Arabic) or \"en\" (English), and the whole video follows it (script, on-screen text, voice, layout, post text). " +
      "Pass language only when the owner explicitly names the video language (for example \"in English\"); the language of their chat message or of their idea says nothing about it, so otherwise leave it out and the shop's own video language is used (get_settings, area video, dailyVideo.videoLanguage; Sorani when none is saved). Never write the language into the idea (no \"only in Kurdish\" or \"in English\"). " +
      "kind: \"ad\" promotes the brand or a product (product: the exact name, or the id from list_products, of the product it features, if any); \"story\" is a story or content video (for example a mystery or a history story for a story channel): it needs no product, price, delivery line or phone number. " +
      `${STORY_VIDEO_ARGS} ` +
      "Leave kind out and a video of a product you name (product) is an ad; with no product it follows what the page is for (a page that grows or earns from its content gets a story, the others an ad). A longer documentary is made as the nearest short story now (say in one line what is coming), and a one-off video is not posted to YouTube from here yet: give the nearest thing at once (download it from the Video screen and add it in Publish or YouTube Studio, or set a daily video plan that posts to YouTube by itself). Act first: a generic idea (a genre, a wish, a style) is enough for a story, so propose the video at once and never ask the owner to name a case, a country or an era. " +
      "model: pass it ONLY when the owner named the model that writes the video in their request (for example \"with Opus\", \"with DeepSeek\"): the name the owner used or a catalog id such as anthropic/claude-opus-5.5 or deepseek/deepseek-v4.1-flash, or \"standard\" for the standard Claude Haiku; else leave it out. When no model is chosen yet the tool itself asks the owner which model to make it with (quick-reply buttons with the prices appear under your message), so never ask that question yourself in words: say one short line and wait for the tap. " +
      "It is made in the background and takes a few minutes; this tool does not post it. The card shows the language and shape it will really use, and what the owner attached that is not used; the result lists the shape, the language and the photographs as they really are: report exactly that. " + `${STORY_VIDEO_RULES} ${VIDEO_HONESTY_RULE}`,
    schema: SCHEMAS.make_video,
    kinds: ["shop"],
    permission: "publish",
    risk: "money",
    textFields: ["idea"],
    label: (lang) => LABEL.make_video[lang],
    async card(ctx, args) {
      if (!adVideoEnabled()) refuse("The video maker is not set up on this server yet (the app's owner has to turn it on). Say that in one line and do the nearest useful thing now: write the script and the on-screen words as text the owner can use, or make a picture post with the idea; offer the video again once it is set up.");
      await needInPlan(ctx, "videos");
      const shop = await shopFor(ctx, args.product);
      // The same rule as the action that runs it: an explicit kind, else an ad when a product was named, else what the page is for.
      const choice = await videoChoice(shop.store.id, shop.store.videoLang, { lang: args.language, kind: args.kind, hasProduct: !!shop.productId });
      if (choice.kind === "story" && args.post) refuse("post is for ads only: a story is told from the owner's idea (or the text they pasted), never from a post. Leave post out and propose the story again, or, if the owner wants an ad about that product, make it an ad (kind \"ad\") in the same turn.");
      if (choice.kind === "story" && storyTooShort(args.idea)) refuse("A story needs the owner's idea in a few plain words (the kind of story, or a case or event): use what the owner said. Do not ask them to name a case: Gituas chooses a real one when none is named.");
      // Only a story can be wide (16:9 for YouTube); an ad is always vertical. Say so plainly rather than make something else.
      if (choice.kind !== "story" && args.format === "wide") refuse("An ad is made vertical (9:16); only a story can be wide (16:9, for YouTube). Do the nearest useful thing now: propose the vertical ad (or, if the owner wants a story, a wide story) in the same turn and say in one line which one it is.");
      let wide = choice.kind === "story" && args.format === "wide";
      let wideAuto = false;
      if (choice.kind === "story") {
        const texts = await threadTexts(ctx);
        const owner = texts?.owner ?? null;
        // The idea is the owner's own words: a country, a people, an era or a year that the owner never said (here, in this thread, or on a page they pointed to) is the model's addition.
        const added = texts ? addedWords(args.idea, [...texts.owner, texts.pages].join("\n")) : [];
        if (added.length) {
          refuse(`The idea has words the owner did not say: ${added.join(", ")}. A story's idea is the owner's own words, exactly as they said them: never add a country, a people, an era, a year, a genre or a name. Remove them and propose again with the owner's words only. Do not ask the owner anything.`);
        }
        // The owner who says YouTube, 16:9, wide or landscape gets a wide story whatever the model remembered: Gituas sets it itself and the card says so.
        if (!wide && owner && wantsWide(owner.slice(-WIDE_LOOKBACK).join("\n"))) {
          wide = true;
          wideAuto = true;
        }
      }
      // An ad's idea is the product or subject only (a trailing "with voice" is cut). The ad is made from one of the shop's own posts when the model named
      // one (it must be a post of the connected accounts), or, with no product and no attached picture, when a latest post matches the idea: the card shows
      // it and pins it, so Confirm uses the same post. A read that fails or runs out of time is no post (the video is made as it always was).
      const idea = choice.kind === "story" ? args.idea : stripVoicePhrase(args.idea);
      let post: { id: string; platform: "FB" | "IG"; caption: string; auto: boolean } | null = null;
      if (choice.kind !== "story") {
        const found = await resolveVideoPost({
          tenantId: ctx.tenantId,
          idea,
          postId: args.post ?? null,
          kind: "ad",
          hasProduct: !!shop.productId,
          hasPictures: storyPictures(attachmentsOf(ctx), await latestAttachmentIds(ctx)).length > 0,
          budgetMs: Math.max(0, Math.min(8_000, ctx.deadline - Date.now() - 30_000)),
        });
        if (!found.ok) {
          refuse(
            found.reason === "unreadable"
              ? `The post "${args.post}" could not be checked right now (Facebook or Instagram did not answer). Say so in one line and offer to try again; do not make the video from another post.`
              : `"${args.post}" is not one of the latest posts of the connected Facebook Page or Instagram account. Use an id from list_facebook_posts or get_post_insights (or leave post out).`,
          );
        }
        if (found.post) post = { id: found.post.id, platform: found.post.platform, caption: found.post.caption, auto: found.auto };
      }
      // The card is in the language the owner writes to the chat in (the notices about their pictures and the story are read before Confirm).
      const lang = await chatLangOf(ctx);
      const card = cardOf(lang === ctx.lang ? ctx : { ...ctx, lang }, "make_video", { ...args, idea }, shop, {
        lang: choice.lang,
        kind: choice.kind,
        format: wide ? "wide" : "vertical",
        latest: choice.kind === "story" ? await latestAttachmentIds(ctx) : null,
        wideAuto,
      });
      // What Confirm runs is what the card shows: the shape Gituas set is stored with the run.
      let shaped: Card = wideAuto ? { ...card, pin: { ...card.pin, format: "wide" } } : card;
      if (idea !== args.idea) shaped = { ...shaped, pin: { ...shaped.pin, idea } };
      if (post) {
        const where = dict(lang).platform[post.platform];
        const note = `${where} · «${excerptOf(post.caption || post.id)}»${post.auto ? ` (${CARD.videoPostAuto[lang]})` : ""}`;
        shaped = { ...shaped, lines: [...shaped.lines, { label: CARD.videoPostLabel[lang], value: note }], pin: { ...shaped.pin, post: post.id } };
      }
      // Which model writes the video: the one the owner named or chose before, else the card asks (cheapest first, with prices). See ../media-choice.ts.
      return withMediaModel(ctx, "video", args, shaped, lang);
    },
    execute: (ctx, args) => runShop(ctx, "make_video", args),
  }),
  defineWrite({
    name: "post_now",
    description:
      "Publish a post right now to Facebook and/or Instagram. caption: the post text (it may be empty only when a file is attached). targets: [\"FB\"], [\"IG\"] or both; Instagram needs a picture (JPEG) or a video. " +
      "media: the id of one attached file, for example \"a1\". product: the exact name, or the id from list_products, of the product the post is about. If the product is not in list_products yet, call research_product first (it learns the product from the shop's post or picture and the web and saves it without a price), then use the saved product. " +
      "Refused when a platform is not connected, or when there are several Pages or Instagram accounts and the person has not chosen one in the chat (show_accounts lets them choose). It posts as the account they chose and the answer names it. " +
      `${TIKTOK_TOOL_NOTE} ` +
      `${CAROUSEL_POST_ARGS} ` +
      `surface: ${STORY_POST_ARGS}`,
    schema: SCHEMAS.post_now,
    kinds: ["shop"],
    permission: "publish",
    risk: "public",
    textFields: ["caption"],
    label: (lang) => LABEL.post_now[lang],
    async card(ctx, args) {
      return cardOf(ctx, "post_now", args, await checkPost(ctx, args));
    },
    execute: (ctx, args) => runShop(ctx, "post_now", args),
  }),
  defineWrite({
    name: "schedule_post",
    description:
      "Publish a post to Facebook and/or Instagram at a later time. Same arguments as post_now, plus when: Baghdad wall-clock time as YYYY-MM-DDTHH:mm, from 10 minutes to 60 days from now. " +
      "Work out the date from the current Baghdad time in the account snapshot; never guess it. " +
      `${TIKTOK_TOOL_NOTE} ` +
      `${CAROUSEL_POST_ARGS} ` +
      `surface: ${STORY_POST_ARGS}`,
    schema: SCHEMAS.schedule_post,
    kinds: ["shop"],
    permission: "publish",
    risk: "public",
    textFields: ["caption"],
    label: (lang) => LABEL.schedule_post[lang],
    async card(ctx, args) {
      return cardOf(ctx, "schedule_post", args, await checkPost(ctx, args));
    },
    execute: (ctx, args) => runShop(ctx, "schedule_post", args),
  }),
  defineWrite({
    name: "set_auto_replies",
    description:
      "Switch the shop's automatic replies on (on: true) or off (on: false). where: \"comments\", \"messages\" or \"both\" (left out = both). When the owner names only comments, pass where \"comments\": comments then get no automatic reply, private reply, like or hiding, and messages are still answered. " +
      "Messages cannot be stopped while comments go on: say so in one line and offer to stop both, or only the comments. {on: true, where: \"messages\"} turns the replies on for messages and leaves comments as they are (unanswered when everything was off). " +
      `${SHOP_ARG}`,
    schema: SCHEMAS.set_auto_replies,
    kinds: ["shop"],
    permission: "configure",
    // Switching them on makes the shop answer buyers by itself from then on, unwatched.
    risk: "standing",
    riskFor: (args) => (args.on ? "standing" : "low"),
    label: (lang) => LABEL.setting[lang],
    async card(ctx, args) {
      const shop = await settingShopFor(ctx, args.shop);
      const next = replySwitches(shop.store, args);
      if (!next) return refuse("Not possible: the automatic replies cannot answer comments while messages are not answered. Nothing was changed. Say that in one line and offer the two things that work: stop only the comments (where \"comments\", on false), or switch both (leave where out).");
      const card = { ...cardOf(ctx, "set_auto_replies", args, shop), pin: shop.pin };
      // Switching on ends "only your rules answer" for comments and messages alike, also when one place was named.
      const ends = !!shop.store.rulesOnly && args.on && !next.commentRepliesOff;
      if (!ends && (!args.where || args.where === "both")) return card;
      // One place only: the line says what is answered afterwards, not just "on: no".
      const a = dict(ctx.lang).automation;
      const value = !next.automationEnabled ? a.switchOff : ends ? a.switchNotOnlyRules : shop.store.rulesOnly && !args.on ? dict(ctx.lang).assistant.done.repliesRulesOnly : next.commentRepliesOff ? a.switchMessagesOnly : a.switchOn;
      return { ...card, lines: [{ label: a.switchLabel, value }, ...card.lines.slice(1)] };
    },
    execute: (ctx, args) => runShop(ctx, "set_auto_replies", args),
  }),
  defineWrite({
    name: "set_autopilot",
    description: `Set the automatic posts. ${MODES} perDay: 1 to 3 posts a day (optional).`,
    schema: SCHEMAS.set_autopilot,
    kinds: ["shop"],
    permission: "configure",
    risk: "standing",
    riskFor: (args) => (args.mode === "PUBLISH" ? "standing" : "low"),
    label: (lang) => LABEL.setting[lang],
    async card(ctx, args) {
      const shop = await shopFor(ctx);
      return cardOf(ctx, "set_autopilot", args, shop);
    },
    execute: (ctx, args) => runShop(ctx, "set_autopilot", args),
  }),
  defineWrite({
    name: "set_daily_video",
    description:
      `Set the daily AI video. ${MODES} Leave mode out to keep the daily video exactly as it is now (on in its mode, or off) when the owner only changes the language or the hour. hour: 0 to 23, Baghdad time, after which the day's video is made; leave it out to keep the hour already chosen. ` +
      "language: \"ckb\" (Sorani Kurdish), \"ar\" (Arabic) or \"en\" (English), the shop's video language: the daily video, the Video screen's form and make_video use it when they are given no other. Pass it only when the owner explicitly names the video language; the language of their chat message says nothing about it. Leave it out to keep the one already saved. " +
      "With no plan of its own, a page that grows or earns from its content and has described its channel gets a story each day, kept as a draft for the owner to read first; every other page gets an ad. " +
      "THE OWNER'S OWN DAILY PLAN: when the owner says \"every day make me a video like this (and post it)\", save it in one call. idea: the owner's own words, VERBATIM, at most 600 characters (the same words are used every day: a general idea such as a genre or a wish gets a different real case each day; an empty string means no idea of their own). " +
      "kind: \"story\" or \"ad\" (left out: what the page is for). format: \"vertical\" (default) or \"wide\" (16:9; a story only). review: true only when the owner asks Gituas to improve the idea first; left out or false, their words go straight to the video maker exactly as written. photos: false switches the Wikimedia Commons photographs off. " +
      "publishTo: where each day's video is posted by itself, a list of \"FB\", \"IG\", \"YT\" (the platforms the owner names; with none named and mode PUBLISH, every connected Facebook Page and Instagram account); mode PUBLISH needs it, DRAFT only makes the video and keeps it for the owner to read. " +
      "YouTube (YT) needs two answers that only the owner can give: youtubePrivacy (\"public\", \"unlisted\" or \"private\") and youtubeMadeForKids (true or false). When YT is wanted and the owner has not said them, ask ONE short question for both; never choose them. Everything else is act-first: decide it yourself and say it in one line. " +
      "A story told from memory (its Wikipedia article could not be read) or about a very recent case is never posted by itself: it waits as a draft. " + (isSoon("youtube_public") ? "YouTube keeps every upload Private until Google finishes reviewing Gituas. " : "") + `${DAILY_VIDEO_RULE}`,
    schema: SCHEMAS.set_daily_video,
    kinds: ["shop"],
    permission: "configure",
    risk: "standing",
    textFields: ["idea"],
    // DRAFT does not publish, but it makes (and pays for) a video every day without anyone watching: only OFF is small and safe. With no
    // mode the daily video stays as it is (only its hour changes): nothing new starts, so it is small as well.
    // Changing the language or the plan changes what a running daily video makes and posts publicly: it is a card, like switching the video on.
    riskFor: (args) => (args.mode === "OFF" || (args.mode === undefined && !args.language && !hasPlanArgs(args)) ? "low" : "standing"),
    label: (lang) => LABEL.setting[lang],
    async card(ctx, args) {
      if (!adVideoEnabled()) refuse("The video maker is not set up on this server yet (the app's owner has to turn it on), so a daily video cannot start. Say that in one line and do the nearest useful thing now: offer the daily auto posts with pictures, or write the first script as text; offer the daily video again once it is set up.");
      return dailyCard(ctx, args);
    },
    execute: (ctx, args) => runShop(ctx, "set_daily_video", args),
  }),
  defineWrite({
    name: "set_shop_options",
    description:
      "Change the shop's own switches and texts; only the fields you give change. likeComments, autoHideSpam, aiReplies: true or false (aiReplies lets the AI write the replies to buyers). " +
      "expiryDays: 1 to 365, how many days a post keeps getting automatic replies. defaultDm: the default private message sent to a commenter. deliveryFee: digits only, in the shop's currency (IQD for a shop in Iraq; outside Iraq the currency its fees are saved in, else the shop's own). " +
      "deliveryTime: free text such as \"1-2 days\". aiBrief: what the AI should know about the shop and how to talk to buyers, at most 4,000 characters; it replaces the whole text, so to add to it send the present text in full with the addition. " +
      "An empty string (\"\") clears that text or fee, and it is saved as cleared; send it only when the owner asked to remove it, and leave a field out to keep it as it is. " +
      `${SHOP_ARG}`,
    schema: SCHEMAS.set_shop_options,
    kinds: ["shop"],
    permission: "configure",
    risk: "standing",
    textFields: ["defaultDm", "aiBrief", "deliveryTime"],
    riskFor: (args) => {
      // Switching on what answers, hides or likes by itself acts later, unwatched: it is a standing change.
      if (args.aiReplies === true || args.autoHideSpam === true || args.likeComments === true) return "standing";
      // The texts and the delivery terms are what buyers read, whether they are set or cleared.
      if (args.defaultDm !== undefined || args.aiBrief !== undefined || args.deliveryFee !== undefined || args.deliveryTime !== undefined) return "public";
      return "low";
    },
    label: (lang) => LABEL.setting[lang],
    async card(ctx, args) {
      const shop = await settingShopFor(ctx, args.shop);
      let money = "IQD";
      if (args.deliveryFee !== undefined && (await isOutsideShop(ctx.tenantId))) {
        // The same rule as the save: fees of other cities already stored in dinar keep the shop on dinar.
        const stored = await db.store.findUnique({ where: { id: shop.store.id }, select: { deliveryFeeMinor: true, deliveryCurrency: true, deliveryCityFees: true } });
        money = feeCurrency(true, stored ?? {}, { fee: true }, await shopCurrency(ctx.tenantId));
      }
      return { ...cardOf(ctx, "set_shop_options", args, shop, undefined, money), pin: shop.pin };
    },
    execute: (ctx, args) => runShop(ctx, "set_shop_options", args),
  }),
  defineWrite({
    name: "add_product",
    description:
      "Add a new product with one price. name (up to 80 characters), description (optional), price: digits only, in the shop's currency (IQD for a shop in Iraq, the shop's own currency for a shop outside Iraq; give the number the person said, never convert it), inStock (default true), photos: ids of attached pictures, for example [\"a1\"]. " +
      "To change a product that already exists use update_product instead.",
    schema: SCHEMAS.add_product,
    kinds: ["shop"],
    permission: "configure",
    risk: "public",
    textFields: ["name", "description"],
    label: (lang) => LABEL.product[lang],
    async card(ctx, args) {
      needFiles(ctx, args.photos, "a product photo", "image");
      // Only a shop outside Iraq has another currency than the dinar.
      const money = await shopCurrency(ctx.tenantId);
      if (parsePrice(args.price, money, money !== "IQD") === null) refuse(money === "IQD" ? "The price must be a positive whole number of IQD, digits only." : `The price must be a positive amount in ${money}, digits only.`);
      const shop = await shopFor(ctx);
      return cardOf(ctx, "add_product", args, shop, undefined, money);
    },
    execute: (ctx, args) => runShop(ctx, "add_product", args),
  }),
  defineWrite({
    name: "archive_product",
    description:
      "Remove a product from the shop. It leaves the Products screen and the owner cannot bring it back from the app; it can only be added again as a new product, with its price and photos. " +
      "product: the exact product name, or its id from list_products.",
    schema: SCHEMAS.archive_product,
    kinds: ["shop"],
    permission: "configure",
    // Nothing in the app restores it, and the Products screen itself asks "Delete this product?": the chat always asks too.
    risk: "destructive",
    label: (lang) => LABEL.product[lang],
    async card(ctx, args) {
      const shop = await shopFor(ctx, args.product);
      const card = cardOf(ctx, "archive_product", args, shop);
      return { ...card, lines: [...card.lines, { label: NEW.field.note[ctx.lang], value: CARD.archiveNote[ctx.lang] }] };
    },
    execute: (ctx, args) => runShop(ctx, "archive_product", args),
  }),
  defineWrite({
    name: "set_whatsapp_number",
    description: "Save the shop's order-link WhatsApp number (the number buyers are sent to from order links, NOT the WhatsApp inbox: connecting or disconnecting the inbox is done with show_accounts), for example \"07701234567\" or \"+9647701234567\".",
    schema: SCHEMAS.set_whatsapp_number,
    kinds: ["shop"],
    permission: "configure",
    // Buyers are sent to this number: a wrong one sends them to a stranger.
    risk: "standing",
    label: (lang) => LABEL.setting[lang],
    async card(ctx, args) {
      const outside = await isOutsideShop(ctx.tenantId);
      if (!normalizePhone(args.number, { outside }).ok) refuse(outside ? "That is not a valid phone number. Write it with + and the country code, such as +1 555 010 0199." : "That is not a valid phone number. An Iraqi mobile such as 0770 123 4567, or an international number starting with + or 00.");
      const shop = await shopFor(ctx);
      return cardOf(ctx, "set_whatsapp_number", args, shop);
    },
    execute: (ctx, args) => runShop(ctx, "set_whatsapp_number", args),
  }),
];
