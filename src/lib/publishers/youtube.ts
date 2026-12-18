// ---------------------------------------------------------------------------
//  YouTube publishing — Google OAuth + YouTube Data API v3 (videos.insert)
// ---------------------------------------------------------------------------
//
//  Uploads a video to the connected channel. YouTube access tokens live only
//  1 hour, so we refresh with the stored refresh_token before each publish.
//
//  NOTE: while the Google Cloud project is unverified (pre-audit), the
//  youtube.upload scope forces uploaded videos to `private` regardless of the
//  requested privacyStatus. The owner + added test users can still upload; the
//  audit lifts the restriction for everyone else.

import { db } from "@/lib/db";
import { accountWhere } from "@/lib/oauth/account-scope";
import { vaultDecrypt, vaultEncrypt } from "@/lib/vault";
import { newestFirst, usableOrRefreshable } from "@/lib/oauth/pick";
import { ACCOUNT_UNREAD } from "./failure";
import type { PublishResult } from "./index";
import { isShortsFit, withShortsTag } from "./youtube-shorts";
import { openSource, resumableUpload } from "./youtube-resumable";

const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Return a currently-valid access token, refreshing via the refresh_token when
 *  the stored one is (near) expired. Persists the refreshed token.
 *  Shared with the integrations probe (lib/integrations/probe.ts). */
export async function validYouTubeToken(tenantId: string): Promise<string | null> {
  return (await youTubeCredential(tenantId).catch(() => null))?.token ?? null;
}

/** The connection to act with, and a live token for it (see validYouTubeToken). */
async function youTubeCredential(tenantId: string): Promise<{ id: string; token: string } | null> {
  // Expired rows stay eligible here — the refresh below trades them for a live
  // token — but a row with neither a live token nor a refresh token is dead.
  // A row whose channel could not be read when it was connected ("unknown") is never acted with.
  const cred = await db.oAuthCredential.findFirst({
    where: { tenantId, provider: "YOUTUBE", NOT: { providerAccountId: "unknown" }, ...usableOrRefreshable(), ...accountWhere("YOUTUBE") },
    orderBy: newestFirst,
  });
  if (!cred) return null;

  // Still valid (60s safety margin)?
  if (cred.expiresAt && cred.expiresAt.getTime() - Date.now() > 60_000) {
    try {
      return { id: cred.id, token: vaultDecrypt(cred.tokenEncrypted) };
    } catch {
      return null;
    }
  }

  // Expired → refresh.
  if (!cred.refreshTokenEncrypted) return null;
  // The same Google client the connection was made with (src/lib/oauth/registry.ts).
  const clientId = process.env.AUTH_GOOGLE_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET;
  if (!clientId || !clientSecret) return null;
  let refreshToken: string;
  try {
    refreshToken = vaultDecrypt(cred.refreshTokenEncrypted);
  } catch {
    return null;
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  // Google has trouble of its own: the connection is not broken, so the caller may ask again (only a clear refusal means "reconnect").
  if (res.status >= 500 || res.status === 429) throw new Error("Google did not answer the token refresh");
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.access_token) return null;

  await db.oAuthCredential.update({
    where: { id: cred.id },
    data: {
      tokenEncrypted: vaultEncrypt(j.access_token),
      expiresAt: j.expires_in ? new Date(Date.now() + j.expires_in * 1000) : null,
    },
  });
  return { id: cred.id, token: j.access_token as string };
}

/** What the owner or the AI app may set on an upload besides the title, the privacy and the audience (all optional, never forced). */
export interface YouTubeExtras {
  /** Search tags (at most 500 characters in all, see ytTagsProblem). */
  tags?: string[];
  /** A YouTube category id such as "22" (see YT_CATEGORIES). */
  categoryId?: string;
  /** The language of the title and description (BCP-47, for example "ckb" or "ar"). */
  defaultLanguage?: string;
  /** The language spoken in the video. */
  defaultAudioLanguage?: string;
  /** A paid product placement (a sponsor paid for the mention). A missing value is sent as false: since 2026-11-16 YouTube no longer assumes it. */
  paidPromotion?: boolean;
}

/**
 * The languages YouTube takes for a video (i18nLanguages, read 2026-12-18). It has no Kurdish code at all: an upload that named "ckb"
 * was refused whole (400 INVALID_REQUEST_METADATA). A language it does not know is left out, which only drops the optional label.
 */
