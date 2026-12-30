"use server";

import { isFbVideoFormat } from "@/lib/publishers/reel-rules";
import { auth } from "@/auth";
import { currentActor } from "@/lib/mcp/actor";
import { db } from "@/lib/db";
import { failedParts, lateFailures, partlyPosted, type FailedPart } from "@/lib/merchant/failed-posts";
import type { Prisma } from "@/generated/prisma/client";

import { captionProblems, isJpegPath, isKnownTarget, isOwnBlobUrl, type Target, youtubeOptionProblems, youtubeProblem } from "@/lib/merchant/caption";
import type { PublishInput } from "@/lib/merchant/publish-core";
import { isSkippedTime, localToUtc, scheduleProblem } from "@/lib/merchant/schedule";
import { carouselProblem, mediaOfPost } from "@/lib/merchant/carousel";
import { fileProblems, postProblems, type PostProblem } from "@/lib/merchant/precheck";
import { hasBegun, postOf, type StoredPost } from "@/lib/merchant/scheduled-run";
import { storyProblem, surfaceOf } from "@/lib/merchant/story";
import { dict, getLang, type Dict } from "@/lib/i18n";
import { telegramProblem } from "@/lib/merchant/telegram-rules";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { isTimeZone, zoneOf } from "@/lib/time-zone";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export interface ScheduledRow {
  id: string;
  /** ISO instant. */
  runAt: string;
  /** The caption's first 60 characters. */
  caption: string;
  targets: Target[];
  /** PARTLY = out somewhere and failed somewhere; LATE = an Instagram video given up on after the person was told it would go out. */
  status: "PENDING" | "RUNNING" | "FAILED" | "PARTLY" | "LATE";
  lastError: string | null;
  /** The platforms it did not reach, each with the publisher's own error (worded by post-reason.ts). */
  failures?: FailedPart[];
  /** "STORY" for a 24-hour Story; a normal post leaves it out. */
  surface?: "STORY";
  /** How many pictures/videos a carousel has (2 to 10); a single post leaves it out. */
  items?: number;
}

