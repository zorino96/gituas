// ---------------------------------------------------------------------------
//  TikTok post status and creator rules, shaped for the reads (G-14).
//
//  No new column. The publish record is the AuditLog row publishForWorkspace
//  already writes ("app.publish", metadata.target "TT", metadata.publishId).
//  TikTok only gives the public post id later, when the status is polled, so
//  that id is kept in a second append-only row ("app.tiktok_post_live") that
//  points at the same publish_id.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";

export const TIKTOK_LIVE_ACTION = "app.tiktok_post_live";

/** Shape of the parts of TikTok's creator_info body this app reads. */
export interface TikTokCreatorInfoLike {
  privacy_level_options?: unknown;
  max_video_post_duration_sec?: unknown;
  comment_disabled?: unknown;
  duet_disabled?: unknown;
  stitch_disabled?: unknown;
  creator_username?: unknown;
}

/** What an MCP read may say about the creator's TikTok rules. Read only: it never picks a privacy level. */
export interface TikTokCreatorRules {
  /** Privacy levels TikTok allows for this creator right now (an unaudited app gets SELF_ONLY only). */
  privacyOptions: string[];
  /** Longest video TikTok accepts from this creator, in seconds; null when TikTok did not say. */
  maxDurationSec: number | null;
  /** The creator switched these off in TikTok, so the post cannot turn them on. */
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  username: string | null;
}

export function summarizeCreatorInfo(info: TikTokCreatorInfoLike): TikTokCreatorRules {
  const max = info.max_video_post_duration_sec;
  const username = typeof info.creator_username === "string" && info.creator_username.trim() ? info.creator_username.trim().replace(/^@/, "") : null;
  return {
    privacyOptions: Array.isArray(info.privacy_level_options) ? info.privacy_level_options.filter((x): x is string => typeof x === "string") : [],
    maxDurationSec: typeof max === "number" && Number.isFinite(max) && max > 0 ? max : null,
    commentDisabled: info.comment_disabled === true,
    duetDisabled: info.duet_disabled === true,
    stitchDisabled: info.stitch_disabled === true,
    username,
  };
}

/** A post id is a long integer. TikTok sends it in an array; both spellings have appeared in the docs. */
const ID_ARRAY = /("(?:publicly|publicaly)_available_post_id"\s*:\s*\[\s*)(\d+)/g;

/** JSON.parse that keeps the post id exact. A 19-digit JSON number loses digits in JavaScript, so the id is quoted first. */
export function parseJsonQuotingIds(text: string): any {
  try {
    return JSON.parse(text.replace(ID_ARRAY, '$1"$2"'));
  } catch {
    return null;
  }
}

export interface TikTokStatusParts {
  status: string;
  failReason?: string;
  publiclyAvailablePostId?: string;
}

/** TikTok's status/fetch body. A missing status reads as UNKNOWN; an empty fail_reason is no reason. */
export function parseTikTokStatus(j: any): TikTokStatusParts {
  const d = j?.data ?? {};
  const raw: unknown = d.publicly_available_post_id ?? d.publicaly_available_post_id;
  const first = Array.isArray(raw) ? raw[0] : raw;
  const postId = first !== undefined && first !== null && /^\d+$/.test(String(first)) ? String(first) : undefined;
  return {
    status: d.status ?? "UNKNOWN",
    failReason: d.fail_reason || undefined,
    publiclyAvailablePostId: postId,
  };
}

/** The public link of a TikTok video. Null unless both parts have the shape TikTok uses; never a guessed link. */
export function tiktokPostUrl(username: string | null | undefined, postId: string | null | undefined): string | null {
  if (!username || !postId) return null;
  const name = username.replace(/^@/, "");
  if (!/^[A-Za-z0-9._]{2,24}$/.test(name) || !/^\d{5,25}$/.test(postId)) return null;
  return `https://www.tiktok.com/@${name}/video/${postId}`;
}

/** Whether this workspace published the given TikTok publish_id (the same check the ads boost list makes). */
export async function ownsTikTokPublish(tenantId: string, publishId: string): Promise<boolean> {
  const row = await db.auditLog.findFirst({
    where: {
      tenantId,
      action: "app.publish",
      AND: [{ metadata: { path: ["publishId"], equals: publishId } }, { metadata: { path: ["target"], equals: "TT" } }],
    },
    select: { id: true },
  });
  return !!row;
}

export interface TikTokLivePost {
  postId: string | null;
  url: string | null;
}

/** The public post stored for a publish_id, or null while TikTok has not reported one. */
export async function tiktokLivePost(tenantId: string, publishId: string): Promise<TikTokLivePost | null> {
  const row = await db.auditLog.findFirst({
    where: { tenantId, action: TIKTOK_LIVE_ACTION, metadata: { path: ["publishId"], equals: publishId } },
    orderBy: { createdAt: "asc" },
    select: { metadata: true },
  });
  if (!row) return null;
  const m = (row.metadata ?? {}) as { postId?: unknown; url?: unknown };
  return {
    postId: typeof m.postId === "string" ? m.postId : null,
    url: typeof m.url === "string" && m.url.startsWith("https://") ? m.url : null,
  };
}

/** The newest TikTok publishes this workspace sent (publish_ids), newest first. Only successful submits are "app.publish" rows. */
export async function recentTikTokPublishes(tenantId: string, limit = 10): Promise<Array<{ publishId: string; at: Date }>> {
  const rows = await db.auditLog.findMany({
    where: { tenantId, action: "app.publish", metadata: { path: ["target"], equals: "TT" } },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(1, Math.floor(limit)), 25),
    select: { createdAt: true, metadata: true },
  });
  return rows.flatMap((r) => {
    const id = (r.metadata as { publishId?: unknown } | null)?.publishId;
    return typeof id === "string" && id ? [{ publishId: id, at: r.createdAt }] : [];
  });
}

/**
 * Store the public post id once per publish_id. The username is only looked
 * up when a row is actually written, so repeated polls cost nothing extra.
 */
export async function recordTikTokPostLive(
  tenantId: string,
  publishId: string,
  postId: string,
  username: () => Promise<string | null>,
): Promise<TikTokLivePost> {
  const have = await tiktokLivePost(tenantId, publishId);
  if (have) return have;
  const url = tiktokPostUrl(await username(), postId);
  await db.auditLog.create({
    data: {
      tenantId,
      actor: "SYSTEM",
      action: TIKTOK_LIVE_ACTION,
      reasoning: "TikTok reported the public post for a publish.",
      metadata: { publishId, postId, url },
    },
  });
  return { postId, url };
}
