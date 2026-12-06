// ---------------------------------------------------------------------------
//  Facebook Pages — content publishing (Facebook Login for Business)
// ---------------------------------------------------------------------------
//
//  Publishes to a Facebook Page's feed using the non-expiring PAGE access token
//  minted at connect time (see oauth/flow.ts — the META_FACEBOOK branch stores
//  the page token keyed by page id in `providerAccountId`).
//
//    text / link  → POST /{page-id}/feed   (message, link)
//    photo        → POST /{page-id}/photos (url, caption)
//    video        → POST /{page-id}/videos (file_url, description)
//    Reel (a vertical 3-90 s video, see ./facebook-reel.ts) → POST /{page-id}/video_reels (upload_phase start), POST the upload_url
//                   (header file_url = our public video URL), POST /{page-id}/video_reels (upload_phase finish, video_state,
//                   description, is_ai_generated), then GET /{video-id}?fields=status a few times
//
//    several photos → POST /{page-id}/photos (url, published=false) for each, then POST /{page-id}/feed (message, attached_media)
//
//  A Page Story (surface "STORY") is a different set of calls, and takes no caption or link:
//    photo story  → POST /{page-id}/photos (url, published=false) → {id}, then POST /{page-id}/photo_stories (photo_id)
//    video story  → POST /{page-id}/video_stories (upload_phase=start) → {video_id, upload_url}; POST upload_url
//                   (header file_url = our public video URL); POST /{page-id}/video_stories (upload_phase=finish)
//
//  Unlike Instagram there is no container-poll dance for photos and no
//  lazy-refresh — a page token derived from a long-lived user token doesn't
//  expire. The credential is shared with the engagement layer (comments, DMs,
//  insights) in ./facebook-engage.ts.

import { db } from "@/lib/db";
import { accountWhere } from "@/lib/oauth/account-scope";
import { AsyncLocalStorage } from "node:async_hooks";
import { vaultDecrypt } from "@/lib/vault";
import { newestFirst, unexpired } from "@/lib/oauth/pick";
import { CAROUSEL_MAX } from "@/lib/merchant/carousel";
import type { PublishResult } from "./index";
import { probeMp4, type VideoInfo } from "./mp4-probe";
import { REEL_DAILY_LIMIT, reelFit, reelRefusal, reelsEnabled, readReelStatus, type FbVideoFormat } from "./reel-rules";
import { reelsInLast24h } from "./facebook-reel";

export const FB_V = "https://graph.facebook.com/v25.0";

/** No Graph call in the publish path may hang longer than this. */
const CALL_TIMEOUT_MS = 15_000;
/** A video is answered only after Facebook has pulled the whole file, so that one call gets longer. */
const VIDEO_TIMEOUT_MS = 45_000;
/** Each photo of a multi-photo post is pulled by Facebook from our URL (all of them in parallel, so this is also about the whole step). */
const PHOTO_TIMEOUT_MS = 25_000;

/**
 * A publish call that was cut off (timeout or abort) may still have gone through on Facebook's side. The caller that must not repeat
 * a post (the MCP write tools) runs the work inside `watchInDoubt` and reads the box afterwards: the result alone says only "failed".
 */
export interface DoubtBox {
  inDoubt: boolean;
}
const doubtStore = new AsyncLocalStorage<DoubtBox>();
export function watchInDoubt<T>(box: DoubtBox, fn: () => Promise<T>): Promise<T> {
  return doubtStore.run(box, fn);
}

export interface FbCred {
  id: string;
  /** The Facebook Page id (stored in OAuthCredential.providerAccountId). */
  pageId: string;
  token: string;
  /** The permissions stored when the Page was connected (empty on rows saved before they were recorded). */
  scopes: string[];
}