/** What a post that is kept for later must pass, new or changed, and the form it is stored in. `timeProblem` is the caller's check of the time. */
function checkedPost(
  wsId: string,
  input: PublishInput,
  t: Dict,
  timeProblem: (targets: Target[]) => string | null,
): { ok: true; stored: PublishInput; story: boolean } | { ok: false; error: string } {
  const m = t.actions.publish;
  const targets = [...new Set(input.targets)];
  if (!targets.length) return { ok: false, error: t.publish.blockPickTarget };
  // A missing surface is a normal post; anything but FEED / STORY is refused, never guessed.
  const surface = surfaceOf(input.surface);
  if (!surface) return { ok: false, error: m.unknownTarget };
  const story = surface === "STORY";
  if (input.fbVideo !== undefined && !isFbVideoFormat(input.fbVideo)) return { ok: false, error: m.unknownTarget };
  if (story) {
    // A list of several files is "more than one file" to the story rules; a list of one is that one file.
    const list = Array.isArray(input.mediaList) ? input.mediaList : [];
    const storyMedia = list.length > 1 ? list : list.length === 1 ? list[0] : input.media;
    const storyIssue = storyProblem(targets, storyMedia, m);
    if (storyIssue) return { ok: false, error: storyIssue };
  }
  // "TG" is a known target for every caller of isKnownTarget, so a workspace without Telegram is refused here, in the old words.
  if (targets.includes("TG")) {
    if (!telegramEnabledFor(wsId)) return { ok: false, error: m.unknownTarget };
    if (story) {
      const tgStory = telegramProblem({ surface: "story" });
      if (tgStory) return { ok: false, error: tgStory };
    }
  }
  if (!targets.every(isKnownTarget)) return { ok: false, error: m.unknownTarget };
  // The files of the post: the list when there is one, else the single media (a list of one is the single post).
  const files = mediaOfPost(input.media, input.mediaList);
  if (!files.ok) return { ok: false, error: files.problem === "tooMany" ? m.carouselTooMany : m.badFile };
  const items = files.items;
  const carousel = items.length >= 2 ? items : null;
  const carouselIssue = carouselProblem(targets, items, m);
  if (carouselIssue) return { ok: false, error: carouselIssue };
  const firstMedia = items[0];

  const problem = timeProblem(targets);
  if (problem) return { ok: false, error: problem };


  const caption = input.caption.trim();
  if (!caption && !firstMedia) return { ok: false, error: t.publish.blockNeedContent };
  if (targets.includes("IG") && !firstMedia) return { ok: false, error: m.igNeedsMedia };
  if (youtubeProblem(targets, firstMedia)) return { ok: false, error: t.publish.ytVideoOnly };
  // Every file of the post is one of this workspace's own (a list is checked item by item).
  for (const file of items) {
    const expected = `merchant/${wsId}/`;
    if (!file.pathname.startsWith(expected) || !/^https:\/\//.test(file.url)) {
      return { ok: false, error: m.badFile };
    }
    if (targets.includes("YT") && !isOwnBlobUrl(file.url, wsId)) {
      return { ok: false, error: m.badFile };
    }
    if (file.type === "IMAGE" && targets.includes("IG") && !isJpegPath(file.pathname)) {
      return { ok: false, error: m.igJpgOnly };
    }
  }
  if (!story && captionProblems(caption, targets).length) return { ok: false, error: t.publish.blockCaptionLong };
  // Telegram's own rules (a caption under a file is 1024, an album is 2 to 10 files) are said now, not at the post's hour. Sizes are not read here.
  if (!story && targets.includes("TG")) {
    const tgIssue = telegramProblem({
      caption,
      items: items.map((f) => ({ url: f.url, kind: f.type === "VIDEO" ? ("video" as const) : ("photo" as const), size: 0, mime: f.type === "VIDEO" ? "video/mp4" : "image/jpeg" })),
      splitCaption: input.telegram?.splitCaption === true,
    });
    if (tgIssue) return { ok: false, error: tgIssue };
  }
  if (targets.includes("YT") && input.youtube && youtubeOptionProblems(input.youtube).length) return { ok: false, error: t.publish.blockYtOptions };

  // Store only what publishing reads; TikTok's options never belong to a scheduled post.
  const stored: PublishInput = {
    caption,
    targets,
    // The first file stays in `media` too, so everything that reads a scheduled post for "has a file" is unchanged by a list.
    ...(firstMedia ? { media: firstMedia } : {}),
    ...(carousel ? { mediaList: carousel } : {}),

    ...(input.productId ? { productId: input.productId } : {}),
    ...(input.youtube && targets.includes("YT") ? { youtube: input.youtube } : {}),
    ...(input.accounts ? { accounts: input.accounts } : {}),
    // Telegram's five switches, coerced: nothing else of the input is kept. Posting reads `linkPreview === false` only.
    ...(input.telegram && targets.includes("TG")
      ? {
          telegram: {
            silent: input.telegram.silent === true,
            protect: input.telegram.protect === true,
            pin: input.telegram.pin === true,
            linkPreview: input.telegram.linkPreview !== false,
            splitCaption: input.telegram.splitCaption === true,
          },
        }
      : {}),
    ...(story ? { surface } : {}),
    // The Facebook video choice (a Reel or a plain video) is kept only when it is not the default.
    ...(!story && targets.includes("FB") && input.fbVideo && input.fbVideo !== "AUTO" ? { fbVideo: input.fbVideo } : {}),
    ...(!story && targets.includes("FB") && input.aiGenerated === true ? { aiGenerated: true } : {}),
  };
  return { ok: true, stored, story };
}

/** What would stop the post when its time comes, in words: said now, not at its hour. */
function problemText(p: PostProblem, t: Dict): string {
  return p.kind === "reconnect" ? t.assistant.errors.notConnected(t.platform[p.target]) : p.kind === "account" ? t.publish.blockPickAccount : t.actions.publish.badFile;
}

/**
 * Keep a post for later. It is validated as strictly as a live one, because
 * nobody is watching when the cron route publishes it. TikTok is never
 * scheduled: its audited Direct Post flow needs the person present.
 *
 * `runAtLocal` is read on the workspace's clock; `shownZone` is the one the form named, in case it was changed while the form was open.
 */
