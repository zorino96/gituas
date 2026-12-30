// The write tools that are new in the chat. Each one wraps a server action the app's own screens already use (never a second
// copy of its logic): the card looks at the live state and refuses what cannot work, and the run calls the same action.

import { z } from "zod";

import { replyToCommentAction, sendMessageAction, setCommentHiddenAction } from "@/app/app/actions";
import { saveProductAction } from "@/app/app/automation/actions";
import { isOutsideShop, isShopCurrency, shopCurrency } from "@/lib/workspace/outside";
import { findChat, findCommentById, loadAccountLists, loadConnections, loadPosts, type Connections } from "@/app/app/data";
import { scopedAccount } from "@/lib/oauth/account-scope";
import type { ChatMiss } from "@/lib/merchant/types";
import { withinDeadline } from "./reads-shared";
import { kuDateTime } from "@/app/app/format";
import { setOrderStatusAction } from "@/app/app/orders/actions";
import { cancelScheduledAction, updateScheduledAction } from "@/app/app/publish/schedule-actions";
import { SCHEMAS } from "@/lib/assistant/tools";
import { moveChatJob } from "@/lib/chat/jobs";
import { db } from "@/lib/db";
import { ToolRefusal, defineWrite, type ToolCtx, type WriteResult, type WriteTool } from "@/lib/chat/types";
import { dict } from "@/lib/i18n";
import { isOwnBlobUrl, type Target } from "@/lib/merchant/caption";
import { isSkippedTime, localToUtc, scheduleProblem } from "@/lib/merchant/schedule";
import { exponentOf, formatMoney } from "@/lib/shop/money";
import { parsePrice } from "@/lib/shop/forms";
import { clip, inShop, pinOf, platformName, productNotFound, refuse, shopFor } from "./writes-common";
import { CUT_TEXT, looksCut } from "../wrap";

import { whatsappCard, whatsappSend } from "./writes-wa";
import { LABEL, NEW } from "./writes-words";
import { clockWords, inZone } from "@/lib/time-zone";
import { currentZone } from "@/lib/zone-scope";

const platform = z.enum(["FB", "IG"]).describe("FB = Facebook, IG = Instagram");
/** Private messages also go out on WhatsApp (a shop only): comments do not. */
const messagePlatform = z.enum(["FB", "IG", "WA"]).describe("FB = Messenger, IG = Instagram DM, WA = WhatsApp (shops only)");

/** The order statuses of the Order model, in the order the Orders screen lists them. */
const ORDER_STATUSES = ["NEW", "CONFIRMED", "SENT", "DELIVERED", "RETURNED", "CANCELLED"] as const;

/** What the action enforces: a reply is at most 2200 characters on Instagram and 8000 on Facebook. */
const REPLY_LIMIT = { FB: 8000, IG: 2200 } as const;

const SCHEMA = {
  set_order_status: z.object({
    order: z.string().trim().min(1).max(60).describe("The order's id exactly as list_orders or get_order gives it"),
    status: z.enum(ORDER_STATUSES),
  }),
  hide_comment: z.object({
    platform,
    comment: z.string().trim().min(1).max(120).describe("The comment's id exactly as list_comments gives it"),
    hidden: z.boolean().default(true).describe("true = hide it, false = show a hidden comment again"),
  }),
  reply_to_comment: z.object({
    platform,
    comment: z.string().trim().min(1).max(120).describe("The comment's id exactly as list_comments gives it"),
    text: z.string().trim().min(1).max(REPLY_LIMIT.FB).describe("The public reply, as the owner would write it"),
  }),
  send_message: z.object({
    platform: messagePlatform,
    conversation: z.string().trim().min(1).max(200).describe("The conversation's id exactly as list_conversations or get_conversation gives it (with that item's platform)"),
    text: z.string().trim().min(1).max(1000),
    quick_replies: z
      .array(
        z.object({
          title: z.string().trim().min(1).max(40).describe("Button text; Instagram and Messenger show 20 characters at most"),
          payload: z.string().trim().max(1000).optional().describe("What comes back when the buyer taps it; the title when left out"),
        }).meta({ additionalProperties: false }),
      )
      .max(13)
      .optional()
      .describe("Optional tap-to-answer buttons under the message: Messenger and Instagram up to 13, WhatsApp up to 3 (reply buttons)"),
  }),
  cancel_scheduled_post: z.object({
    post: z.string().trim().min(1).max(60).describe("The scheduled post's id exactly as list_scheduled_posts gives it"),
  }),
  update_scheduled_post: z
    .object({
      post: z.string().trim().min(1).max(60).describe("The scheduled post's id exactly as list_scheduled_posts gives it"),
      caption: z.string().trim().min(1).max(2000).optional().describe("The whole new text of the post (it replaces the old one)"),
      when: SCHEMAS.schedule_post.shape.when.describe("The new time, YYYY-MM-DDTHH:mm").optional(),
      media: SCHEMAS.schedule_post.shape.media.describe("The attached file that replaces the old one, for example a1"),
      medias: SCHEMAS.schedule_post.shape.medias.describe("2 to 10 attached files that replace the old ones, in order (a carousel)"),
      aiGenerated: SCHEMAS.schedule_post.shape.aiGenerated.describe("With a new file only: true when it was made with AI"),
    })
    .refine((o) => o.caption !== undefined || o.when !== undefined || o.media !== undefined || o.medias !== undefined, { message: "nothing to change" }),
  update_product: z
    .object({
      product: z.string().trim().min(1).max(120).describe("The product's exact name, or its id from list_products"),
      name: z.string().trim().min(1).max(80).optional(),
      // Never empty: a model must not blank a description by accident. Clearing one is done in the Products screen.
      description: z.string().trim().min(1).max(500).optional(),
      price: z.string().trim().min(1).max(12).regex(/^[0-9٠-٩۰-۹,. ]+$/).optional().describe("Digits only, in the product's own currency"),
      inStock: z.boolean().optional(),
      variant: z.string().trim().min(1).max(40).optional().describe("The size or colour label exactly as list_products shows it, to change only that one (for example inStock: false for size L). Leave it out to change the whole product"),
    })
    .refine((o) => o.name !== undefined || o.description !== undefined || o.price !== undefined || o.inStock !== undefined, { message: "nothing to change" }),
};

