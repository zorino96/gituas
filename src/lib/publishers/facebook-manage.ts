// ---------------------------------------------------------------------------
//  Facebook Page management (OC-3-FB, G-48 / G-50 / G-52): edit and delete a published post, the Page's own info, block and unblock a person,
//  like and edit a comment as the Page, and a post shown only to chosen countries.
// ---------------------------------------------------------------------------
//
//  Scopes already held (registry.ts): pages_manage_posts (post edit / delete / publish), pages_manage_engagement (comments, block),
//  pages_manage_metadata (Page info). Nothing here needs a new scope. Same non-expiring Page token as facebook.ts / facebook-engage.ts, and the
//  same account choice (accountWhere inside loadFbCred).
//
//  Docs read 2026-12-07:
//    POST   /{page-post-id}        message                      (only a post the app itself created; Facebook answers an error otherwise)
//    DELETE /{page-post-id}
//    POST   /{page-id}             about, description, phone, website, emails[], hours{}, is_always_open ...     -> { success: true }
//    POST   /{page-id}/blocked     user=<id>                    -> { "<id>": true };   DELETE /{page-id}/blocked user=<id> -> { success }
//    POST   /{comment-id}          message                      (a comment the Page wrote)
//    POST   /{comment-id}/likes    (Page likes a comment; the Graph reference documents only the read edge: the automatic replies already use it)
//    POST   /{page-id}/feed        message, link, targeting={geo_locations:{countries:[..]}}  (targeting RESTRICTS who can see the post;
//                                  feed_targeting only nudges the feed, so it is not used)
//  Nothing here sends anything to a customer and nothing spends money.

import { FB_V, loadFbCred, type FbCred } from "./facebook";
import type { FbResult } from "./facebook-engage";

const CALL_TIMEOUT_MS = 15_000;

function failure(prefix: string, status: number, body: unknown): FbResult<never> {
  const detail = (body as { error?: unknown })?.error ?? body;
  return { ok: false, error: `${prefix} ${status}: ${JSON.stringify(detail).slice(0, 250)}` };
}

async function withCred<T>(tenantId: string, fn: (cred: FbCred) => Promise<FbResult<T>>): Promise<FbResult<T>> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, error: "Facebook Page not connected (or token expired — reconnect)" };
  try {
    return await fn(cred);
  } catch (err) {
    // A call that was cut off may still have gone through: say so, so nobody repeats a post blindly.
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) return { ok: false, error: "Facebook took too long to answer; the change may still have gone through. Check the Page before trying again." };
    return { ok: false, error: err instanceof Error ? err.message : "Facebook request failed" };
  }
}

const form = (fields: Record<string, string>, token: string): { headers: Record<string, string>; body: string } => ({
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ ...fields, access_token: token }).toString(),
});

/** A Page post id looks like <pageId>_<postId>. Only this Page's own posts are touched. */
export function isOwnPostId(cred: Pick<FbCred, "pageId">, postId: string): boolean {
  return /^\d+_\d+$/.test(postId) && postId.startsWith(`${cred.pageId}_`);
}

const NOT_OWN_POST = "That post does not belong to the connected Facebook Page. Use a post id exactly as list_facebook_posts gives it.";

// ---------- G-48: edit and delete a published post -------------------------

