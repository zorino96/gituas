// Which TikTok post the ad runs and under which TikTok account: Spark Ads only (the owner's real post and profile).
//
//   Way A: the TikTok account the owner linked to the ad account (identity TT_USER, or BC_AUTH_TT through a Business Center). Any
//          post of that account works; identity/video/info proves the post belongs to it.
//   Way B: a Spark ad code the owner made for one post in the TikTok app (identity AUTH_CODE): tt_video/authorize then tt_video/info.
//
// Uploading the video under a made-up name (Custom Identity) is not built: TikTok is phasing it out for new campaigns from early 2026
// (docs/tiktok-ads-2/PLAN.md section 2). The parsing and choosing are pure and tested on their own.

import { ttGet, ttPost, type ApiResult } from "./tiktok-api";
import type { SparkIdentityType } from "./tiktok-terms";

export interface LinkedIdentity {
  type: "TT_USER" | "BC_AUTH_TT";
  id: string;
  bcId?: string;
  name: string;
}

export interface PostInfo {
  itemId: string;
  caption: string;
  cover: string | null;
}

export interface CodeInfo extends PostInfo {
  identity: { type: SparkIdentityType; id: string; name: string };
  /** Epoch ms when the post's ad authorisation ends, when TikTok says. */
  authEnd: number | null;
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** identity/get: the TikTok accounts linked to the ad account (Custom Identities are left out). */
export function parseIdentities(data: unknown): LinkedIdentity[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const list = (Array.isArray(d.identity_list) ? d.identity_list : Array.isArray(d.list) ? d.list : []) as Record<string, unknown>[];
  const out: LinkedIdentity[] = [];
  for (const r of list) {
    const type = str(r.identity_type);
    if (type !== "TT_USER" && type !== "BC_AUTH_TT") continue;
    const id = str(r.identity_id);
    if (!id) continue;
    const bcId = str(r.identity_authorized_bc_id);
    out.push({ type, id, ...(bcId ? { bcId } : {}), name: str(r.display_name) || str(r.user_name) || str(r.username) || id });
  }
  return out;
}

const clean = (s: string) => s.replace(/^@/, "").trim().toLowerCase();

/**
 * The linked account to use: the only one, or the one named like the TikTok account connected to Gituas, or the one the owner chose.
 * "choose" when several are linked and nothing tells them apart; "none" when none is linked.
 */
export function pickIdentity(list: LinkedIdentity[], i: { connectedName?: string | null; chosenId?: string | null }): { ok: true; identity: LinkedIdentity } | { ok: false; why: "none" | "choose" } {
  if (!list.length) return { ok: false, why: "none" };
  if (i.chosenId) {
    const hit = list.find((x) => x.id === i.chosenId);
    if (hit) return { ok: true, identity: hit };
  }
  if (list.length === 1) return { ok: true, identity: list[0] };
  const want = i.connectedName ? clean(i.connectedName) : "";
  const named = want ? list.filter((x) => clean(x.name) === want) : [];
  return named.length === 1 ? { ok: true, identity: named[0] } : { ok: false, why: "choose" };
}

/** identity/video/info and tt_video/info answer with the post in slightly different places (VERIFY the field names on the sandbox). */
export function parsePost(data: unknown, itemId?: string): PostInfo | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const item = (d.video_detail ?? d.item_info ?? d.video_info ?? d) as Record<string, unknown>;
  const video = (d.video_info ?? item.video_info ?? {}) as Record<string, unknown>;
  const id = str(item.item_id ?? d.item_id) || itemId || "";
  if (!id) return null;
  const cover = str(video.poster_url ?? item.poster_url ?? item.cover_url ?? video.cover_url);
  return { itemId: id, caption: str(item.text ?? item.caption ?? item.title).slice(0, 300), cover: cover.startsWith("https://") ? cover : null };
}

export function parseCodeInfo(data: unknown): CodeInfo | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const post = parsePost(d);
  const user = (d.user_info ?? {}) as Record<string, unknown>;
  const auth = (d.auth_info ?? {}) as Record<string, unknown>;
  const identityId = str(user.identity_id ?? d.identity_id);
  if (!post || !identityId) return null;
  const end = str(auth.auth_end_time ?? d.auth_end_time);
  const endMs = end ? Date.parse(end.includes("T") ? end : `${end.replace(" ", "T")}Z`) : NaN;
  return { ...post, identity: { type: "AUTH_CODE", id: identityId, name: str(user.display_name) || str(user.user_name) || "TikTok" }, authEnd: Number.isFinite(endMs) ? endMs : null };
}

/** A Spark ad code as the owner pastes it: TikTok's codes are long letters, digits and a few symbols (the "#" prefix is kept). */
export function cleanCode(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/\s+/g, "").trim();
  return /^[#A-Za-z0-9+/=_-]{8,200}$/.test(s) ? s : null;
}

export async function loadIdentities(token: string, advertiserId: string, timeoutMs?: number): Promise<ApiResult<LinkedIdentity[]>> {
  const r = await ttGet<unknown>(token, "identity/get/", { advertiser_id: advertiserId, page_size: 100 }, timeoutMs);
  return r.ok ? { ok: true, data: parseIdentities(r.data) } : r;
}

/** The post, read through the linked account: fails when the post does not belong to it. */
export async function loadPostOf(token: string, advertiserId: string, identity: LinkedIdentity, itemId: string, timeoutMs?: number): Promise<ApiResult<PostInfo | null>> {
  const r = await ttGet<unknown>(
    token,
    "identity/video/info/",
    { advertiser_id: advertiserId, identity_type: identity.type, identity_id: identity.id, item_id: itemId, ...(identity.bcId ? { identity_authorized_bc_id: identity.bcId } : {}) },
    timeoutMs,
  );
  return r.ok ? { ok: true, data: parsePost(r.data, itemId) } : r;
}

/**
 * Way B: authorise the code for the ad account, then read what it is for. A code authorised earlier fails the authorise step but is
 * still readable, so the read decides. Endpoint names from the portal's Spark Ads pages, not in the official SDK: VERIFY.
 */
export async function useCode(token: string, advertiserId: string, code: string, timeoutMs?: number): Promise<ApiResult<CodeInfo | null>> {
  const auth = await ttPost<unknown>(token, "tt_video/authorize/", { advertiser_id: advertiserId, auth_code: code }, timeoutMs);
  const info = await ttGet<unknown>(token, "tt_video/info/", { advertiser_id: advertiserId, auth_code: code }, timeoutMs);
  if (info.ok) return { ok: true, data: parseCodeInfo(info.data) };
  return auth.ok ? info : auth;
}