/** A run that finds the shop changed since the card (the comment is gone, the 24 hours ended) says so instead of failing loudly. */
async function guarded(ctx: ToolCtx, run: () => Promise<WriteResult>): Promise<WriteResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof ToolRefusal) return { ok: false, text: NEW.stale[ctx.lang] };
    throw e;
  }
}


const fromAction = (r: { ok: true } | { ok: false; error: string }, okText: string): WriteResult => (r.ok ? { ok: true, text: okText } : { ok: false, text: r.error });

/**
 * One platform's connection only, so a lookup reads that platform's comments or messages and not the other's. The account id is
 * passed on to the action so it acts as the account that was looked at (the newest one, as the Comments and Messages screens do).
 * `accountName` is set only when the shop has several accounts on that platform: it is what tells the person which Page the card is for.
 */
export async function onePlatform(ctx: ToolCtx, p: "FB" | "IG") {
  const [conns, lists] = await Promise.all([loadConnections(ctx.tenantId), loadAccountLists(ctx.tenantId).catch(() => null)]);
  const account = p === "FB" ? conns.META_FACEBOOK : conns.META_INSTAGRAM;
  if (!account.connected) return refuse(`${platformName(p)} is not connected. The person connects it with the Connect button that show_accounts puts in the chat: call show_accounts now so the button is under your answer, and say in one line to tap it.`);
  const off = { connected: false } as const;
  const scoped: Connections = { ...conns, META_FACEBOOK: p === "FB" ? conns.META_FACEBOOK : off, META_INSTAGRAM: p === "IG" ? conns.META_INSTAGRAM : off };
  const all = lists ? (p === "FB" ? lists.META_FACEBOOK : lists.META_INSTAGRAM) : [];
  const named = all.find((a) => a.id === account.accountId)?.name;
  const accountName = all.length > 1 ? clip(account.name ?? named ?? account.accountId ?? "", 60) || undefined : undefined;
  return { scoped, accountId: account.accountId, accountName };
}

/** The platform line of a card: "Facebook", or "Facebook · Page name" when the shop has several Pages and the name says which one. */
export const platformLine = (ctx: ToolCtx, p: "FB" | "IG", accountName?: string) => {
  const base = dict(ctx.lang).platform[p];
  return accountName ? `${base} · ${accountName}` : base;
};

/**
 * A comment on the connected account's content: looked for among the latest posts first (the Comments screen's list), then opened by its
 * id, so one on an older or busy post is found too. With several accounts and none chosen, `accountId` is the one that owns it.
 */