const YT_LANGS = new Set(
  "af,am,ar,as,az,be,bg,bn,bs,ca,cs,da,de,el,en,en-GB,en-IN,es,es-419,es-US,et,eu,fa,fi,fil,fr,fr-CA,gl,gu,hi,hr,hu,hy,id,is,it,iw,ja,ka,kk,km,kn,ko,ky,lo,lt,lv,mk,ml,mn,mr,ms,my,ne,nl,no,or,pa,pl,pt,pt-PT,ro,ru,si,sk,sl,sq,sr,sr-Latn,sv,sw,ta,te,th,tr,uk,ur,uz,vi,zh-CN,zh-HK,zh-TW,zu".split(","),
);
/** The language as YouTube takes it (exactly, or its first part: "en-US" is "en", "he" is "iw"), or null when YouTube has none for it. */
export function youTubeLanguage(lang: string | undefined): string | null {
  const l = lang?.trim();
  if (!l) return null;
  if (YT_LANGS.has(l)) return l;
  const base = l.split(/[-_]/)[0].toLowerCase();
  const mapped = base === "he" ? "iw" : base;
  return YT_LANGS.has(mapped) ? mapped : null;
}

/** The metadata of a videos.insert call: the parts it needs and the video resource. Pure, so it is tested without a network. */
export function youTubeMetadata(content: { title: string; description: string; privacy: string; madeForKids: boolean } & YouTubeExtras): { part: string; resource: Record<string, unknown> } {
  const snippet: Record<string, unknown> = { title: content.title.trim(), description: content.description };
  if (content.tags?.length) snippet.tags = content.tags;
  if (content.categoryId) snippet.categoryId = content.categoryId;
  const lang = youTubeLanguage(content.defaultLanguage);
  const audio = youTubeLanguage(content.defaultAudioLanguage);
  if (lang) snippet.defaultLanguage = lang;
  if (audio) snippet.defaultAudioLanguage = audio;
  return {
    part: "snippet,status,paidProductPlacementDetails",
    resource: {
      snippet,
      status: { privacyStatus: content.privacy, selfDeclaredMadeForKids: content.madeForKids },
      // Always present, so the declaration is explicit on every upload (G-58).
      paidProductPlacementDetails: { hasPaidProductPlacement: content.paidPromotion === true },
    },
  };
}

/** `short` is set when the upload is a Short (vertical or square, up to 3 minutes): #Shorts went into the description once. */
export async function publishToYouTube(
  tenantId: string,
  content: { title: string; description: string; videoUrl?: string; privacy: "public" | "unlisted" | "private"; madeForKids: boolean } & YouTubeExtras,
): Promise<PublishResult & { short?: boolean }> {
  // The person chose all of these for this upload; nothing is filled in for them.
  if (!content.title.trim()) return { ok: false, error: "YouTube needs a title." };
  if (!content.videoUrl || !/^https:\/\//i.test(content.videoUrl)) {
    return { ok: false, error: "YouTube needs a public https video URL (sourceAssetType VIDEO)." };
  }
  let cred: Awaited<ReturnType<typeof youTubeCredential>>;
  try {
    cred = await youTubeCredential(tenantId);
  } catch {
    return { ok: false, error: ACCOUNT_UNREAD };
  }
  if (!cred) return { ok: false, error: "YouTube not connected (or token refresh failed — reconnect)." };
  const token = cred.token;

  try {
    // A resumable upload (G-61): the file is read chunk by chunk when its host answers Range requests, never whole into memory.
    const opened = await openSource(content.videoUrl);
    if (!opened.ok) return { ok: false, error: opened.error };
    const source = opened.source;
    // The file's own header says whether YouTube will take it as a Short.
    const short = isShortsFit(await source.info());
    const description = short ? withShortsTag(content.description) : content.description;
    const { part, resource } = youTubeMetadata({ ...content, description });

    const up = await resumableUpload(token, part, resource, source);
    if (!up.ok) return { ok: false, error: up.error };
    const j = up.json;

    // Only the row that was used: touching every YouTube row gave them all the same updatedAt, and
    // the next pick could then land on an old, broken connection.
    await db.oAuthCredential.update({ where: { id: cred.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    return { ok: true, externalId: String(j.id), permalinkUrl: `https://youtu.be/${j.id}`, ...(short ? { short: true } : {}) };
  } catch {
    // Only opening the file and starting the session can throw (resumableUpload answers for everything after that): nothing was uploaded.
    return { ok: false, error: "YouTube did not answer while preparing the upload — retry shortly" };
  }
}