/** What Facebook says when the app did not create the post (it only allows editing its own posts). */
export function explainEditError(error: string): string {
  if (/\(#?200\)|"code":200|"code":100|cannot be edited|not.*(created|owned)|permission/i.test(error)) {
    return "Facebook only lets Gituas edit posts that Gituas itself published. This post was published another way (the Facebook app or another tool), so it must be edited in Facebook directly.";
  }
  return error;
}

/** Replaces the text of a published Page post. Facebook allows it only for posts this app created. */
export async function editPagePost(tenantId: string, postId: string, message: string): Promise<FbResult<true>> {
  return withCred(tenantId, async (cred) => {
    if (!isOwnPostId(cred, postId)) return { ok: false, error: NOT_OWN_POST };
    const r = await fetch(`${FB_V}/${postId}`, { method: "POST", ...form({ message: message.slice(0, 63_000) }, cred.token), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false || j?.error) return { ok: false, error: explainEditError(failure("FB post edit", r.status, j).error ?? "") };
    return { ok: true, data: true };
  });
}

/** Deletes a published Page post. Permanent: the caller confirms first. */
export async function deletePagePost(tenantId: string, postId: string): Promise<FbResult<true>> {
  return withCred(tenantId, async (cred) => {
    if (!isOwnPostId(cred, postId)) return { ok: false, error: NOT_OWN_POST };
    const r = await fetch(`${FB_V}/${postId}?access_token=${encodeURIComponent(cred.token)}`, { method: "DELETE", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false || j?.error) return failure("FB post delete", r.status, j);
    return { ok: true, data: true };
  });
}

// ---------- G-50: the Page's own info --------------------------------------

export type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export const DAYS: readonly Day[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export interface HoursRow {
  day: Day;
  open: string;
  close: string;
}

export interface PageInfo {
  name?: string;
  about?: string;
  description?: string;
  phone?: string;
  website?: string;
  emails?: string[];
  address?: string;
  hours?: Record<string, string>;
}

const INFO_FIELDS = "name,about,description,phone,website,emails,single_line_address,hours";

/** The Page's public info as Facebook holds it now. */
export async function fetchPageInfo(tenantId: string): Promise<FbResult<PageInfo>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${cred.pageId}?fields=${INFO_FIELDS}&access_token=${encodeURIComponent(cred.token)}`, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return failure("FB page info", r.status, j);
    const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    return {
      ok: true,
      data: {
        name: str(j.name),
        about: str(j.about),
        description: str(j.description),
        phone: str(j.phone),
        website: str(j.website),
        emails: Array.isArray(j.emails) ? j.emails.filter((e: unknown): e is string => typeof e === "string") : undefined,
        address: str(j.single_line_address),
        hours: j.hours && typeof j.hours === "object" ? (j.hours as Record<string, string>) : undefined,
      },
    };
  });
}

export interface PageInfoEdit {
  about?: string;
  description?: string;
  phone?: string;
  website?: string;
  emails?: string[];
  /** Opening hours, one row per open period; a day without a row is closed. An empty list clears the hours. */
  hours?: HoursRow[];
}

const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const pad = (t: string) => (t.length === 4 ? `0${t}` : t);

/** Graph's hours dictionary: { mon_1_open: "09:00", mon_1_close: "18:00", ... }. At most two periods a day. */
export function hoursBody(rows: readonly HoursRow[]): { ok: true; value: Record<string, string> } | { ok: false; error: string } {
  const count: Record<string, number> = {};
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (!DAYS.includes(row.day) || !TIME.test(row.open) || !TIME.test(row.close)) return { ok: false, error: "Hours need a day (mon..sun) and times like 09:00 and 18:00." };
    const n = (count[row.day] = (count[row.day] ?? 0) + 1);
    if (n > 2) return { ok: false, error: `At most two opening periods per day (${row.day}).` };
    out[`${row.day}_${n}_open`] = pad(row.open);
    out[`${row.day}_${n}_close`] = pad(row.close);
  }
  return { ok: true, value: out };
}

/** The fields to send to POST /{page-id}: only what was given. Objects go as JSON strings (form encoding). */
export function pageInfoFields(edit: PageInfoEdit): { ok: true; fields: Record<string, string> } | { ok: false; error: string } {
  const fields: Record<string, string> = {};
  if (edit.about !== undefined) fields.about = edit.about.slice(0, 255);
  if (edit.description !== undefined) fields.description = edit.description.slice(0, 50_000);
  if (edit.phone !== undefined) fields.phone = edit.phone.slice(0, 40);
  if (edit.website !== undefined) {
    if (edit.website && !/^https?:\/\//i.test(edit.website)) return { ok: false, error: "The website must start with http:// or https://." };
    fields.website = edit.website.slice(0, 500);
  }
  if (edit.emails !== undefined) {
    if (edit.emails.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return { ok: false, error: "One of the email addresses is not valid." };
    fields.emails = JSON.stringify(edit.emails.slice(0, 5));
  }
  if (edit.hours !== undefined) {
    const h = hoursBody(edit.hours);
    if (!h.ok) return h;
    fields.hours = JSON.stringify(h.value);
  }
  if (!Object.keys(fields).length) return { ok: false, error: "Nothing to change: give at least one field." };
  return { ok: true, fields };
}

/** Saves the given fields on the Page. Fields left out stay as they are. */
export async function updatePageInfo(tenantId: string, edit: PageInfoEdit): Promise<FbResult<{ changed: string[] }>> {
  const built = pageInfoFields(edit);
  if (!built.ok) return { ok: false, error: built.error };
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${cred.pageId}`, { method: "POST", ...form(built.fields, cred.token), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false || j?.error) return failure("FB page info save", r.status, j);
    return { ok: true, data: { changed: Object.keys(built.fields) } };
  });
}

// ---------- G-52: block, like, edit a comment, geo-restricted post ----------

/** The person (or Page) behind a Page comment, for blocking. */
export async function commentAuthor(tenantId: string, commentId: string): Promise<FbResult<{ id: string; name?: string }>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${commentId}?fields=from&access_token=${encodeURIComponent(cred.token)}`, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return failure("FB comment author", r.status, j);
    const id = j?.from?.id;
    if (typeof id !== "string" || !id) return { ok: false, error: "Facebook did not say who wrote that comment." };
    return { ok: true, data: { id, name: typeof j.from.name === "string" ? j.from.name : undefined } };
  });
}

/** Blocks (or unblocks) a person on the Page. The id is the person's Page-scoped id (from a conversation or a comment). */
export async function setPageBlock(tenantId: string, userId: string, block: boolean): Promise<FbResult<true>> {
  if (!/^\d{5,30}$/.test(userId)) return { ok: false, error: "That is not a Facebook user id." };
  return withCred(tenantId, async (cred) => {
    const r = block
      ? await fetch(`${FB_V}/${cred.pageId}/blocked`, { method: "POST", ...form({ user: userId }, cred.token), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) })
      : await fetch(`${FB_V}/${cred.pageId}/blocked?user=${encodeURIComponent(userId)}&access_token=${encodeURIComponent(cred.token)}`, { method: "DELETE", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error || j?.success === false) return failure(block ? "FB block" : "FB unblock", r.status, j);
    return { ok: true, data: true };
  });
}

/** The Page likes a comment on its own post. */
export async function likePageComment(tenantId: string, commentId: string): Promise<FbResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${commentId}/likes`, { method: "POST", ...form({}, cred.token), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error || j?.success === false) return failure("FB comment like", r.status, j);
    return { ok: true, data: true };
  });
}