export async function findComment(ctx: ToolCtx, p: "FB" | "IG", id: string) {
  const { scoped, accountId, accountName } = await onePlatform(ctx, p);
  const { posts } = await loadPosts(ctx.tenantId, scoped);
  for (const post of posts) {
    for (const comment of post.comments) {
      if (comment.id === id) return { comment, accountId, accountName };
      // A buyer's follow-up under a comment has an id of its own.
      const r = comment.replies.find((x) => x.id === id);
      if (r) return { comment: { ...comment, id, author: r.author, text: r.text, createdAt: r.createdAt, fromUs: r.fromUs, hidden: !!r.hidden, replies: [] }, accountId, accountName };
    }
  }
  const name = platformName(p);
  const live = await withinDeadline(ctx.deadline, () => findCommentById(ctx.tenantId, p, id));
  if (live.ok && live.value.ok) {
    const { comment, account } = live.value;
    return { comment, accountId: account?.id ?? accountId, accountName: account ? clip(account.name, 60) : accountName };
  }
  const miss = live.ok && !live.value.ok ? live.value.miss : "failed";
  if (miss === "slow") return refuse(`${name} asked to slow down (rate limit), so the comment could not be read. Try again in a few minutes.`);
  if (miss === "expired") return refuse(`${name} says its connection is no longer valid: reconnect ${name}, then try again.`);
  if (miss === "refused") return refuse(`${name} did not let this connection read that comment: reconnect ${name} and allow every permission, then try again.`);
  if (miss === "failed") return refuse(`${name} did not answer, so the comment could not be read. Try again in a moment.`);
  return refuse(`Comment "${id}" was not found in the connected ${name} account. Use an id exactly as list_comments gives it.`);
}

/** The account a change to this comment goes out from: with several and none chosen, the one that owns it. */
async function commentAccount(ctx: ToolCtx, p: "FB" | "IG", id: string): Promise<string | undefined> {
  const { accountId, accountName } = await onePlatform(ctx, p);
  if (!accountName || scopedAccount(p === "FB" ? "META_FACEBOOK" : "META_INSTAGRAM")) return accountId;
  return (await findComment(ctx, p, id)).accountId;
}

/** Why a chat asked for by its id could not be had, in words. */
export function chatMissText(ctx: ToolCtx, p: "FB" | "IG", id: string, miss: ChatMiss): string {
  const name = platformName(p);
  if (miss === "slow") return `${name} asked to slow down (rate limit). Try again in a few minutes.`;
  if (miss === "expired") return `${name} says its connection is no longer valid: reconnect ${name}, then try again.`;
  if (miss === "failed") return `${name} did not answer. Try again in a moment.`;
  const older = ctx.threadId === "mcp" ? "; older chats are reached with next_page" : "";
  return `Conversation "${id}" was not found in the connected ${name} account. Use an id exactly as list_conversations gives it${older}.`;
}

/**
 * A conversation the shop may still write to: Meta allows a free message only within 24 hours of the customer's last one. Opened
 * straight by its id; `accountId` is the account the chat belongs to, and the only one that may write to it.
 */
export async function findConversation(ctx: ToolCtx, p: "FB" | "IG", id: string) {
  const { accountId, accountName } = await onePlatform(ctx, p);
  const live = await withinDeadline(ctx.deadline, () => findChat(ctx.tenantId, p, id));
  if (!live.ok) return refuse(chatMissText(ctx, p, id, "failed"));
  const found = live.value;
  if (!found.ok) return refuse(chatMissText(ctx, p, id, found.miss));
  const conv = found.chat;
  if (conv.messages.length && conv.messages.every((m) => m.fromUs)) {
    return refuse(
      "The 24-hour window is treated as closed: none of the latest messages of this chat is the customer's, so Meta would refuse a message. " +
        "Wait until the customer writes again.",
    );
  }
  if (!conv.participantId) return refuse(`This conversation has no recipient the shop can write to.`);
  if (!conv.withinWindow) {
    return refuse(
      "The 24-hour window is closed: Meta allows a free message only within 24 hours of the customer's last message. " +
        "Tell the person to answer another way (for example WhatsApp) or wait until the customer writes again.",
    );
  }
  const other = found.account;
  return { conv, recipient: conv.participantId, accountId: other?.id ?? accountId, accountName: other ? clip(other.name, 60) : accountName };
}

const badPrice = (currency: string) => (currency === "IQD" ? "The price must be a positive whole number of IQD, digits only." : `The price must be a positive amount in ${currency}, digits only.`);

