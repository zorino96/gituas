// ---------------------------------------------------------------------------
//  Instagram (Instagram API with Instagram Login) — content publishing
// ---------------------------------------------------------------------------
//
//  Flow (https://developers.facebook.com/docs/instagram-platform/content-publishing/):
//    1. POST /{IG_USER_ID}/media            — create a container (REELS/IMAGE/
//       STORIES); Meta pulls the asset from any public https URL.
//       A carousel (2-10 items): one child container per item (is_carousel_item=true;
//       video children are polled until FINISHED), then a CAROUSEL container with
//       children=<ids> and the caption; that container is polled and published below.
//    2. GET  /{container}?fields=status_code — poll until FINISHED (video only;
//       image containers are ready immediately)
//    3. POST /{IG_USER_ID}/media_publish     — go live
//
//  Tokens are long-lived (60 days) and self-refreshing: there is no
//  refresh_token. We swap in a fresh token when the current one nears expiry
//  (must be >=24h old and not yet expired — an expired token is unrecoverable).
//
//  loadCred/lazyRefresh/getIgCred + the V host constant are shared with the
//  engagement layer (comments, DMs, insights) in ./instagram-engage.ts.

import { db } from "@/lib/db";
import { accountWhere } from "@/lib/oauth/account-scope";
import { vaultDecrypt, vaultEncrypt } from "@/lib/vault";
import { newestFirst, unexpired } from "@/lib/oauth/pick";
import { CAROUSEL_MAX } from "@/lib/merchant/carousel";
import { igOptionParams, type IgPostOptions } from "./instagram-options";
import { ACCOUNT_UNREAD, apiErrorText, NEVER_SENT, neverSent } from "./failure";
import { markInDoubt } from "./in-doubt";
import type { PublishResult } from "./index";

export const HOST = "https://graph.instagram.com";
export const V = `${HOST}/v25.0`;

/** No Graph call in the publish path may hang longer than this. */
const CALL_TIMEOUT_MS = 15_000;
/** Under a deadline, the calls a post can do without (the quota look-up, the permalink) get this at most. */
const ASIDE_TIMEOUT_MS = 5_000;
/** The container is asked for its status this often, at most this many times. */
const POLL_EVERY_MS = 5_000;
const MAX_POLLS = 9;
/** Under a deadline, media_publish is only sent with this much of it left. */
const PUBLISH_RESERVE_MS = 8_000;

export interface IgCred {
  id: string;
  igUserId: string;
  token: string;
  expiresAt: Date | null;
}

export async function loadCred(tenantId: string): Promise<IgCred | null> {
  // An expired Instagram token is unrecoverable — lazyRefresh below needs a
  // live one to trade in — so skip those rows rather than picking one and
  // rejecting it.
  const cred = await db.oAuthCredential.findFirst({
    where: { tenantId, provider: "META_INSTAGRAM", ...unexpired(), ...accountWhere("META_INSTAGRAM") },
    orderBy: newestFirst,
  });
  if (!cred) return null;
  try {
    return {
      id: cred.id,
      igUserId: cred.providerAccountId,
      token: vaultDecrypt(cred.tokenEncrypted),
      expiresAt: cred.expiresAt,
    };
  } catch {
    return null;
  }
}

/** Load + auto-refresh a usable Instagram credential, or null if reconnect is needed. */
export async function getIgCred(tenantId: string): Promise<IgCred | null> {
  const cred = await loadCred(tenantId);
  return cred ? lazyRefresh(cred) : null;
}

/** Trade the current token for a fresh 60-day one now. Returns null when Instagram refuses or cannot be reached. */
export async function refreshIgToken(cred: IgCred): Promise<IgCred | null> {
  try {
    const r = await fetch(
      `${HOST}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(cred.token)}`,
      { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) },
    );
    const j = await r.json();
    if (r.ok && j?.access_token) {
      const expiresAt = j.expires_in ? new Date(Date.now() + j.expires_in * 1000) : null;
      await db.oAuthCredential.update({
        where: { id: cred.id },
        data: { tokenEncrypted: vaultEncrypt(j.access_token), expiresAt },
      });
      return { ...cred, token: j.access_token, expiresAt };
    }
  } catch {
    /* the caller keeps the current token */
  }
  return null;
}

/** Swap in a fresh 60-day token when within 10 days of expiry. */
export async function lazyRefresh(cred: IgCred): Promise<IgCred> {
  const TEN_DAYS = 10 * 24 * 60 * 60 * 1000;
  if (!cred.expiresAt || cred.expiresAt.getTime() - Date.now() > TEN_DAYS) return cred;
  return (await refreshIgToken(cred)) ?? cred; // keep the current token — it is still valid
}