export async function schedulePublishAction(
  input: PublishInput,
  runAtLocal: string,
  shownZone?: string,
): Promise<{ ok: true; id: string; runAt: string } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "publish")) return { ok: false, error: t.common.notAllowed };
  const userId = currentActor()?.userId ?? (await auth())?.user?.id;
  if (!userId) return { ok: false, error: t.actions.common.signIn };

  const zone = isTimeZone(shownZone) ? shownZone : zoneOf(ws);
  const runAt = localToUtc(runAtLocal, zone);
  const post = checkedPost(ws.id, input, t, (targets) => scheduleProblem(targets, runAt, new Date(), t.actions.publish, isSkippedTime(runAtLocal, zone)));
  if (!post.ok) return post;
  const { stored, story } = post;
  const stop = (await postProblems(ws.id, stored, new Date()))?.[0];
  if (stop) return { ok: false, error: problemText(stop, t) };
  const row = await db.scheduledPost.create({
    // A normal post leaves the column at its default, so scheduling works the same before and after the column exists.
    data: { tenantId: ws.id, createdById: userId, input: stored as unknown as Prisma.InputJsonValue, runAt, ...(story ? { surface: "STORY" } : {}) },
    select: { id: true },
  });
  return { ok: true, id: row.id, runAt: runAt.toISOString() };
}

/** A post due this soon may already have been read by the clock that publishes it, so it is not changed any more. */
const CHANGE_LEAD_MS = 60_000;

/**
 * Change a post that still waits: its words, its time and/or its file. What is left out stays as it is, and the whole post passes the checks
 * of a new one again. Only this workspace's own posts, for the roles that may cancel one (it replaces what was queued).
 *
 * The clock reads the due posts first and claims them after, so the write needs more than "still PENDING": a post due within a minute is
 * refused, and one that is due later cannot have been read yet. Nothing is ever reported as changed while the old version goes out.
 */
export async function updateScheduledAction(
  id: string,
  change: { caption?: string; runAtLocal?: string } & Pick<PublishInput, "media" | "mediaList" | "aiGenerated">,
): Promise<{ ok: true; runAt: string } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "configure")) return { ok: false, error: t.common.notAllowed };
  const gone = { ok: false, error: t.chat.scheduledPost.gone } as const;
  const row = await db.scheduledPost.findFirst({ where: { id, tenantId: ws.id, status: "PENDING" }, select: { input: true, runAt: true, surface: true } });
  if (!row) return gone;

  // Out on one platform already, or held by Instagram: what is there cannot be changed from here.
  if (hasBegun(row.input)) return gone;

  const stored = row.input as unknown as StoredPost;
  const old = postOf(stored);
  const input: PublishInput = { ...old, ...(row.surface === "STORY" ? { surface: "STORY" as const } : {}) };
  if (change.caption !== undefined) {
    input.caption = change.caption;
    // YouTube keeps its own description, which is the caption unless the person wrote another one.
    if (old.youtube && (old.targets.every((x) => x === "YT") || old.youtube.description.trim() === old.caption)) input.youtube = { ...old.youtube, description: change.caption.trim() };
  }
  if (change.media || change.mediaList) {
    input.media = change.media;
    input.mediaList = change.mediaList;
    // The AI label is about the file, so it goes with the old one.
    input.aiGenerated = change.aiGenerated;
  }
  const zone = zoneOf(ws);
  const local = change.runAtLocal;
  const runAt = local === undefined ? row.runAt : localToUtc(local, zone);
  const post = checkedPost(ws.id, input, t, (targets) => (local === undefined ? null : scheduleProblem(targets, runAt, new Date(), t.actions.publish, isSkippedTime(local, zone))));
  if (!post.ok) return post;
  if ((change.media || change.mediaList) && (await fileProblems(ws.id, post.stored).catch(() => [])).length) return { ok: false, error: t.actions.publish.badFile };
  const r = await db.scheduledPost.updateMany({
    where: { id, tenantId: ws.id, status: "PENDING", runAt: { equals: row.runAt, gt: new Date(Date.now() + CHANGE_LEAD_MS) } },
    // The same time as when it was read: a post the clock has sent meanwhile waits for another time, and its notes must not be overwritten.
    // Stored without the clock's notes: the changed post is looked at before its time and tried like a new one.
    data: { input: post.stored as unknown as Prisma.InputJsonValue, runAt, ...(stored.clock ? { lastError: null } : {}) },
  });
  return r.count === 1 ? { ok: true, runAt: runAt.toISOString() } : gone;
}