/** A product in the shape the product form saves, read live: what is not changed is passed back exactly as it is. */
async function planProduct(ctx: ToolCtx, args: z.output<typeof SCHEMA.update_product>) {
  const shop = await shopFor(ctx, args.product);
  if (!shop.productId) return refuse(productNotFound(args.product));
  const product = await db.product.findFirst({
    where: { id: shop.productId, active: true, store: { tenantId: ctx.tenantId } },
    select: { id: true, name: true, description: true, photos: true, variants: { orderBy: { position: "asc" }, select: { label: true, amountMinor: true, currency: true, inStock: true } } },
  });
  if (!product) return refuse(productNotFound(args.product));
  // Saving a product replaces all its prices and photos, so only a product the chat can write back whole is touched.
  // A product with NO price line yet (research_product saves one that way: it never invents a price) gets its first price here.
  if (product.variants.length === 0) {
    if (args.price === undefined) return refuse("This product has no price yet (it was added by research_product, which never invents one). Ask the owner for the price and call update_product again with price (and the other fields).");
    const currency = await shopCurrency(ctx.tenantId);
    if (parsePrice(args.price, currency, currency !== "IQD") === null) return refuse(badPrice(currency));
    if (product.photos.length > 5 || !product.photos.every((u) => isOwnBlobUrl(u, ctx.tenantId))) {
      return refuse("This product has photos that this change would not keep as they are. Do the nearest useful thing now; the Products screen is the other way.");
    }
    const first = { label: "", amountMinor: 0, currency, inStock: true };
    const input = {
      name: args.name ?? product.name,
      description: args.description ?? product.description ?? "",
      photos: product.photos,
      variants: [{ label: "", price: args.price, currency, inStock: args.inStock ?? true }],
    };
    const changes = {
      name: args.name !== undefined && args.name !== product.name,
      description: args.description !== undefined && args.description !== (product.description ?? ""),
      price: true,
      inStock: args.inStock === false,
    };
    return { shop, product, variant: first, input, changes, which: null };
  }
  const photosKept = product.photos.length <= 5 && product.photos.every((u) => isOwnBlobUrl(u, ctx.tenantId));
  const photosRefusal = "This product has photos that this change would not keep as they are. Do the nearest useful thing now: change what was asked on the product's other fields if you can, or offer to edit the picture itself with edit_picture; the Products screen is the other way.";
  const labelKey = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
  const several = product.variants.length !== 1;
  // A price given without saying which size or colour is ambiguous on a product with several: the refusal stays for that one case.
  if (several && args.price !== undefined && args.variant === undefined) return refuse("This product has several prices or sizes. Changing it from the chat would not keep them all: say so in one line and point to the Products screen, and offer anything else about the product that you can do now. A price can be set from the chat for one size or colour: call update_product again with variant set to its label exactly as list_products shows it.");
  if (!photosKept) return refuse(photosRefusal);
  let target: number | null = null;
  if (args.variant !== undefined) {
    const at = product.variants.findIndex((x) => labelKey(x.label) === labelKey(args.variant!));
    if (at < 0) return refuse(`This product has no size or colour called "${args.variant}". Its labels are: ${product.variants.map((x) => x.label || "(no label)").join(", ")}. Use one of them exactly.`);
    target = at;
  } else if (!several) target = 0;
  // The variant the card talks about: the one named, the only one, or (a whole-product stock change) all of them as one.
  // For the whole product the "was" is the opposite of what is asked when any size differs from it, so a half sold out product can still be switched fully on or off.
  const wholeStock = args.inStock === undefined ? product.variants.some((x) => x.inStock) : product.variants.some((x) => x.inStock !== args.inStock) ? !args.inStock : args.inStock;
  const view = target !== null ? product.variants[target] : { ...product.variants[0], inStock: wholeStock };
  if (args.price !== undefined) {
    // The new price is in the product's own currency: dinar, or a currency of a shop outside Iraq.
    if (view.currency !== "IQD" && !(isShopCurrency(view.currency) && (await isOutsideShop(ctx.tenantId)))) return refuse(`This product is priced in ${view.currency}, and a price given here is IQD. Tell the person to change it in the Products screen.`);
    if (parsePrice(args.price, view.currency, view.currency !== "IQD") === null) return refuse(badPrice(view.currency));
  }
  const input = {
    name: args.name ?? product.name,
    description: args.description ?? product.description ?? "",
    photos: product.photos,
    variants: product.variants.map((x, i) => {
      const mine = target === null || i === target;
      const exp = exponentOf(x.currency);
      return {
        label: x.label,
        price: mine && args.price !== undefined ? args.price : (x.amountMinor / 10 ** exp).toFixed(exp),
        currency: x.currency,
        inStock: mine && args.inStock !== undefined ? args.inStock : x.inStock,
      };
    }),
  };
  const changes = {
    name: args.name !== undefined && args.name !== product.name,
    description: args.description !== undefined && args.description !== (product.description ?? ""),
    price: args.price !== undefined && parsePrice(args.price, view.currency, view.currency !== "IQD") !== view.amountMinor,
    inStock: args.inStock !== undefined && args.inStock !== view.inStock,
  };
  if (!Object.values(changes).some(Boolean)) return refuse("Nothing would change: the product already has these values.");
  return { shop, product, variant: view, input, changes, which: args.variant !== undefined ? view.label : null };
}