export interface IgPublishInput {
  caption: string;
  /** Public https URL of the asset Meta will pull. */
  mediaUrl: string;
  /** Source asset kind — picks image_url vs video_url + container type. */
  mediaType: "IMAGE" | "VIDEO";
  /** FEED (default): a Reel for video / single photo for image. STORY: a Story. */
  surface?: "FEED" | "STORY";
  /**
   * A carousel (2 to 10 items, pictures and videos mixed), in order; the first item is also mediaUrl / mediaType.
   * Each item becomes a carousel child, then one CAROUSEL container (with the caption) is polled and published like a Reel.
   * Never combined with a story.
   */
  items?: { mediaUrl: string; mediaType: "IMAGE" | "VIDEO" }[];
  /**
   * The optional settings of ONE photo, Reel or Story (cover, collaborators, tags, alt text, AI label, location, trial Reel, audio name; see
   * instagram-options.ts). A carousel ignores them. A choice that cannot be sent is refused in words before anything is created.
   */
  options?: IgPostOptions;
}

/** Instagram says FINISHED and then "Media ID is not available" (9007 / 2207027) for a moment: nothing was published, and asking again is safe. */
export function igNotReadyYet(error: unknown): boolean {
  const e = error as { code?: unknown; error_subcode?: unknown } | null | undefined;
  return e?.code === 9007 || e?.error_subcode === 2207027;
}
/** How often media_publish is sent while Instagram answers "not ready yet". */
const PUBLISH_TRIES = 3;

/** A carousel step that failed and says what failed (the text is already for the person). */
class CarouselStepError extends Error {}

/**
 * Publish one photo, Reel, Story or carousel. Every Graph call times out after 15 s.
 *
 * `deadlineMs` is how long the whole publish may take, for a caller with a hard limit of its
 * own (the shop autopilot gives it one). Under it the container is polled only while there
 * is still time to publish, and media_publish is not sent at all once too little is left: a
 * post that goes out after the caller stopped listening would never be recorded. Without it
 * the publish waits for the container as it always did (up to about 45 s).
 */
/** Instagram's own limits for a video sent by the API: a Reel up to 300 MB, a story up to 100 MB. */
export const IG_REEL_MAX_BYTES = 300 * 1024 * 1024;
export const IG_STORY_MAX_BYTES = 100 * 1024 * 1024;

/**
 * The sentence for a video Instagram would refuse for its size, said before any container is made; null when it fits or its size could
 * not be read (Instagram then decides, as before).
 */
export async function igVideoTooBig(url: string, story: boolean, signal: AbortSignal): Promise<string | null> {
  try {
    const r = await fetch(url, { method: "HEAD", signal });
    const size = Number(r.headers.get("content-length"));
    const max = story ? IG_STORY_MAX_BYTES : IG_REEL_MAX_BYTES;
    if (!r.ok || !Number.isFinite(size) || size <= max) return null;
    return `This video is ${Math.round(size / 1048576)} MB, and Instagram takes a ${story ? "story" : "Reel"} video of at most ${max / 1048576} MB. Send a shorter or smaller video; Facebook, TikTok and YouTube take this one.`;
  } catch {
    return null;
  }
}

