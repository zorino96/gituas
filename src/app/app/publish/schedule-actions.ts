"use server";

import { isFbVideoFormat } from "@/lib/publishers/reel-rules";
import { auth } from "@/auth";
import { currentActor } from "@/lib/mcp/actor";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { assertWithin, LimitReached, limitMessage, newsroomFrozenError } from "@/lib/billing/limits";
import { captionProblems, isJpegPath, isKnownTarget, isOwnBlobUrl, type Target, youtubeOptionProblems, youtubeProblem } from "@/lib/merchant/caption";
import type { PublishInput } from "@/lib/merchant/publish-core";
import { baghdadLocalToUtc, scheduleProblem } from "@/lib/merchant/schedule";
import { carouselProblem, mediaOfPost } from "@/lib/merchant/carousel";
import { storyProblem, surfaceOf } from "@/lib/merchant/story";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/newsroom/roles";
import { currentWorkspace } from "../data";

export interface ScheduledRow {
  id: string;
  /** ISO instant. */
  runAt: string;
  /** The caption's first 60 characters. */
  caption: string;
  targets: Target[];
  status: "PENDING" | "RUNNING" | "FAILED";
  lastError: string | null;
  /** "STORY" for a 24-hour Story; a normal post leaves it out. */
  surface?: "STORY";
  /** How many pictures/videos a carousel has (2 to 10); a single post leaves it out. */
  items?: number;
}

/**
 * Keep a post for later. It is validated as strictly as a live one, because
 * nobody is watching when the cron route publishes it. TikTok is never
 * scheduled: its audited Direct Post flow needs the person present.
 */
export async function schedulePublishAction(
  input: PublishInput,
  runAtLocal: string,
): Promise<{ ok: true; id: string; runAt: string } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  const m = t.actions.publish;
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "publish")) return { ok: false, error: t.nr.team.roles.notAllowed };
  const userId = currentActor()?.userId ?? (await auth())?.user?.id;
  if (!userId) return { ok: false, error: t.actions.common.signIn };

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
    const storyIssue = storyProblem(targets, storyMedia, input.newsDraftId, m);
    if (storyIssue) return { ok: false, error: storyIssue };
  }
  if (!targets.every(isKnownTarget)) return { ok: false, error: m.unknownTarget };
  // The files of the post: the list when there is one, else the single media (a list of one is the single post).
  const files = mediaOfPost(input.media, input.mediaList);
  if (!files.ok) return { ok: false, error: files.problem === "tooMany" ? m.carouselTooMany : m.badFile };
  const items = files.items;
  const carousel = items.length >= 2 ? items : null;
  const carouselIssue = carouselProblem(targets, items, input.newsDraftId, m);
  if (carouselIssue) return { ok: false, error: carouselIssue };
  const firstMedia = items[0];
  // A frozen newsroom may not schedule anything, not only drafts from the news desk.
  if (ws.kind === "NEWS") {
    const frozen = await newsroomFrozenError(ws.id, t.nr.news.actions);
    if (frozen) return { ok: false, error: frozen };
  }
  const runAt = baghdadLocalToUtc(runAtLocal);
  const problem = scheduleProblem(targets, runAt, new Date(), m);
  if (problem) return { ok: false, error: problem };

  if (input.newsDraftId) {
    try {
      await assertWithin(ws.id, "publish");
    } catch (e) {
      if (e instanceof LimitReached) return { ok: false, error: limitMessage(e, t.nr.news.actions) };
      throw e;
    }
  }

  const caption = input.caption.trim();
  if (!caption && !firstMedia) return { ok: false, error: t.publish.blockNeedContent };
  if (targets.includes("IG") && !firstMedia) return { ok: false, error: m.igNeedsMedia };
  if (youtubeProblem(targets, firstMedia)) return { ok: false, error: t.publish.ytVideoOnly };
  // Every file of the post is one of this workspace's own (a list is checked item by item).
  for (const file of items) {
    const expected = `merchant/${ws.id}/`;
    if (!file.pathname.startsWith(expected) || !/^https:\/\//.test(file.url)) {
      return { ok: false, error: m.badFile };
    }
    if (targets.includes("YT") && !isOwnBlobUrl(file.url, ws.id)) {
      return { ok: false, error: m.badFile };
    }
    if (file.type === "IMAGE" && targets.includes("IG") && !isJpegPath(file.pathname)) {
      return { ok: false, error: m.igJpgOnly };
    }
  }
  if (!story && captionProblems(caption, targets).length) return { ok: false, error: t.publish.blockCaptionLong };
  if (targets.includes("YT") && input.youtube && youtubeOptionProblems(input.youtube).length) return { ok: false, error: t.publish.blockYtOptions };

  // Store only what publishing reads; TikTok's options never belong to a scheduled post.
  const stored: PublishInput = {
    caption,
    targets,
    // The first file stays in `media` too, so everything that reads a scheduled post for "has a file" is unchanged by a list.
    ...(firstMedia ? { media: firstMedia } : {}),
    ...(carousel ? { mediaList: carousel } : {}),
    ...(input.newsDraftId ? { newsDraftId: input.newsDraftId } : {}),
    ...(input.productId ? { productId: input.productId } : {}),
    ...(input.youtube && targets.includes("YT") ? { youtube: input.youtube } : {}),
    ...(input.accounts ? { accounts: input.accounts } : {}),
    ...(story ? { surface } : {}),
    // The Facebook video choice (a Reel or a plain video) is kept only when it is not the default.
    ...(!story && targets.includes("FB") && input.fbVideo && input.fbVideo !== "AUTO" ? { fbVideo: input.fbVideo } : {}),
    ...(!story && targets.includes("FB") && input.aiGenerated === true ? { aiGenerated: true } : {}),
  };
  const row = await db.scheduledPost.create({
    // A normal post leaves the column at its default, so scheduling works the same before and after the column exists.
    data: { tenantId: ws.id, createdById: userId, input: stored as unknown as Prisma.InputJsonValue, runAt, ...(story ? { surface } : {}) },
    select: { id: true },
  });
  return { ok: true, id: row.id, runAt: runAt.toISOString() };
}