const setOrderStatus = defineWrite({
  name: "set_order_status",
  description:
    "Change an order's status. order: the order's id exactly as list_orders or get_order gives it. status: NEW, CONFIRMED (the shop accepted it), SENT (handed to delivery), DELIVERED, RETURNED or CANCELLED. " +
    "This only records the status in Gituas; it does not message the buyer or the courier.",
  schema: SCHEMA.set_order_status,
  kinds: ["shop"],
  permission: "engage",
  // The action only updates the order row: nothing is sent to the buyer and nothing else is triggered.
  risk: "low",
  label: (lang) => LABEL.order[lang],
  async card(ctx, args) {
    const order = await db.order.findFirst({
      where: { id: args.order, tenantId: ctx.tenantId },
      select: { customerName: true, productName: true, status: true, amountMinor: true, currency: true },
    });
    if (!order) return refuse(`There is no order with id "${args.order}" in this shop. Use an id from list_orders or get_order.`);
    if (order.status === args.status) return refuse(`The order is already ${order.status}.`);
    const status = dict(ctx.lang).orders.status as Record<string, string>;
    const what = [order.customerName, order.productName, order.amountMinor > 0 ? formatMoney(order.amountMinor, order.currency, ctx.lang) : ""].filter(Boolean).join(" · ");
    return {
      title: NEW.title.setOrderStatus[ctx.lang],
      lines: [
        { label: NEW.field.order[ctx.lang], value: clip(what, 140) },
        { label: NEW.field.status[ctx.lang], value: NEW.was[ctx.lang](status[args.status] ?? args.status, status[order.status] ?? order.status) },
      ],
    };
  },
  async execute(ctx, args) {
    const status = dict(ctx.lang).orders.status as Record<string, string>;
    const r = await setOrderStatusAction(args.order, args.status);
    return fromAction(r, NEW.done.orderStatus[ctx.lang](status[args.status] ?? args.status));
  },
});

const hideComment = defineWrite({
  name: "hide_comment",
  description:
    "Hide a comment on one of the account's posts (the shop's), or show a hidden one again (hidden: false). platform: FB or IG. comment: the comment's id exactly as list_comments gives it. " +
    "Hiding is reversible and does not delete the comment.",
  schema: SCHEMA.hide_comment,
  kinds: ["shop"],
  permission: "engage",
  risk: "low",
  label: (lang) => LABEL.comment[lang],
  async card(ctx, args) {
    const { comment, accountName } = await findComment(ctx, args.platform, args.comment);
    if (comment.hidden === args.hidden) return refuse(args.hidden ? "That comment is already hidden." : "That comment is not hidden.");
    return {
      title: (args.hidden ? NEW.title.hideComment : NEW.title.showComment)[ctx.lang],
      lines: [
        { label: NEW.field.platform[ctx.lang], value: platformLine(ctx, args.platform, accountName) },
        { label: NEW.field.comment[ctx.lang], value: clip(`${comment.author}: ${comment.text}`, 220) },
      ],
    };
  },
  execute: async (ctx, args) =>
    guarded(ctx, async () => {
      const accountId = await commentAccount(ctx, args.platform, args.comment);
      const r = await setCommentHiddenAction(args.platform, args.comment, args.hidden, accountId);
      return fromAction(r, (args.hidden ? NEW.done.hidden : NEW.done.shown)[ctx.lang]);
    }),
});

