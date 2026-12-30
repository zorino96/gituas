// reply_to_comments: answer MANY comments with ONE card. The person confirms the count, the texts and the first names once; the batch is
// then stored (CommentBatch) and sent in the background by the per-minute clock, paced, with a backoff when Meta says slow down, skipping a
// comment that was already answered, and ONE closing message in the thread with the counts and the reasons (src/lib/comments/batch.ts and
// src/lib/chat/jobs.ts). It is the same two things the single tools do (a public reply, a private message from the Page to the commenter, and
// on Facebook a like), only for a list. The list comes from list_comments (with `post` for a whole post): this tool never picks who is answered
// on its own except through `post`, which means "the comments waiting for a reply on that post" and is pinned to the exact ids the card shows.

import { baghdadDay, takeDaily } from "@/lib/ai/slots";
import { enqueueCommentBatch, partsOf, refundUnsent, runItems, sendsOf, summarise, type BatchItem, type BatchMeter } from "@/lib/comments/batch";
import { BULK_DESCRIPTION, BULK_SCHEMA, REPLY_LIMIT, BATCH_MAX, dedupeItems as dedupe, type BulkArgs as Args, type BulkItemIn as ItemIn } from "@/lib/comments/bulk-args";
import { BULK, bulkMessage } from "@/lib/comments/batch-words";
import { db } from "@/lib/db";
import { ACTIONS_METRIC, mcpMonth, mcpUnlimited } from "@/lib/mcp/limits";
import { PRIVATE_REPLY_MAX_CHARS } from "@/lib/publishers/private-reply";
import { parsePostRef } from "@/lib/publishers/post-comments";
import { ACTIONS_PER_DAY } from "../budget";
import { linkChatJob } from "../jobs";
import { refuseSeveral } from "./one-account";
import { defineWrite, ToolRefusal, type WriteResult } from "../types";
import { readPostComments } from "./reads-live";
import { clip, platformName, refuse } from "./writes-common";
import { onePlatform, platformLine } from "./writes-new";

export { BULK_SCHEMA };

/** A commenter's name that fits the schema's 60 (UTF-16 units, as zod counts them). */
export function fitName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  let n = 59;
  let out = clip(name, n);
  while (out.length > 60 && n > 1) out = clip(name, --n);
  return out || undefined;
}

/** What each comment gets: its own text or the shared one, the private message, the like. `missing` counts comments that would get nothing. */
export function buildItems(items: readonly ItemIn[], a: Pick<Args, "publicText" | "privateText" | "like" | "platform">): { items: BatchItem[]; missing: number } {
  let missing = 0;
  const out = items.map((i): BatchItem => {
    const publicText = i.text ?? a.publicText;
    if (!publicText && !a.privateText) missing++;
    return {
      comment: i.comment,
      ...(i.from ? { author: i.from } : {}),
      ...(publicText ? { publicText } : {}),
      ...(a.privateText ? { privateText: a.privateText } : {}),
      ...(a.like && a.platform === "FB" ? { like: true } : {}),
    };
  });
  return { items: out, missing };
}