/** Cancel a post that has not started. Only this workspace's own posts. */
export async function cancelScheduledAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "publish")) return { ok: false, error: t.nr.team.roles.notAllowed };
  const r = await db.scheduledPost.updateMany({ where: { id, tenantId: ws.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  if (r.count !== 1) return { ok: false, error: t.actions.publish.cantCancel };
  return { ok: true };
}

/** Remove a failed post from the list (kept as CANCELLED). Only this workspace's own posts. */
export async function dismissScheduledAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "publish")) return { ok: false, error: t.nr.team.roles.notAllowed };
  const r = await db.scheduledPost.updateMany({ where: { id, tenantId: ws.id, status: "FAILED" }, data: { status: "CANCELLED" } });
  if (r.count !== 1) return { ok: false, error: t.actions.publish.cantCancel };
  return { ok: true };
}

/** This workspace's upcoming (pending, running) scheduled posts soonest first, then the latest failed ones. */
export async function listScheduled(): Promise<ScheduledRow[]> {
  const ws = await currentWorkspace();
  if (!ws || !can(ws.role, "publish")) return [];
  const select = { id: true, runAt: true, input: true, status: true, lastError: true } as const;
  const [upcoming, failed] = await Promise.all([
    db.scheduledPost.findMany({ where: { tenantId: ws.id, status: { in: ["PENDING", "RUNNING"] } }, orderBy: { runAt: "asc" }, take: 100, select }),
    db.scheduledPost.findMany({ where: { tenantId: ws.id, status: "FAILED" }, orderBy: { runAt: "desc" }, take: 20, select }),
  ]);
  const rows = [...upcoming, ...failed];
  return rows.map((r) => {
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
    };
  });
}