const replyToComment = defineWrite({
  name: "reply_to_comment",
  description:
    "Publicly reply to a comment as the shop. platform: FB or IG. comment: the comment's id exactly as list_comments gives it. " +
    "text: the reply, in the language of the comment, as the owner would write it (up to 2200 characters on Instagram and 8000 on Facebook). Everyone can read it. " +
    "Any run of ten or more digits is taken for a phone number and removed from the text unless the person typed it themselves: write a big amount with a word (1.5 billion IQD), not in full digits.",
  schema: SCHEMA.reply_to_comment,
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text"],
  label: (lang) => LABEL.comment[lang],
  async card(ctx, args) {
    if (Array.from(args.text).length > REPLY_LIMIT[args.platform]) return refuse(`The reply is longer than the ${REPLY_LIMIT[args.platform]} characters ${platformName(args.platform)} allows.`);
    const { comment, accountName } = await findComment(ctx, args.platform, args.comment);
    if (comment.fromUs) return refuse("That comment was written by the shop's own account, not by a customer.");
    const lines = [
      { label: NEW.field.platform[ctx.lang], value: platformLine(ctx, args.platform, accountName) },
      { label: NEW.field.comment[ctx.lang], value: clip(`${comment.author}: ${comment.text}`, 220) },
      { label: NEW.field.reply[ctx.lang], value: args.text },
    ];
    // The person should know before sending a second answer.
    if (comment.replies.some((r) => r.fromUs)) lines.push({ label: NEW.field.note[ctx.lang], value: NEW.alreadyAnswered[ctx.lang] });
    return { title: NEW.title.replyToComment[ctx.lang], lines };
  },
  execute: async (ctx, args) =>
    guarded(ctx, async () => {
      const accountId = await commentAccount(ctx, args.platform, args.comment);
      const r = await replyToCommentAction(args.platform, args.comment, args.text, accountId);
      return fromAction(r, NEW.done.replied[ctx.lang]);
    }),
});

const sendMessage = defineWrite({
  name: "send_message",
  description:
    "Send a private message in an existing conversation, as the shop. platform: FB (Messenger), IG (Instagram DM) or WA (WhatsApp). conversation: the conversation's id exactly as list_conversations or get_conversation gives it, with that item's platform. " +
    "text: up to 1000 characters. Any run of ten or more digits is taken for a phone number and removed from the text unless the person typed it themselves: write a big amount with a word (1.5 billion IQD). " +
    "Meta and WhatsApp allow this only within 24 hours of the customer's last message; outside that window the tool is refused. On WhatsApp this is free text only (outside the 24-hour window a customer who did not write STOP can be written to with an approved template: send_whatsapp_template, in the whatsapp group of more_tools), " +
    "a customer who wrote STOP is never written to, and once it is sent the shop's automatic replies stay out of that chat for good (nothing in the app switches them back on). " +
    "quick_replies (optional): tap-to-answer buttons shown under the message (Messenger and Instagram up to 13, WhatsApp up to 3); a tap reaches the shop as a message from the buyer carrying the button's title.",
  schema: SCHEMA.send_message,
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["text"],
  label: (lang) => LABEL.conversation[lang],
  async card(ctx, args) {
    if (args.platform === "WA") return whatsappCard(ctx, { ...args, buttons: args.quick_replies });
    const { conv, accountName } = await findConversation(ctx, args.platform, args.conversation);
    const last = [...conv.messages].reverse().find((m) => !m.fromUs);
    const lines = [
      { label: NEW.field.platform[ctx.lang], value: platformLine(ctx, args.platform, accountName) },
      { label: NEW.field.to[ctx.lang], value: conv.participantName || dict(ctx.lang).platform[args.platform] },
    ];
    if (last?.text) lines.push({ label: NEW.field.lastMessage[ctx.lang], value: clip(last.text, 200) });
    lines.push({ label: NEW.field.message[ctx.lang], value: args.text });
    if (args.quick_replies?.length) lines.push({ label: NEW.field.buttons[ctx.lang], value: clip(args.quick_replies.map((b) => b.title).join(" | "), 200) });
    return { title: NEW.title.sendMessage[ctx.lang], lines };
  },
  // The window is checked again: a card can wait for its Confirm.
  execute: async (ctx, args) =>
    guarded(ctx, async () => {
      if (args.platform === "WA") return whatsappSend(ctx, { ...args, buttons: args.quick_replies });
      const { recipient, accountId } = await findConversation(ctx, args.platform, args.conversation);
      const r = await (args.quick_replies?.length ? sendMessageAction(args.platform, recipient, args.text, accountId, args.quick_replies) : sendMessageAction(args.platform, recipient, args.text, accountId));
      return fromAction(r, NEW.done.sent[ctx.lang]);
    }),
});

/** Refuses a time a post cannot be kept for, in the words schedule_post uses. */
export function refuseBadTime(targets: readonly Target[], when: string): void {
  const zone = currentZone();
  const problem = scheduleProblem([...targets], localToUtc(when, zone), new Date(), dict("en").actions.publish, isSkippedTime(when, zone));
  if (problem) refuse(`${problem} ${clockWords("(The time is Baghdad time, between 10 minutes and 60 days from now.)", zone)}`);
}

