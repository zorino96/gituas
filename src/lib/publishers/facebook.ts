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
import type { PublishResult } from "./index";

export const FB_V = "https://graph.facebook.com/v25.0";

/** No Graph call in the publish path may hang longer than this. */
const CALL_TIMEOUT_MS = 15_000;
/** A video is answered only after Facebook has pulled the whole file, so that one call gets longer. */
const VIDEO_TIMEOUT_MS = 45_000;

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
}

export async function publishToFacebookPage(
  tenantId: string,
  content: FbPublishInput,
): Promise<PublishResult> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, error: "Facebook Page not connected (or token expired — reconnect)" };

  const hasMedia = !!content.mediaUrl && /^https:\/\//i.test(content.mediaUrl);
  const isVideo = content.mediaType === "VIDEO";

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

    let permalinkUrl: string | undefined;
    try {
      const p = await fetch(
        `${FB_V}/${externalId}?fields=permalink_url&access_token=${encodeURIComponent(cred.token)}`,
        { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) },
      ).then((r) => r.json());
      permalinkUrl = p?.permalink_url
        ? (p.permalink_url.startsWith("http") ? p.permalink_url : `https://www.facebook.com${p.permalink_url}`)
        : undefined;
    } catch {
      /* permalink is nice-to-have */
    }

    return { ok: true, externalId: String(externalId), permalinkUrl };
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      const box = doubtStore.getStore();
      if (box) box.inDoubt = true;
      return { ok: false, error: "Facebook did not answer in time; the post may still have gone through." };
    }
    return { ok: false, error: err instanceof Error ? err.message : "Facebook call failed" };
  }
}