export async function publishToInstagram(
  tenantId: string,
  content: IgPublishInput,
  deadlineMs?: number,
): Promise<PublishResult> {
  const until = deadlineMs === undefined ? Infinity : Date.now() + deadlineMs;
  const left = () => until - Date.now();
  /** The timeout for one call: 15 s, or what is left of the deadline when that is less. */
  const timeout = (most = CALL_TIMEOUT_MS) => AbortSignal.timeout(Math.max(1_000, Math.min(most, left())));
  const aside = () => timeout(until === Infinity ? CALL_TIMEOUT_MS : ASIDE_TIMEOUT_MS);

  let cred: IgCred | null;
  try {
    cred = await loadCred(tenantId);
  } catch {
    return { ok: false, error: ACCOUNT_UNREAD };
  }
  if (!cred) return { ok: false, error: "Instagram not connected (or token expired — reconnect)" };
  if (!/^https:\/\//i.test(content.mediaUrl)) {
    return { ok: false, error: "Instagram needs a public https media URL" };
  }
  cred = await lazyRefresh(cred);

  // Pre-flight: accounts are capped (currently 100 API posts / 24h moving window)
  try {
    const q = await fetch(
      `${V}/${cred.igUserId}/content_publishing_limit?fields=quota_usage,config&access_token=${encodeURIComponent(cred.token)}`,
      { signal: aside() },
    ).then((r) => r.json());
    const usage = q?.data?.[0]?.quota_usage;
    const total = q?.data?.[0]?.config?.quota_total;
    if (typeof usage === "number" && typeof total === "number" && usage >= total) {
      return { ok: false, error: `Instagram publish quota reached (${usage}/${total} per 24h)` };
    }
  } catch {
    /* quota check is best-effort */
  }

  // A carousel is its own list of items; a list of one is the single post it always was (publish-core sends none).
  const carousel = content.items && content.items.length >= 2 ? content.items : null;
  if (carousel) {
    if (content.surface === "STORY") return { ok: false, error: "An Instagram story takes exactly one photo or one video." };
    if (carousel.length > CAROUSEL_MAX) return { ok: false, error: `An Instagram carousel takes at most ${CAROUSEL_MAX} items.` };
    if (carousel.some((i) => !/^https:\/\//i.test(i.mediaUrl))) return { ok: false, error: "Instagram needs a public https media URL for every item" };
  }

  // 1. Create the container. The media_type + url field depend on the asset:
  //    video → REELS (or STORIES); image → omit media_type for a feed photo,
  //    STORIES for a story. Stories take no caption / share_to_feed.
  //    A carousel: every item is a child container, then one CAROUSEL container holds them.
  const isVideo = !carousel && content.mediaType === "VIDEO";
  const isStory = content.surface === "STORY";
  if (isVideo) {
    const problem = await igVideoTooBig(content.mediaUrl, isStory, aside());
    if (problem) return { ok: false, error: problem };
  }
  const mediaType = isStory ? "STORIES" : isVideo ? "REELS" : undefined;
  const params: Record<string, string> = {
    [isVideo ? "video_url" : "image_url"]: content.mediaUrl,
    access_token: cred.token,
  };
  if (mediaType) params.media_type = mediaType;
  if (!isStory) {
    params.caption = content.caption.slice(0, 2200);
    if (isVideo) params.share_to_feed = "true";
  }
  // The optional settings of a single post (never of a carousel): a wrong choice stops the post before anything is created.
  if (content.options && !carousel) {
    const extra = igOptionParams(content.options, isStory ? "STORY" : isVideo ? "REEL" : "IMAGE");
    if (extra.problems.length) return { ok: false, error: extra.problems.join(" ") };
    Object.assign(params, extra.params);
  }

  /** The polls used so far, children of a carousel included: the whole publish stays inside one budget. */
  let polls = 0;
  const post = (path: string, form: Record<string, string>) =>
    fetch(`${V}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: timeout(),
    });
  const statusOf = async (id: string, token: string): Promise<string | null> => {
    try {
      const s = await fetch(`${V}/${id}?fields=status_code&access_token=${encodeURIComponent(token)}`, { signal: timeout() }).then((r) => r.json());
      return typeof s?.status_code === "string" ? s.status_code : null;
    } catch {
      return null; // transient — keep polling
    }
  };

  let containerId: string;
  try {
    if (carousel) {
      const token = cred.token;
      // The children, all at once; each is one call of its own.
      const childIds = await Promise.all(
        carousel.map(async (item, n) => {
          const video = item.mediaType === "VIDEO";
          const res = await post(`${cred.igUserId}/media`, {
            is_carousel_item: "true",
            [video ? "video_url" : "image_url"]: item.mediaUrl,
            ...(video ? { media_type: "VIDEO" } : {}),
            access_token: token,
          });
          const j = await res.json();
          if (!res.ok || !j?.id) throw new CarouselStepError(`Instagram carousel item ${n + 1} ${res.status}: ${apiErrorText(j)}`);
          return String(j.id);
        }),
      );
      // A video child must be FINISHED before the carousel is made (a picture child is ready at once). Polled together, like a Reel.
      const waiting = new Map(carousel.flatMap((item, n) => (item.mediaType === "VIDEO" ? [[childIds[n], n + 1] as const] : [])));
      while (waiting.size && polls < MAX_POLLS && left() >= POLL_EVERY_MS + PUBLISH_RESERVE_MS) {
        await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
        polls++;
        await Promise.all(
          [...waiting].map(async ([id, n]) => {
            const s = await statusOf(id, token);
            if (s === "FINISHED") waiting.delete(id);
            else if (s && s !== "IN_PROGRESS") throw new CarouselStepError(`Instagram carousel item ${n} status: ${s}`);
          }),
        );
      }
      // A carousel made from a video that is still processing ends in ERROR (both that had to wait did, December 2026). So its
      // items are parked, and the every-minute cron makes the carousel once they are all ready.
      if (waiting.size) {
        return {
          ok: false,
          error: `Instagram container ${childIds[0]} still processing — retry the publish shortly`,
          pending: { containerId: childIds[0], accountId: cred.igUserId, carousel: { children: childIds, caption: content.caption.slice(0, 2200) } },
        };
      }
      const made = await post(`${cred.igUserId}/media`, {
        media_type: "CAROUSEL",
        children: childIds.join(","),
        caption: content.caption.slice(0, 2200),
        access_token: token,
      });
      const madeJson = await made.json();
      if (!made.ok || !madeJson?.id) {
        return {
          ok: false,
          error: `Instagram carousel container ${made.status}: ${apiErrorText(madeJson)}`,
        };
      }
      containerId = String(madeJson.id);
    } else {
      const containerRes = await post(`${cred.igUserId}/media`, params);
      const containerJson = await containerRes.json();
      if (!containerRes.ok || !containerJson?.id) {
        return {
          ok: false,
          error: `Instagram container ${containerRes.status}: ${apiErrorText(containerJson)}`,
        };
      }
      containerId = String(containerJson.id);
    }
  } catch (err) {
    if (err instanceof CarouselStepError) return { ok: false, error: err.message };
    // Nothing is live yet: a container that was never published is simply dropped by Meta.
    return { ok: false, error: "Instagram did not answer while preparing the post — retry shortly" };
  }

  // 2. Poll until FINISHED. Images are usually ready on the first check; videos
  //    take longer. Bounded (~45s) to stay inside serverless limits, and under a
  //    deadline only for as long as there is still time left to publish.
  let status = "IN_PROGRESS";
  for (let i = 0; polls < MAX_POLLS && status === "IN_PROGRESS"; i++, polls++) {
    const pause = i > 0 || isVideo ? POLL_EVERY_MS : 0;
    if (left() < pause + PUBLISH_RESERVE_MS) break;
    if (pause) await new Promise((r) => setTimeout(r, pause));
    try {
      const s = await fetch(
        `${V}/${containerId}?fields=status_code&access_token=${encodeURIComponent(cred.token)}`,
        { signal: timeout() },
      ).then((r) => r.json());
      status = s?.status_code ?? status;
    } catch {
      /* transient — keep polling */
    }
  }
  if (status !== "FINISHED") {
    return {
      ok: false,
      error:
        status === "IN_PROGRESS"
          ? `Instagram container ${containerId} still processing — retry the publish shortly`
          : `Instagram container ${containerId} status: ${status}`,
      // Still processing: the caller can park it and publish once Instagram is done.
      ...(status === "IN_PROGRESS" ? { pending: { containerId, accountId: cred.igUserId } } : {}),
    };
  }

  // 3. Publish. Under a deadline this is only sent with time enough to hear the answer.
  if (left() < PUBLISH_RESERVE_MS) {
    return {
      ok: false,
      error: `Instagram container ${containerId} was ready too late to publish in time — retry the publish shortly`,
      pending: { containerId, accountId: cred.igUserId },
    };
  }
  let mediaId: string;
  try {
    let pub: { id?: unknown; error?: unknown } | null = null;
    for (let n = 1; ; n++) {
      const pubRes = await fetch(`${V}/${cred.igUserId}/media_publish`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ creation_id: containerId, access_token: cred.token }).toString(),
        signal: timeout(),
      });
      pub = await pubRes.json();
      if (pubRes.ok && pub?.id) break;
      if (!igNotReadyYet(pub?.error)) return { ok: false, error: `Instagram publish ${pubRes.status}: ${apiErrorText(pub)}` };
      if (n >= PUBLISH_TRIES || left() < POLL_EVERY_MS + PUBLISH_RESERVE_MS) {
        // Still not ready: the caller parks it and the cron publishes it.
        return {
          ok: false,
          error: `Instagram container ${containerId} is not ready to publish yet — retry the publish shortly`,
          pending: { containerId, accountId: cred.igUserId },
        };
      }
      await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
    }
    mediaId = String(pub.id);
  } catch (err) {
    // No connection was made: the container is untouched, so the caller parks it like one that is not ready yet.
    if (neverSent(err)) return { ok: false, error: `Instagram ${NEVER_SENT}`, pending: { containerId, accountId: cred.igUserId } };
    // The request was sent and no answer came: the post may be live all the same, so nobody may repeat it blindly.
    markInDoubt();
    return { ok: false, error: "Instagram did not answer the publish call — check the account before posting again" };
  }

  // The post is live from here on: nothing below may turn that into a reported failure.
  await db.oAuthCredential.update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);

  let permalinkUrl: string | undefined;
  try {
    const p = await fetch(
      `${V}/${mediaId}?fields=permalink&access_token=${encodeURIComponent(cred.token)}`,
      { signal: aside() },
    ).then((r) => r.json());
    permalinkUrl = p?.permalink ?? undefined;
  } catch {
    /* permalink is nice-to-have */
  }

  return { ok: true, externalId: mediaId, permalinkUrl };
}