/** Load a usable Facebook Page credential (the row whose account id is a page). */
export async function loadFbCred(tenantId: string): Promise<FbCred | null> {
  // A Page credential's providerAccountId is a bare page id; the ads System-User
  // credential uses an `act_...` id — exclude that here.
  const cred = await db.oAuthCredential.findFirst({
    where: {
      tenantId,
      provider: "META_FACEBOOK",
      NOT: { providerAccountId: { startsWith: "act_" } },
      ...unexpired(), // page tokens don't refresh — an expired row means reconnect
      ...accountWhere("META_FACEBOOK"),
    },
    orderBy: newestFirst,
  });
  if (!cred) return null;
  try {
    return { id: cred.id, pageId: cred.providerAccountId, token: vaultDecrypt(cred.tokenEncrypted), scopes: cred.scopes ?? [] };
  } catch {
    return null;
  }
}

export interface FbPublishInput {
  message: string;
  /** Public https URL of the asset Facebook will pull (optional for text posts). */
  mediaUrl?: string;
  mediaType?: "IMAGE" | "VIDEO";
  /** FEED (default): a normal Page post. STORY: a 24-hour Page Story (needs one photo or video; the message is not sent). */
  surface?: "FEED" | "STORY";
  /**
   * A post with several photos (2 to 10), in order; the first item is also mediaUrl. Pictures only: Facebook cannot combine a video
   * with photos in a Page post, so a list with a video is refused here as well as in publish-core.
   */
  items?: { mediaUrl: string; mediaType: "IMAGE" | "VIDEO" }[];
  /**
   * What a feed VIDEO becomes. Missing = VIDEO, the plain /videos post, so every older caller is unchanged. AUTO = a Reel when the file is
   * a vertical 3-90 s video and the Page still has Reels left today, else a plain video. REEL = a Reel or an error in words.
   */
  videoFormat?: FbVideoFormat;
  /** The video was made by AI (Facebook's is_ai_generated label on a Reel). */
  aiGenerated?: boolean;
  /** Reels only. PUBLISHED (default) goes live now; DRAFT is kept in the Page's drafts; SCHEDULED needs `scheduledAt`. */
  reelState?: "PUBLISHED" | "DRAFT" | "SCHEDULED";
  /** Reels only, with reelState SCHEDULED: when, 10 minutes to 29 days from now. */
  scheduledAt?: Date;
  /** What is already known about the video (from the composer or a probe), so the file is not looked at again. */
  videoInfo?: VideoInfo | null;
}

/** The Page's permalink for a post, when Facebook gives one (best effort: a failure here never turns a live post into a failure). */
async function permalinkOf(id: string, token: string): Promise<string | undefined> {
  try {
    const p = await fetch(`${FB_V}/${id}?fields=permalink_url&access_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    }).then((r) => r.json());
    return p?.permalink_url ? (p.permalink_url.startsWith("http") ? p.permalink_url : `https://www.facebook.com${p.permalink_url}`) : undefined;
  } catch {
    return undefined;
  }
}

const isTimeout = (err: unknown) => err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

const FORM = { "Content-Type": "application/x-www-form-urlencoded" } as const;

/** A step that may fail, and say what failed: the error is already worded for the person. */
class StoryStepError extends Error {}

/** One Graph call of a Story. Throws StoryStepError on a Graph error; a timeout/abort passes through untouched. */
async function storyCall(label: string, url: string, init: RequestInit, timeoutMs: number, what = "story"): Promise<Record<string, unknown>> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || (j as { error?: unknown }).error) {
    throw new StoryStepError(`Facebook ${what} ${label} ${res.status}: ${JSON.stringify((j as { error?: unknown }).error ?? j).slice(0, 250)}`);
  }
  return j;
}

/**
 * Post one photo or video as a Page Story. Nothing is live until the last call (`photo_stories` / the `finish` phase), so a timeout
 * or failure in an earlier step is a plain failure; only a cut-off last call may have gone through, and that one sets the doubt box.
 */
