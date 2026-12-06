// The one place that sends a picture, video, audio clip or file in an Instagram DM or a Messenger message (G-6).
// The owner's button (messages screen) and, later, the MCP tool (send_message with media) call this, so the rules are the
// same everywhere: only a file already on Gituas storage under this workspace, type and size checked BEFORE Meta is asked,
// Meta's 24-hour reply window unchanged (Meta refuses, we say so), and the thread is paused so automation stays out of it.
// Authorisation (signed-in workspace, role) and the audit line stay with the caller.

import { db } from "@/lib/db";
import { withAccounts } from "@/lib/oauth/account-scope";
import { checkDmMedia, isWindowError, type DmMediaKind, type DmPlatform } from "@/lib/publishers/dm-media";
import { sendMessengerMedia } from "@/lib/publishers/facebook-engage";
import { sendInstagramDMMedia, sendInstagramMediaShare } from "@/lib/publishers/instagram-engage";
import { head, isStorageHost } from "@/lib/storage";
import { pauseThread } from "./pause";

export type DmMediaReason = "no_media" | "both" | "bad_url" | "missing" | "type" | "too_big" | "window" | "ig_only" | "other";

export type DmMediaSend = { ok: true; kind: DmMediaKind | "post" } | { ok: false; reason: DmMediaReason; maxMb?: number };

export interface DmMediaRequest {
  tenantId: string;
  platform: DmPlatform;
  /** The IGSID or PSID, as the conversation lists it. */
  recipientId: string;
  /** A file of this workspace's media library (McpMedia id), or ... */
  mediaId?: string;
  /** ... an address on Gituas storage under this workspace (what the app's upload gives). */
  url?: string;
  /** Instagram only: the id of one of the account's own published posts, sent as a card. Not together with a file. */
  igPostId?: string;
  /** The Page or Instagram account the owner is looking at (several accounts per platform). */
  accountId?: string;
}

/** The storage pathname of an address that is on our storage under this workspace, or null. */
export function ownedPathname(tenantId: string, raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !isStorageHost(u.hostname)) return null;
  let pathname: string;
  try {
    pathname = decodeURIComponent(u.pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
  if (!pathname.startsWith(`merchant/${tenantId}/`) || pathname.includes("..")) return null;
  return pathname;
}

export async function sendDmMedia(req: DmMediaRequest): Promise<DmMediaSend> {
  const id = req.mediaId?.trim() ?? "";
  const raw = req.url?.trim() ?? "";
  const post = req.igPostId?.trim() ?? "";
  if (post) {
    if (id || raw) return { ok: false, reason: "both" };
    if (req.platform !== "IG") return { ok: false, reason: "ig_only" };
  } else if (id && raw) return { ok: false, reason: "both" };
  else if (!id && !raw) return { ok: false, reason: "no_media" };

  let kind: DmMediaKind | "post" = "post";
  let url = "";
  if (!post) {
    let pathname: string | null;
    if (id) {
      const row = await db.mcpMedia.findFirst({ where: { id, tenantId: req.tenantId }, select: { url: true, pathname: true } });
      if (!row) return { ok: false, reason: "missing" };
      url = row.url;
      pathname = row.pathname;
    } else {
      url = raw;
      pathname = ownedPathname(req.tenantId, raw);
      if (!pathname) return { ok: false, reason: "bad_url" };
    }
    // Type and size come from what is really stored, never from what the caller says.
    let stored: { contentType: string; size: number };
    try {
      stored = await head(pathname);
    } catch {
      return { ok: false, reason: "missing" };
    }
    const check = checkDmMedia(req.platform, stored.contentType, stored.size);
    if (!check.ok) return { ok: false, reason: check.reason, maxMb: check.maxMb };
    kind = check.kind;
  }

  const r = await withAccounts(req.platform === "IG" ? { META_INSTAGRAM: req.accountId } : { META_FACEBOOK: req.accountId }, () =>
    req.platform === "IG"
      ? post
        ? sendInstagramMediaShare(req.tenantId, req.recipientId, post)
        : sendInstagramDMMedia(req.tenantId, req.recipientId, kind as DmMediaKind, url)
      : sendMessengerMedia(req.tenantId, req.recipientId, kind as DmMediaKind, url),
  );
  if (!r.ok) {
    // Meta's own words stay in the server log; the caller shows plain words.
    console.warn(`dm media ${req.platform} failed: ${r.error ?? "no detail"}`);
    return { ok: false, reason: isWindowError(r.error ?? "") ? "window" : "other" };
  }
  await pauseThread(req.tenantId, req.platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK", req.recipientId);
  return { ok: true, kind };
}
