// ---------------------------------------------------------------------------
//  TikTok Content Posting API — Direct Post
// ---------------------------------------------------------------------------
//
//  Flow (https://developers.tiktok.com/doc/content-posting-api-get-started):
//    1. POST /v2/post/publish/creator_info/query/  — REQUIRED before a direct
//       post; returns the privacy levels the creator is allowed to use
//       (an un-audited app is limited to SELF_ONLY).
//    2. POST /v2/post/publish/video/init/  — start a Direct Post, pulling the
//       video from our domain-verified URL (PULL_FROM_URL).
//
//  The video URL must live on a URL prefix verified in the TikTok app's
//  "URL properties". The video origin comes from publish-core.ts, and the
//  verified prefix in the TikTok portal must cover that origin.

import { tiktokTagged } from "@/lib/publishers/tiktok-errors";
import { db } from "@/lib/db";
import { accountWhere } from "@/lib/oauth/account-scope";
import { vaultDecrypt } from "@/lib/vault";
import { newestFirst, usableOrRefreshable } from "@/lib/oauth/pick";
import { refreshTikTokToken } from "./tiktok-token";
import { isUnverifiedUrl, pushVideoToTikTok } from "./tiktok-upload";
import {
  ownsTikTokPublish,
  parseJsonQuotingIds,
  parseTikTokStatus,
  recordTikTokPostLive,
  summarizeCreatorInfo,
  tiktokLivePost,
} from "./tiktok-status";
import type { PublishResult } from "./index";

const BASE = "https://open.tiktokapis.com/v2";

/** A photo post takes 1 to 35 photos (Content Posting API); Gituas keeps its own, lower limit of 10 (src/lib/merchant/carousel.ts). */
const PHOTO_MAX = 35;

interface CreatorInfo {
  privacy_level_options: string[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
  creator_username?: string;
  creator_nickname?: string;
  creator_avatar_url?: string;
}

async function tiktokToken(tenantId: string): Promise<string | null> {
  // Expired rows stay eligible: a refresh_token can trade them for a live
  // token. Only a row with neither is dead weight.
  const cred = await db.oAuthCredential.findFirst({
    where: { tenantId, provider: "TIKTOK", ...usableOrRefreshable(), ...accountWhere("TIKTOK") },
    orderBy: newestFirst,
  });
  if (!cred) return null;

  // Refresh a minute early rather than on the exact boundary — a token that
  // expires mid-request fails the call, not the check.
  const stale = cred.expiresAt != null && cred.expiresAt.getTime() - Date.now() < 60_000;
  if (stale) return await refreshTikTokToken(cred);

  try {
    return vaultDecrypt(cred.tokenEncrypted);
  } catch {
    return null;
  }
}

/** One TikTok call with a timeout and a body that may not be JSON (a 502 HTML page).
 *  Returns null when the call timed out, failed to connect, or the body is not JSON. */
async function tiktokCall(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000,
  /** Status fetch: keep the 19-digit post id exact (see parseJsonQuotingIds). */
  quoteIds = false,
): Promise<{ r: Response; j: any } | { r: Response | null; j: null }> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { r: null, j: null };
  }
  if (quoteIds) return { r, j: parseJsonQuotingIds(await r.text().catch(() => "")) };
  const j = await r.json().catch(() => null);
  return { r, j };
}