export const replyToComments = defineWrite({
  name: "reply_to_comments",
  description: BULK_DESCRIPTION,
  schema: BULK_SCHEMA,
  kinds: ["shop"],
  permission: "engage",
  risk: "outbound",
  textFields: ["publicText", "privateText", "items.*.text"],
  label: (lang) => BULK.label[lang],
  async card(ctx, args) {
    // An AI app reads the comments of every account at once, and a batch goes out from one: with several it says which.
    if (ctx.threadId === "mcp") await refuseSeveral(ctx, args.platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK");
    const { accountName } = await onePlatform(ctx, args.platform);
    if (args.like && args.platform === "IG") refuse("Instagram has no like for comments through its API. Leave like out (it works on Facebook only).");
    if (args.publicText && Array.from(args.publicText).length > REPLY_LIMIT[args.platform]) refuse(`publicText is longer than the ${REPLY_LIMIT[args.platform]} characters ${platformName(args.platform)} allows.`);
    if (args.privateText && Array.from(args.privateText).length > PRIVATE_REPLY_MAX_CHARS[args.platform]) refuse(`privateText is longer than the ${PRIVATE_REPLY_MAX_CHARS[args.platform]} characters ${platformName(args.platform)} allows for a private message.`);
    if (args.items?.some((i) => i.text && Array.from(i.text).length > REPLY_LIMIT[args.platform])) refuse(`An item's text is longer than the ${REPLY_LIMIT[args.platform]} characters ${platformName(args.platform)} allows.`);

    let list: ItemIn[] | undefined = args.items ? dedupe(args.items) : undefined;
    let more = 0;
    let pin: { items: ItemIn[] } | undefined;
    if (!list) {
      if (!args.post) refuse("Give items (the comments, from list_comments) or post (the link of one post).");
      const ref = parsePostRef(args.post);
      if (!ref) refuse("post must be the link of a Facebook or Instagram post, reel or video (or the post's id).");
      if (ref.platform && ref.platform !== args.platform) refuse(`That link is a ${platformName(ref.platform)} link but platform is ${args.platform}.`);
      const read = await readPostComments(ctx.tenantId, Math.min(ctx.deadline, Date.now() + 8_000), args.platform, ref, 500);
      if (!read.ok) refuse(read.reason === "not_found" ? "That post was not found among the connected account's own posts. Check the link." : "Could not read that post's comments right now. Ask the person to try again.");
      // A thread the shop already answered, where the buyer wrote again, is not answered in bulk: it would get the same reply twice.
      const open = read.items.filter((c) => c.state === "unanswered");
      const waiting = open.filter((c) => !c.followUp);
      if (!waiting.length) refuse(open.length ? `That post has no comment waiting for a first reply: every one already has yours. ${open.length} buyer(s) wrote again under it: answer each with reply_to_comment on the comment's id.` : "That post has no comment waiting for a reply.");
      // The pinned list must pass the schema again (`from` is at most 60 UTF-16 units; clip counts characters and adds "…").
      list = waiting.slice(0, BATCH_MAX).map((c) => ({ comment: c.id, from: fitName(c.author) }));
      more = waiting.length - list.length;
      pin = { items: list };
    }
    const built = buildItems(list, args);
    if (built.missing) refuse(`${built.missing} of the comments would get nothing: give publicText and/or privateText, or a text on every item.`);

    const names = list.map((i) => i.from).filter((n): n is string => !!n);
    const own = list.filter((i) => i.text && i.text !== args.publicText);
    const lines = [
      { label: BULK.field.platform[ctx.lang], value: platformLine(ctx, args.platform, accountName) },
      { label: BULK.field.count[ctx.lang], value: String(list.length) },
    ];
    if (names.length) lines.push({ label: BULK.field.people[ctx.lang], value: BULK.names[ctx.lang](names.slice(0, 3).join(", "), list.length - Math.min(3, names.length)) });
    if (args.publicText) lines.push({ label: BULK.field.publicReply[ctx.lang], value: clip(args.publicText, 400) });
    if (own.length) lines.push({ label: BULK.field.other[ctx.lang], value: `${own.length}: ${clip(own[0].text ?? "", 160)}` });
    if (args.privateText) lines.push({ label: BULK.field.privateMessage[ctx.lang], value: clip(args.privateText, 400) });
    if (args.like) lines.push({ label: BULK.field.like[ctx.lang], value: BULK.yes[ctx.lang] });
    lines.push({ label: BULK.field.note[ctx.lang], value: BULK.how[ctx.lang](list.length) + (more > 0 ? ` (+${more})` : "") });
    return { title: BULK.title[ctx.lang], lines, ...(pin ? { pin } : {}) };
  },
  async execute(ctx, args): Promise<WriteResult> {
    const list = args.items ? dedupe(args.items) : [];
    if (!list.length) return { ok: false, text: BULK.stale[ctx.lang] };
    let accountId: string | undefined;
    try {
      accountId = (await onePlatform(ctx, args.platform)).accountId;
    } catch (e) {
      if (e instanceof ToolRefusal) return { ok: false, text: BULK.stale[ctx.lang] };
      throw e;
    }
    const { items } = buildItems(list, args);
    const viaMcp = ctx.threadId === "mcp";
    const sends = sendsOf(items);
    const parts = sends.pub + sends.priv;

    // The day's action fence is counted per send (a public reply or a private message), like the single tools count them. The chat's own
    // Confirm took the first place; /mcp took all of them before it got here. What the fence has no room for is reported, never dropped silently.
    let counted = 0;
    if (viaMcp) counted = parts;
    else if (parts > 1) {
      counted = await takeDaily(ctx.tenantId, ACTIONS_METRIC, parts - 1, ACTIONS_PER_DAY);
      let room = 1 + counted;
      let over = false;
      for (const it of items) {
        const n = (it.publicText ? 1 : 0) + (it.privateText ? 1 : 0);
        if (!over && n <= room) {
          room -= n;
          continue;
        }
        over = true;
        it.result = { ...(it.publicText ? { pub: "daily_limit" as const } : {}), ...(it.privateText ? { priv: "daily_limit" as const } : {}), ...(it.like ? { like: "daily_limit" as const } : {}) };
      }
    }
    const meter: BatchMeter = { day: baghdadDay(), actions: counted };
    if (viaMcp) {
      meter.mcp = true;
      const t = await db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { mcpPlan: true, mcpPaidUntil: true, gituasPlan: true, gituasPaidUntil: true } }).catch(() => null);
      if (!mcpUnlimited(t)) meter.month = mcpMonth();
    }

    // Nothing fits in the day's fence: nothing is queued (the Confirm gives its own place back on a failure).
    if (!items.some((i) => partsOf(i).length > 0)) return { ok: false, text: bulkMessage(summarise(items), ctx.lang).text };

    const queued = await enqueueCommentBatch({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: viaMcp ? null : ctx.threadId, source: viaMcp ? "mcp" : "chat", platform: args.platform, lang: ctx.lang, accountId, items, meter });
    const n = items.filter((i) => partsOf(i).length > 0).length;
    if (queued) {
      if (!viaMcp) await linkChatJob({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: ctx.threadId, kind: "comments", jobId: queued.id, lang: ctx.lang });
      // An AI app has no chat that gets the closing message, so none is promised to it.
      const said = viaMcp ? BULK.queuedMcp(n) : BULK.queued[ctx.lang](n);
      return { ok: true, text: said, data: { queued: n, notQueuedForTheDaysLimit: items.length - n || undefined, batch: queued.id, platform: args.platform } };
    }

    // The queue could not be written (its table is not there yet): what fits in this request is sent now, paced; the rest is reported.
    await runItems(items, { tenantId: ctx.tenantId, platform: args.platform, accountId }, { deadline: ctx.deadline - 2_000 });
    const summary = summarise(items);
    const leftParts = items.reduce((k, i) => k + partsOf(i).length, 0);
    for (const i of items) for (const p of partsOf(i)) (i.result ??= {})[p] = "timeout";
    const sent = summary.publicSent + summary.privateSent + summary.liked;
    // Nothing went out: the caller gives every place back itself (the chat's Confirm its one, /mcp all it took), so they are not given back twice.
    if (!sent) {
      if (!viaMcp) await refundUnsent(ctx.tenantId, meter, items).catch(() => undefined);
      return { ok: false, text: bulkMessage(summarise(items), ctx.lang).text };
    }
    await refundUnsent(ctx.tenantId, meter, items).catch(() => undefined);
    return { ok: true, text: BULK.inline[ctx.lang](summary.answered, leftParts), data: { sent: summary.answered, notSent: leftParts, platform: args.platform } };
  },
});

export const BULK_WRITE_TOOLS = [replyToComments];