async function publishFacebookStory(cred: FbCred, content: FbPublishInput): Promise<PublishResult> {
  const mediaUrl = content.mediaUrl;
  if (!mediaUrl || !/^https:\/\//i.test(mediaUrl)) return { ok: false, error: "A Facebook story needs a photo or video with a public https URL." };
  const isVideo = content.mediaType === "VIDEO";
  const base = `${FB_V}/${cred.pageId}`;
  let finishing = false;
  try {
    let j: Record<string, unknown>;
    if (isVideo) {
      const start = await storyCall(
        "start",
        `${base}/video_stories`,
        { method: "POST", headers: FORM, body: new URLSearchParams({ upload_phase: "start", access_token: cred.token }).toString() },
        CALL_TIMEOUT_MS,
      );
      const videoId = start.video_id ? String(start.video_id) : "";
      const uploadUrl = typeof start.upload_url === "string" ? start.upload_url : "";
      if (!videoId || !/^https:\/\//i.test(uploadUrl)) {
        return { ok: false, error: `Facebook story start: no upload address came back: ${JSON.stringify(start).slice(0, 200)}` };
      }
      // Facebook pulls the file itself from our public URL; the answer comes after it has fetched the whole video.
      await storyCall(
        "upload",
        uploadUrl,
        { method: "POST", headers: { Authorization: `OAuth ${cred.token}`, file_url: mediaUrl } },
        VIDEO_TIMEOUT_MS,
      );
      finishing = true;
      j = await storyCall(
        "finish",
        `${base}/video_stories`,
        { method: "POST", headers: FORM, body: new URLSearchParams({ upload_phase: "finish", video_id: videoId, access_token: cred.token }).toString() },
        CALL_TIMEOUT_MS,
      );
    } else {
      // The picture is uploaded unpublished (it would be a feed post otherwise), then turned into the story.
      const photo = await storyCall(
        "photo",
        `${base}/photos`,
        { method: "POST", headers: FORM, body: new URLSearchParams({ url: mediaUrl, published: "false", access_token: cred.token }).toString() },
        CALL_TIMEOUT_MS,
      );
      const photoId = photo.id ? String(photo.id) : "";
      if (!photoId) return { ok: false, error: `Facebook story photo: no photo id came back: ${JSON.stringify(photo).slice(0, 200)}` };
      finishing = true;
      j = await storyCall(
        "photo_stories",
        `${base}/photo_stories`,
        { method: "POST", headers: FORM, body: new URLSearchParams({ photo_id: photoId, access_token: cred.token }).toString() },
        CALL_TIMEOUT_MS,
      );
    }
    if (j.success !== true && !j.post_id) {
      return { ok: false, error: `Facebook story ${isVideo ? "finish" : "photo_stories"}: not confirmed: ${JSON.stringify(j).slice(0, 200)}` };
    }

    // The story is live from here on: nothing below may turn that into a reported failure.
    await db.oAuthCredential.update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    const externalId = j.post_id ? String(j.post_id) : undefined;
    return { ok: true, externalId, permalinkUrl: externalId ? await permalinkOf(externalId, cred.token) : undefined };
  } catch (err) {
    if (isTimeout(err)) {
      if (finishing) {
        const box = doubtStore.getStore();
        if (box) box.inDoubt = true;
        return { ok: false, error: "Facebook did not answer in time; the story may still have gone through." };
      }
      return { ok: false, error: "Facebook did not answer in time while preparing the story — retry shortly." };
    }
    return { ok: false, error: err instanceof Error ? err.message : "Facebook call failed" };
  }
}

/**
 * Post several photos as one Page post: every photo is uploaded unpublished (in parallel), then one /feed call attaches them in order.
 * Nothing is live until that last call, so a timeout or failure while uploading is a plain failure (Facebook drops unpublished photos);
 * only a cut-off /feed call may have gone through, and that one sets the doubt box.
 */
async function publishFacebookPhotos(cred: FbCred, content: FbPublishInput, items: NonNullable<FbPublishInput["items"]>): Promise<PublishResult> {
  if (items.some((i) => i.mediaType !== "IMAGE")) {
    return { ok: false, error: "A Facebook post with several files takes photos only; a video cannot be combined with photos." };
  }
  if (items.length > CAROUSEL_MAX) return { ok: false, error: `A Facebook post takes at most ${CAROUSEL_MAX} photos.` };
  if (items.some((i) => !/^https:\/\//i.test(i.mediaUrl))) return { ok: false, error: "Facebook needs a public https URL for every photo." };
  const base = `${FB_V}/${cred.pageId}`;
  let posting = false;
  try {
    const ids = await Promise.all(
      items.map(async (item, n) => {
        const photo = await storyCall(
          `photo ${n + 1}`,
          `${base}/photos`,
          { method: "POST", headers: FORM, body: new URLSearchParams({ url: item.mediaUrl, published: "false", access_token: cred.token }).toString() },
          PHOTO_TIMEOUT_MS,
          "post",
        );
        const id = photo.id ? String(photo.id) : "";
        if (!id) throw new StoryStepError(`Facebook photo ${n + 1}: no photo id came back: ${JSON.stringify(photo).slice(0, 200)}`);
        return id;
      }),
    );
    posting = true;
    const j = await storyCall(
      "feed",
      `${base}/feed`,
      {
        method: "POST",
        headers: FORM,
        body: new URLSearchParams({
          message: content.message.slice(0, 5000),
          attached_media: JSON.stringify(ids.map((id) => ({ media_fbid: id }))),
          access_token: cred.token,
        }).toString(),
      },
      CALL_TIMEOUT_MS,
      "post",
    );
    const externalId = j.id ? String(j.id) : j.post_id ? String(j.post_id) : "";
    if (!externalId) return { ok: false, error: `Facebook publish: not confirmed: ${JSON.stringify(j).slice(0, 200)}` };

    // The post is live from here on: nothing below may turn that into a reported failure.
    await db.oAuthCredential.update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    return { ok: true, externalId, permalinkUrl: await permalinkOf(externalId, cred.token) };
  } catch (err) {
    if (isTimeout(err)) {
      if (posting) {
        const box = doubtStore.getStore();
        if (box) box.inDoubt = true;
        return { ok: false, error: "Facebook did not answer in time; the post may still have gone through." };
      }
      return { ok: false, error: "Facebook did not answer in time while uploading the photos — retry shortly." };
    }
    return { ok: false, error: err instanceof Error ? err.message : "Facebook call failed" };
  }
}

/** How long a Reel is polled after the finish call, in total: it is already accepted, so this only catches a processing failure early. */
const REEL_POLLS = 4;
const REEL_POLL_EVERY_MS = 4_000;

/**
 * Post a vertical video as a Reel. Nothing is live until the finish call, so a timeout or failure before it is a plain failure; only a
 * cut-off finish call may have gone through (doubt box). The status polling afterwards never turns an accepted Reel into a failure,
 * except when Facebook says outright that processing or publishing failed.
 */
async function publishFacebookReel(cred: FbCred, content: FbPublishInput): Promise<PublishResult> {
  const mediaUrl = content.mediaUrl;
  if (!mediaUrl || !/^https:\/\//i.test(mediaUrl)) return { ok: false, error: "A Facebook Reel needs a video with a public https URL." };
  const state = content.reelState ?? "PUBLISHED";
  if (state === "SCHEDULED") {
    const lead = content.scheduledAt ? content.scheduledAt.getTime() - Date.now() : 0;
    if (lead < 10 * 60_000 || lead > 29 * 24 * 3_600_000) return { ok: false, error: "A scheduled Facebook Reel must be 10 minutes to 29 days ahead." };
  }
  const base = `${FB_V}/${cred.pageId}`;
  let finishing = false;
  try {
    const start = await storyCall(
      "start",
      `${base}/video_reels`,
      { method: "POST", headers: FORM, body: new URLSearchParams({ upload_phase: "start", access_token: cred.token }).toString() },
      CALL_TIMEOUT_MS,
      "reel",
    );
    const videoId = start.video_id ? String(start.video_id) : "";
    const uploadUrl = typeof start.upload_url === "string" ? start.upload_url : "";
    if (!videoId || !/^https:\/\//i.test(uploadUrl)) {
      return { ok: false, error: `Facebook reel start: no upload address came back: ${JSON.stringify(start).slice(0, 200)}` };
    }
    // Facebook pulls the file itself from our public URL; the answer comes after it has fetched the whole video.
    const up = await storyCall(
      "upload",
      uploadUrl,
      { method: "POST", headers: { Authorization: `OAuth ${cred.token}`, file_url: mediaUrl } },
      VIDEO_TIMEOUT_MS,
      "reel",
    );
    if (up.success === false) return { ok: false, error: `Facebook reel upload: not accepted: ${JSON.stringify(up).slice(0, 200)}` };
    const finish: Record<string, string> = {
      upload_phase: "finish",
      video_id: videoId,
      video_state: state,
      description: content.message.slice(0, 5000),
      access_token: cred.token,
    };
    if (content.aiGenerated) finish.is_ai_generated = "true";
    if (state === "SCHEDULED" && content.scheduledAt) finish.scheduled_publish_time = String(Math.floor(content.scheduledAt.getTime() / 1000));
    finishing = true;
    const j = await storyCall("finish", `${base}/video_reels`, { method: "POST", headers: FORM, body: new URLSearchParams(finish).toString() }, CALL_TIMEOUT_MS, "reel");
    if (j.success !== true) return { ok: false, error: `Facebook reel finish: not confirmed: ${JSON.stringify(j).slice(0, 200)}` };

    // The Reel is accepted from here on: nothing below may turn that into a reported failure, except Facebook saying it failed.
    await db.oAuthCredential.update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    for (let i = 0; i < REEL_POLLS; i++) {
      await new Promise((r) => setTimeout(r, REEL_POLL_EVERY_MS));
      try {
        const answer = await fetch(`${FB_V}/${videoId}?fields=status&access_token=${encodeURIComponent(cred.token)}`, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }).then((r) => r.json());
        const status = readReelStatus(answer);
        if (status.state === "error") return { ok: false, error: `Facebook could not process the Reel: ${status.detail ?? "error"}` };
        if (status.state === "live") break;
      } catch {
        break; // an unreadable status is not a failure
      }
    }
    return { ok: true, externalId: videoId, permalinkUrl: state === "PUBLISHED" ? await permalinkOf(videoId, cred.token) : undefined, reel: cred.pageId };
  } catch (err) {
    if (isTimeout(err)) {
      if (finishing) {
        const box = doubtStore.getStore();
        if (box) box.inDoubt = true;
        return { ok: false, error: "Facebook did not answer in time; the Reel may still have gone through." };
      }
      return { ok: false, error: "Facebook did not answer in time while preparing the Reel — retry shortly." };
    }
    return { ok: false, error: err instanceof Error ? err.message : "Facebook call failed" };
  }
}

/**
 * Should this feed video go out as a Reel? "reel" with a file to publish, "video" for the plain post, or an error in words
 * (only for an explicit REEL that cannot be one). AUTO never fails: anything doubtful stays a plain video, as before Reels existed.
 */
async function chooseVideoKind(tenantId: string, cred: FbCred, content: FbPublishInput): Promise<{ kind: "reel" | "video" } | { error: string }> {
  const format = content.videoFormat ?? "VIDEO";
  if (format === "VIDEO" || !reelsEnabled()) {
    return format === "REEL" ? { error: "Facebook Reels are switched off at the moment." } : { kind: "video" };
  }
  const info = content.videoInfo !== undefined ? content.videoInfo : await probeMp4(content.mediaUrl!);
  if (info) {
    const fit = reelFit(info);
    if (!fit.fits) return format === "REEL" ? { error: reelRefusal(fit.reason) } : { kind: "video" };
  } else if (format === "AUTO") {
    return { kind: "video" }; // unknown shape: never guess a Reel
  }
  try {
    if ((await reelsInLast24h(tenantId, cred.pageId)) >= REEL_DAILY_LIMIT) {
      return format === "REEL" ? { error: `This Page has reached Facebook's limit of ${REEL_DAILY_LIMIT} Reels in 24 hours — try again later.` } : { kind: "video" };
    }
  } catch {
    // The count is a guard, not a gate: when it cannot be read, an AUTO video stays a plain video and a chosen Reel goes ahead.
    if (format === "AUTO") return { kind: "video" };
  }
  return { kind: "reel" };
}

export async function publishToFacebookPage(
  tenantId: string,
  content: FbPublishInput,
): Promise<PublishResult> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, error: "Facebook Page not connected (or token expired — reconnect)" };

  // Several photos: one post with all of them. A story is always one file, so a list never reaches the story path.
  if (content.items && content.items.length >= 2) {
    if (content.surface === "STORY") return { ok: false, error: "A Facebook story takes exactly one photo or one video." };
    return publishFacebookPhotos(cred, content, content.items);
  }

  // A story has no caption and no link, and no text-only form: it is one photo or one video.
  if (content.surface === "STORY") return publishFacebookStory(cred, content);

  const hasMedia = !!content.mediaUrl && /^https:\/\//i.test(content.mediaUrl);
  const isVideo = content.mediaType === "VIDEO";

  // A vertical short video is a Reel (when asked for, or when AUTO finds it fits); everything else is posted as before.
  if (hasMedia && isVideo && content.videoFormat && content.videoFormat !== "VIDEO") {
    const choice = await chooseVideoKind(tenantId, cred, content);
    if ("error" in choice) return { ok: false, error: choice.error };
    if (choice.kind === "reel") return publishFacebookReel(cred, content);
  }

  let endpoint: string;
  const params: Record<string, string> = { access_token: cred.token };
  if (hasMedia && isVideo) {
    endpoint = `${FB_V}/${cred.pageId}/videos`;
    params.file_url = content.mediaUrl!;
    params.description = content.message.slice(0, 5000);
  } else if (hasMedia) {
    endpoint = `${FB_V}/${cred.pageId}/photos`;
    params.url = content.mediaUrl!;
    params.caption = content.message.slice(0, 5000);
    params.published = "true";
  } else {
    endpoint = `${FB_V}/${cred.pageId}/feed`;
    params.message = content.message.slice(0, 5000);
  }

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(hasMedia && isVideo ? VIDEO_TIMEOUT_MS : CALL_TIMEOUT_MS),
    });
    const j = await res.json();
    // feed → {id}; photos → {id, post_id}; videos → {id}
    const externalId: string | undefined = j?.post_id ?? j?.id;
    if (!res.ok || !externalId) {
      return { ok: false, error: `Facebook publish ${res.status}: ${JSON.stringify(j?.error ?? j).slice(0, 250)}` };
    }

    // The post is live from here on: nothing below may turn that into a reported failure.
    await db.oAuthCredential.update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);

    // The permalink is nice-to-have.
    const permalinkUrl = await permalinkOf(String(externalId), cred.token);

    return { ok: true, externalId: String(externalId), permalinkUrl };
  } catch (err) {
    if (isTimeout(err)) {
      const box = doubtStore.getStore();
      if (box) box.inDoubt = true;
      return { ok: false, error: "Facebook did not answer in time; the post may still have gone through." };
    }
    return { ok: false, error: err instanceof Error ? err.message : "Facebook call failed" };
  }
}