async function queryCreatorInfo(token: string): Promise<CreatorInfo | { error: string }> {
  const { r, j } = await tiktokCall(`${BASE}/post/publish/creator_info/query/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
  });
  if (!r || !r.ok || j?.error?.code !== "ok") {
    return { error: tiktokTagged(j?.error?.code, r?.status) };
  }
  return j.data as CreatorInfo;
}

/** Fetch the connected creator's username + avatar (for the "confirm account" UI). */
export async function getTikTokCreator(
  tenantId: string,
): Promise<{ username?: string; nickname?: string; avatarUrl?: string } | null> {
  const token = await tiktokToken(tenantId);
  if (!token) return null;
  const info = await queryCreatorInfo(token);
  if ("error" in info) return null;
  return {
    username: info.creator_username,
    nickname: info.creator_nickname,
    avatarUrl: info.creator_avatar_url,
  };
}

/** Ask TikTok what became of a Direct Post.
 *
 *  The guidelines require the creator to be able to follow their post after they
 *  press the button — publishing is asynchronous and can take minutes, and a
 *  post can still fail after init returned ok (an unreachable video URL, a
 *  duration over the creator's limit, a copyright block). Storing publish_id and
 *  never asking again would leave the creator staring at "sent" forever. */
export async function fetchTikTokPostStatus(
  tenantId: string,
  publishId: string,
): Promise<{ status: string; failReason?: string; publiclyAvailablePostId?: string } | { error: string }> {
  const token = await tiktokToken(tenantId);
  if (!token) return { error: "TikTok is not connected." };

  const { r, j } = await tiktokCall(
    `${BASE}/post/publish/status/fetch/`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: publishId }),
    },
    15_000,
    true,
  );
  if (!r || !r.ok || j?.error?.code !== "ok") {
    return { error: tiktokTagged(j?.error?.code, r?.status) };
  }
  const s = parseTikTokStatus(j);
  if (s.publiclyAvailablePostId) {
    // Keep the public post id once (G-14), so the MCP can link it later. Bookkeeping never fails the status read.
    await recordTikTokPostLive(tenantId, publishId, s.publiclyAvailablePostId, async () => {
      const info = await queryCreatorInfo(token);
      return "error" in info ? null : summarizeCreatorInfo(info).username;
    }).catch(() => null);
  }
  return { status: s.status, failReason: s.failReason, publiclyAvailablePostId: s.publiclyAvailablePostId };
}

/** What an MCP read says about a publish: its TikTok status, and the public post and its link once TikTok has them.
 *  Only publish_ids this workspace made (an app.publish row for TT) are asked about. Read only; nothing is posted. */
export async function getTikTokPublishStatus(
  tenantId: string,
  publishId: string,
): Promise<{ status: string; failReason?: string; postId: string | null; url: string | null } | { error: string }> {
  if (!publishId || publishId.length > 200) return { error: "invalid publish id" };
  if (!(await ownsTikTokPublish(tenantId, publishId))) return { error: "unknown publish id" };
  const s = await fetchTikTokPostStatus(tenantId, publishId);
  if ("error" in s) return s;
  const stored = await tiktokLivePost(tenantId, publishId);
  return {
    status: s.status,
    failReason: s.failReason,
    postId: stored?.postId ?? s.publiclyAvailablePostId ?? null,
    url: stored?.url ?? null,
  };
}

/** Everything the post screen must render before it may show a Post button.
 *  TikTok's content-sharing guidelines require the creator to see which account
 *  they are posting to and to pick the privacy level and the interaction
 *  settings themselves, so the UI cannot be built from anything less. */
export type TikTokPostContext = CreatorInfo;

export async function getTikTokPostContext(
  tenantId: string,
): Promise<TikTokPostContext | { error: string }> {
  const token = await tiktokToken(tenantId);
  if (!token) return { error: "TikTok is not connected, or the token has expired — reconnect it on Integrations." };
  return await queryCreatorInfo(token);
}

/** The creator's choices. Every field is a decision TikTok requires a human to
 *  make: none of it may be defaulted or inferred by us. */
export interface TikTokPostOptions {
  privacyLevel: string;
  disableComment: boolean;
  disableDuet: boolean;
  disableStitch: boolean;
  /** "Your brand" — promotes the creator's own business. */
  brandOrganicToggle: boolean;
  /** "Branded content" — a paid partnership with a third party. */
  brandContentToggle: boolean;
  /** A video only: the frame used as the cover, in milliseconds from the start (G-54). Sent only when someone chose it. */
  coverMs?: number;
  /** A photo post only: TikTok adds recommended music (G-53). Sent only when someone chose it, as an explicit true or false. */
  autoAddMusic?: boolean;
}

/** Turn TikTok's init failure into something the account owner can act on.
 *  The raw body is a JSON blob with a snake_case code and a link to the
 *  developer guidelines — fine in a log, useless on a screen someone is
 *  trying to post from. The codes below are the ones this app can actually
 *  provoke; anything else falls through with the code intact so we are never
 *  hiding a failure we did not anticipate. */
function explainInitError(status: number, err: unknown): string {
  const code = (err as { code?: string } | null | undefined)?.code;
  return tiktokTagged(code, status);
}

export async function publishToTikTok(
  tenantId: string,
  /** `title` is whatever the creator left in the caption box, not what we
   *  drafted — the guidelines require the preset text to be editable, so the
   *  screen is the source of truth here, never the stored draft. */
  content: { title: string; videoUrl: string; durationSec?: number },
  options: TikTokPostOptions,
): Promise<PublishResult> {
  const token = await tiktokToken(tenantId);
  if (!token) return { ok: false, error: "TikTok not connected (or token expired)" };

  if (!/^https:\/\//i.test(content.videoUrl)) {
    return { ok: false, error: "TikTok needs an https video URL hosted on a verified domain" };
  }

  // 1. Creator info — required before a Direct Post, and re-queried here rather
  //    than trusted from the page: the creator may have changed their privacy or
  //    interaction settings in the TikTok app since the screen was rendered, and
  //    posting against a stale option is exactly what the guidelines forbid.
  const info = await queryCreatorInfo(token);
  if ("error" in info) return { ok: false, error: info.error };

  if (!info.privacy_level_options?.includes(options.privacyLevel)) {
    return {
      ok: false,
      error: `"${options.privacyLevel}" is not a privacy level this account may use right now — reopen the post screen.`,
    };
  }
  if (info.comment_disabled && !options.disableComment) {
    return { ok: false, error: "This creator has comments turned off in TikTok." };
  }
  if (info.duet_disabled && !options.disableDuet) {
    return { ok: false, error: "This creator has duet turned off in TikTok." };
  }
  if (info.stitch_disabled && !options.disableStitch) {
    return { ok: false, error: "This creator has stitch turned off in TikTok." };
  }
  // TikTok's own rule: branded content cannot be posted privately.
  if (options.brandContentToggle && options.privacyLevel === "SELF_ONLY") {
    return { ok: false, error: "Branded content cannot be posted with visibility set to Only me." };
  }
  // The duration limit is per-creator and comes back from creator_info, so it
  // has to be checked against a freshly measured video rather than assumed.
  if (
    content.durationSec != null &&
    info.max_video_post_duration_sec != null &&
    content.durationSec > info.max_video_post_duration_sec
  ) {
    return {
      ok: false,
      error: `This video is ${Math.round(content.durationSec)}s, and this account may post at most ${info.max_video_post_duration_sec}s.`,
    };
  }
  if (!content.title.trim()) {
    return { ok: false, error: "Add a caption before posting." };
  }

  // 2. Initialise the Direct Post (pull the video from our verified domain).
  const postInfo = {
    title: content.title.slice(0, 2200),
    privacy_level: options.privacyLevel,
    disable_comment: options.disableComment,
    disable_duet: options.disableDuet,
    disable_stitch: options.disableStitch,
    brand_content_toggle: options.brandContentToggle,
    brand_organic_toggle: options.brandOrganicToggle,
    ...(options.coverMs !== undefined ? { video_cover_timestamp_ms: options.coverMs } : {}),
  };
  const { r, j } = await tiktokCall(`${BASE}/post/publish/video/init/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      post_info: postInfo,
      source_info: {
        source: "PULL_FROM_URL",
        video_url: content.videoUrl,
      },
    }),
  }, 25_000);
  // TikTok could not verify our video address: send the file itself in chunks instead (FILE_UPLOAD, G-55).
  if (r && !r.ok && isUnverifiedUrl(j?.error?.code)) return await pushVideoToTikTok(token, content.videoUrl, postInfo);
  if (!r || !r.ok || j?.error?.code !== "ok") {
    return { ok: false, error: explainInitError(r?.status ?? 0, j?.error) };
  }

  // The post is created asynchronously; publish_id can be polled via
  // /v2/post/publish/status/fetch/ if we want delivery confirmation.
  const publishId: string | undefined = j?.data?.publish_id;
  return { ok: true, externalId: publishId };
}