/** Edits a comment the Page itself wrote (Facebook refuses other people's comments). */
export async function editPageComment(tenantId: string, commentId: string, message: string): Promise<FbResult<true>> {
  return withCred(tenantId, async (cred) => {
    const r = await fetch(`${FB_V}/${commentId}`, { method: "POST", ...form({ message: message.slice(0, 8000) }, cred.token), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error || j?.success === false) {
      const text = failure("FB comment edit", r.status, j).error ?? "";
      return { ok: false, error: /\(#?200\)|"code":200|"code":10\b|permission/i.test(text) ? "Facebook only lets the Page edit a comment that the Page itself wrote." : text };
    }
    return { ok: true, data: true };
  });
}

const COUNTRY = /^[A-Z]{2}$/;

/** A text (and optional link) post that only people in the given countries can see. Up to 25 ISO country codes. */
export async function publishGeoPost(tenantId: string, input: { message: string; link?: string; countries: readonly string[] }): Promise<FbResult<{ id: string }>> {
  const countries = [...new Set(input.countries.map((c) => c.trim().toUpperCase()))];
  if (!countries.length || countries.length > 25 || !countries.every((c) => COUNTRY.test(c))) return { ok: false, error: "Give 1 to 25 two-letter country codes such as IQ." };
  if (input.link && !/^https:\/\//i.test(input.link)) return { ok: false, error: "The link must start with https://." };
  return withCred(tenantId, async (cred) => {
    const fields: Record<string, string> = { message: input.message.slice(0, 63_000), targeting: JSON.stringify({ geo_locations: { countries } }) };
    if (input.link) fields.link = input.link;
    const r = await fetch(`${FB_V}/${cred.pageId}/feed`, { method: "POST", ...form(fields, cred.token), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) return failure("FB geo post", r.status, j);
    return { ok: true, data: { id: String(j.id) } };
  });
}