/** Cancel a post that has not started. Only this workspace's own posts. */
export async function cancelScheduledAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  // Cancelling a queued post is a delete: owners and admins only (the chat refuses it to staff too).
  if (!can(ws.role, "configure")) return { ok: false, error: t.common.notAllowed };
  const row = await db.scheduledPost.findFirst({ where: { id, tenantId: ws.id, status: "PENDING" }, select: { input: true, runAt: true } });
  if (!row) return { ok: false, error: t.actions.publish.cantCancel };
  const stored = (row.input ?? {}) as unknown as StoredPost;
  const outcomes = stored.clock?.outcomes ?? [];
  // A video Instagram is still preparing would go out by itself: it is taken back first, and when it is going out this very moment nothing is called cancelled.
  for (const o of outcomes) {
    if (!o.pending || !o.containerId) continue;
    const held = await db.igPending.updateMany({ where: { tenantId: ws.id, containerId: o.containerId, status: "WAITING" }, data: { status: "FAILED", lastError: "cancelled by the owner" } });
    if (held.count !== 1) return { ok: false, error: t.actions.publish.cantCancel };
  }
  const r = await db.scheduledPost.updateMany({
    // The same time as when it was read: a post the clock has sent meanwhile may have a video waiting at Instagram that was not taken back here.
    where: { id, tenantId: ws.id, status: "PENDING", runAt: row.runAt },
    data: { status: "CANCELLED", ...(outcomes.length ? { input: postOf(stored) as unknown as Prisma.InputJsonValue, result: outcomes as unknown as Prisma.InputJsonValue } : {}) },
  });
  if (r.count !== 1) return { ok: false, error: t.actions.publish.cantCancel };
  return { ok: true };
}

/** Remove a failed post from the list (kept as CANCELLED). Only this workspace's own posts. */
export async function dismissScheduledAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "publish")) return { ok: false, error: t.common.notAllowed };
  const r = await db.scheduledPost.updateMany({ where: { id, tenantId: ws.id, status: "FAILED" }, data: { status: "CANCELLED" } });
  if (r.count !== 1) {
    // A partly posted one stays DONE (part of it is out): only its note goes, so it leaves the list.
    const partly = await db.scheduledPost.updateMany({ where: { id, tenantId: ws.id, status: "DONE", lastError: { not: null } }, data: { lastError: null } });
    if (partly.count !== 1) return { ok: false, error: t.actions.publish.cantCancel };
  }
  return { ok: true };
}

/**
 * This workspace's upcoming (pending, running) scheduled posts soonest first, then the latest failed ones. With `failures` (the Publish
 * screen), also the posts that failed only partly and the Instagram videos given up on later.
 */
export async function listScheduled(opts?: { failures?: boolean }): Promise<ScheduledRow[]> {
  const ws = await currentWorkspace();
  if (!ws || !can(ws.role, "publish")) return [];
  const select = { id: true, runAt: true, input: true, status: true, lastError: true, result: true } as const;
  const [upcoming, failed] = await Promise.all([
    db.scheduledPost.findMany({ where: { tenantId: ws.id, status: { in: ["PENDING", "RUNNING"] } }, orderBy: { runAt: "asc" }, take: 100, select }),
    db.scheduledPost.findMany({ where: { tenantId: ws.id, status: "FAILED" }, orderBy: { runAt: "desc" }, take: 20, select }),
  ]);
  // A list that cannot be read never hides the posts that wait.
  const [partly, late] = opts?.failures ? await Promise.all([partlyPosted(ws.id).catch(() => []), lateFailures(ws.id).catch(() => [])]) : [[], []];
  const rows = [...upcoming, ...failed, ...partly.map((r) => ({ ...r, status: "PARTLY" as const }))];
  const shown = rows.map((r): ScheduledRow => {
    const input = r.input as unknown as Partial<PublishInput> | null;
    return {
      id: r.id,
      runAt: r.runAt.toISOString(),
      caption: [...(input?.caption ?? "")].slice(0, 60).join(""),
      targets: input?.targets ?? [],
      status: r.status as ScheduledRow["status"],
      lastError: r.lastError,
      ...(input?.surface === "STORY" ? { surface: "STORY" as const } : {}),
      ...(Array.isArray(input?.mediaList) && input.mediaList.length >= 2 ? { items: input.mediaList.length } : {}),
      ...(r.status === "FAILED" || r.status === "PARTLY" ? withFailures(failedParts(r.result, r.lastError)) : {}),
    };
  });
  return [...shown, ...late.map((l): ScheduledRow => ({ id: l.id, runAt: l.at.toISOString(), caption: "", targets: ["IG"], status: "LATE", lastError: l.error, failures: [{ target: "IG", error: l.error }] }))];
}

const withFailures = (failures: FailedPart[]) => (failures.length ? { failures } : {});