/** A waiting post of this workspace, for the card of a change to it. */
async function pendingPost(ctx: ToolCtx, id: string) {
  const row = await db.scheduledPost.findFirst({ where: { id, tenantId: ctx.tenantId, status: "PENDING" }, select: { runAt: true, input: true } });
  return row ?? refuse(`There is no pending scheduled post with id "${id}" (it may have gone out, failed or been cancelled already). Use an id from list_scheduled_posts.`);
}

const cancelScheduledPost = defineWrite({
  name: "cancel_scheduled_post",
  description:
    "Cancel a post that is scheduled but has not gone out yet. post: the scheduled post's id exactly as list_scheduled_posts gives it. Only pending posts can be cancelled. " +
    "It is done at once, so call it when the owner asks for it (\"publish nothing\", \"only one of them\"), once for each post that must not go out, and say a post will not go out only after the result says it is cancelled. The post can be scheduled again afterwards. To change its text, time or file use update_scheduled_post.",
  schema: SCHEMA.cancel_scheduled_post,
  kinds: ["shop"],
  permission: "publish",
  // The row stays and the post can be scheduled again, while one that waits for a tap goes out in the meantime.
  risk: "low",
  label: (lang) => LABEL.scheduled[lang],
  async card(ctx, args) {
    const row = await pendingPost(ctx, args.post);
    const t = dict(ctx.lang);
    const input = (row.input ?? {}) as { caption?: unknown; targets?: unknown };
    const targets = (Array.isArray(input.targets) ? input.targets : []).map((x) => (t.platform as Record<string, string>)[String(x)] ?? String(x)).join(" + ");
    const lines = [{ label: inZone(t.assistant.fields.when, currentZone(), t), value: kuDateTime(row.runAt.toISOString(), t, currentZone()) }];
    if (targets) lines.push({ label: t.assistant.fields.targets, value: targets });
    if (typeof input.caption === "string" && input.caption) lines.push({ label: t.assistant.fields.caption, value: clip(input.caption, 140) });
    return { title: NEW.title.cancelScheduled[ctx.lang], lines };
  },
  async execute(ctx, args) {

    return fromAction(await cancelScheduledAction(args.post), NEW.done.cancelled[ctx.lang]);
  },
});

const updateScheduledPost = defineWrite({
  name: "update_scheduled_post",
  description:
    "Change a post that is scheduled and has not gone out yet: its text (caption), its time (when) and/or its file (media or medias). It is changed in place, so no second post is made. post: the scheduled post's id exactly as list_scheduled_posts gives it. " +
    "Fields you leave out stay exactly as they are. when: Baghdad wall-clock time as YYYY-MM-DDTHH:mm, from 10 minutes to 60 days from now. media or medias: ids of files attached in this chat, as in schedule_post. " +
    "On a YouTube video the caption is its description. A 24-hour story has no caption. The platforms, the account and a YouTube title cannot be changed here: for those cancel the post (cancel_scheduled_post) and schedule a new one.",
  schema: SCHEMA.update_scheduled_post,
  kinds: ["shop"],
  // As cancelling: what was queued is replaced, which staff may not do.
  permission: "configure",
  risk: "public",
  textFields: ["caption"],
  label: (lang) => LABEL.scheduled[lang],
  async card(ctx, args) {
    const row = await pendingPost(ctx, args.post);
    const t = dict(ctx.lang);
    const f = t.assistant.fields;
    const input = (row.input ?? {}) as { caption?: unknown; targets?: unknown; surface?: unknown };
    const targets = (Array.isArray(input.targets) ? input.targets : []) as Target[];
    if (args.caption !== undefined && input.surface === "STORY") return refuse("That post is a 24-hour story, and a story has no caption. Only its time and its file can be changed.");
    // The list of scheduled posts gives only the first words: writing those back would delete the rest.
    if (args.caption !== undefined && looksCut(args.caption)) return refuse(CUT_TEXT);
    if (args.when !== undefined) refuseBadTime(targets, args.when);
    const files = changedFiles(ctx, args);
    const at = (d: Date) => kuDateTime(d.toISOString(), t, currentZone());
    const lines = [{ label: inZone(f.when, currentZone(), t), value: args.when === undefined ? at(row.runAt) : NEW.was[ctx.lang](at(localToUtc(args.when, currentZone())), at(row.runAt)) }];
    if (targets.length) lines.push({ label: f.targets, value: targets.map((x) => t.platform[x] ?? x).join(" + ") });
    const old = typeof input.caption === "string" ? input.caption : "";
    if (args.caption !== undefined) lines.push({ label: f.caption, value: NEW.was[ctx.lang](args.caption, clip(old, 60) || "—") });
    else if (old) lines.push({ label: f.caption, value: clip(old, 140) });
    if (files.length) lines.push({ label: f.media, value: files.map((x) => x.name || x.id).join(", ") });
    return { title: t.chat.scheduledPost.title, lines };
  },
  execute: (ctx, args) =>
    guarded(ctx, async () => {
      const files = changedFiles(ctx, args).map((x) => ({ url: x.url, pathname: x.pathname, type: x.kind === "image" ? ("IMAGE" as const) : ("VIDEO" as const) }));
      const r = await updateScheduledAction(args.post, {
        ...(args.caption !== undefined ? { caption: args.caption } : {}),
        ...(args.when !== undefined ? { runAtLocal: args.when } : {}),
        ...(files.length ? { media: files[0], ...(files.length > 1 ? { mediaList: files } : {}), ...(args.aiGenerated ? { aiGenerated: true } : {}) } : {}),
      });
      if (!r.ok) return { ok: false, text: r.error };
      // The chat that waits for this post waits until its new time.
      if (args.when !== undefined) await moveChatJob({ tenantId: ctx.tenantId, kind: "scheduled", jobId: args.post, dueAt: new Date(r.runAt) });
      const t = dict(ctx.lang);
      return { ok: true, text: inZone(t.chat.scheduledPost.updated(kuDateTime(r.runAt, t, currentZone())), currentZone(), t) };
    }),
});