/**
 * Direct Post of one photo, or of several (a photo carousel; the first is the cover), pulled from our verified domain. Same scope
 * (video.publish) and the same creator_info checks as a video; duet and
 * stitch do not exist for photos. The caption's first line is the title
 * (TikTok allows 90 characters); the whole caption is the description.
 */
export async function publishPhotoToTikTok(
  tenantId: string,
  content: {
    caption: string;
    imageUrl?: string;
    /** Several photos, in order (the first is the cover): a photo carousel. TikTok takes 1 to 35; the publish core allows 10. */
    imageUrls?: string[];
  },
  options: Pick<TikTokPostOptions, "privacyLevel" | "disableComment" | "brandOrganicToggle" | "brandContentToggle" | "autoAddMusic">,
): Promise<PublishResult> {
  const images = content.imageUrls?.length ? content.imageUrls : content.imageUrl ? [content.imageUrl] : [];
  if (!images.length) return { ok: false, error: "TikTok needs at least one photo." };
  if (images.length > PHOTO_MAX) return { ok: false, error: `TikTok takes at most ${PHOTO_MAX} photos in one post.` };
  if (images.some((u) => !/^https:\/\//i.test(u))) {
    return { ok: false, error: "TikTok needs an https image URL hosted on a verified domain" };
  }
  const token = await tiktokToken(tenantId);
  if (!token) return { ok: false, error: "TikTok not connected (or token expired)" };
  const info = await queryCreatorInfo(token);
  if ("error" in info) return { ok: false, error: info.error };
  if (!info.privacy_level_options?.includes(options.privacyLevel)) {
    return { ok: false, error: `"${options.privacyLevel}" is not a privacy level this account may use right now — reopen the post screen.` };
  }
  if (info.comment_disabled && !options.disableComment) {
    return { ok: false, error: "This creator has comments turned off in TikTok." };
  }
  if (options.brandContentToggle && options.privacyLevel === "SELF_ONLY") {
    return { ok: false, error: "Branded content cannot be posted with visibility set to Only me." };
  }
  const caption = content.caption.trim();
  if (!caption) return { ok: false, error: "Add a caption before posting." };

  const { r, j } = await tiktokCall(`${BASE}/post/publish/content/init/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      post_info: {
        title: [...caption.split("\n")[0]].slice(0, 90).join(""),
        description: caption.slice(0, 4000),
        privacy_level: options.privacyLevel,
        disable_comment: options.disableComment,
        brand_content_toggle: options.brandContentToggle,
        brand_organic_toggle: options.brandOrganicToggle,
        ...(options.autoAddMusic !== undefined ? { auto_add_music: options.autoAddMusic } : {}),
      },
      source_info: { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: images },
      post_mode: "DIRECT_POST",
      media_type: "PHOTO",
    }),
  }, 25_000);
  if (!r || !r.ok || j?.error?.code !== "ok") return { ok: false, error: explainInitError(r?.status ?? 0, j?.error) };
  return { ok: true, externalId: j?.data?.publish_id };
}