/** The attached files a change of a scheduled post names (none when it keeps its own). */
function changedFiles(ctx: ToolCtx, args: { media?: string; medias?: string[] }) {
  return (args.medias ?? (args.media ? [args.media] : [])).map((id) => {
    const file = ctx.attachments.find((x) => x.id === id);
    if (!file || file.kind === "document") return refuse(`"${id}" is not a picture or video attached in this chat. Use an id from the attachment list; never invent one.`);
    return file;
  });
}

const updateProduct = defineWrite({
  name: "update_product",
  description:
    "Change a product that already exists: name, description, price (digits only, in the product's own currency, as list_products shows it; never convert it) and/or inStock. Fields you leave out stay exactly as they are. product: the exact name, or the id from list_products. " +
    "variant: the size or colour label exactly as list_products shows it, to change only that one (inStock: false with variant 'L' marks only size L sold out; a price on a product with several sizes needs variant). " +
    "Without variant, inStock applies to every size and colour of the product (inStock: false marks the whole product sold out). " +
    "A product with no price yet (such as one research_product saved) needs price. It cannot clear a description or change photos; for those the person uses the Products screen.",
  schema: SCHEMA.update_product,
  kinds: ["shop"],
  permission: "configure",
  risk: "public",
  textFields: ["name", "description"],
  label: (lang) => LABEL.product[lang],
  async card(ctx, args) {
    const { shop, product, variant, changes, which } = await planProduct(ctx, args);
    const t = dict(ctx.lang);
    const f = t.assistant.fields;
    const lines = [{ label: f.product, value: which ? `${product.name} (${which})` : product.name }];
    if (changes.name) lines.push({ label: f.name, value: NEW.was[ctx.lang](args.name!, product.name) });
    if (changes.description) lines.push({ label: f.description, value: NEW.was[ctx.lang](clip(args.description!, 140), clip(product.description ?? "", 60) || "—") });
    if (changes.price) lines.push({ label: f.price, value: NEW.was[ctx.lang](formatMoney(parsePrice(args.price!, variant.currency, variant.currency !== "IQD")!, variant.currency, ctx.lang), variant.amountMinor > 0 ? formatMoney(variant.amountMinor, variant.currency, ctx.lang) : "—") });
    if (changes.inStock) lines.push({ label: f.inStock, value: NEW.was[ctx.lang](args.inStock ? f.yes : f.no, variant.inStock ? f.yes : f.no) });
    if (shop.shopName) lines.push({ label: f.shop, value: shop.shopName });
    // Confirm changes the product the card showed, even if a name is changed before the person presses it.
    return { title: NEW.title.updateProduct[ctx.lang], lines, ...pinOf(args, shop) };
  },
  // Read again here: the product is merged with what it is now, not with what it was when the card was made.
  execute: (ctx, args) =>
    guarded(ctx, async () => {
      const { shop, product, input } = await planProduct(ctx, args);
      const r = await saveProductAction(shop.store.id, product.id, input);
      return fromAction(r, inShop(ctx.lang, NEW.done.productUpdated[ctx.lang], shop));
    }),
});

export const NEW_WRITE_TOOLS: WriteTool[] = [setOrderStatus, hideComment, replyToComment, sendMessage, cancelScheduledPost, updateScheduledPost, updateProduct];
