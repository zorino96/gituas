// ---------------------------------------------------------------------------
//  Instagram ice breakers and persistent menu: the Graph calls (G-9).
// ---------------------------------------------------------------------------
//
//  The request shapes are in src/lib/shop/ice-breakers.ts. Every call uses the account's long-lived token (getIgCred), the
//  same as the DM and comment calls in instagram-engage.ts. Saving an empty list removes that part of the profile.
//  The subscription to postbacks is refreshed before a save (best effort): without messaging_postbacks a tap on an ice
//  breaker or a menu item never reaches the shop.

import { getIgCred, V, type IgCred } from "./instagram";
import {
  cleanIceBreakers,
  cleanMenu,
  iceBreakersBody,
  persistentMenuBody,
  readIceBreakers,
  readPersistentMenu,
  type IceBreaker,
  type MenuItem,
} from "@/lib/shop/ice-breakers";

export type ProfileResult<T> = { ok: true; data: T } | { ok: false; error: string };

type Req = { method: "GET" | "POST" | "DELETE"; path: (igUserId: string) => string; query?: Record<string, string>; body?: unknown };

const fail = (label: string, status: number, body: unknown) => {
  const detail = (body as { error?: unknown })?.error ?? body;
  return `${label} ${status}: ${JSON.stringify(detail).slice(0, 250)}`;
};

async function graph(tenantId: string, label: string, req: Req): Promise<ProfileResult<Record<string, unknown>>> {
  const cred: IgCred | null = await getIgCred(tenantId);
  if (!cred) return { ok: false, error: "Instagram not connected (or token expired — reconnect)" };
  const qs = new URLSearchParams({ ...(req.query ?? {}), access_token: cred.token });
  try {
    const res = await fetch(`${V}/${req.path(cred.igUserId)}?${qs}`, {
      method: req.method,
      headers: req.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || j.error) return { ok: false, error: fail(label, res.status, j) };
    return { ok: true, data: j };
  } catch (err) {
    return { ok: false, error: `${label}: ${err instanceof Error ? err.message : "request failed"}` };
  }
}

/** Keeps the account subscribed to the webhook fields Gituas reads. Failure is ignored: the save itself decides the result. */
async function ensurePostbacks(tenantId: string): Promise<void> {
  await graph(tenantId, "IG subscribe", {
    method: "POST",
    path: () => "me/subscribed_apps",
    query: { subscribed_fields: "comments,messages,messaging_postbacks" },
  });
}

const removeFields = (tenantId: string, label: string, field: "ice_breakers" | "persistent_menu") =>
  graph(tenantId, label, { method: "DELETE", path: () => "me/messenger_profile", body: { fields: [field] } });

// ---------- ice breakers ----------------------------------------------------

/** The current ice breakers on the account (GET). */
export async function loadIceBreakers(tenantId: string): Promise<ProfileResult<IceBreaker[]>> {
  const r = await graph(tenantId, "IG read ice breakers", { method: "GET", path: () => "me/messenger_profile", query: { fields: "ice_breakers" } });
  return r.ok ? { ok: true, data: readIceBreakers(r.data) } : r;
}

/** Replaces the ice breakers with `input` (up to 4). An empty list removes them. */
export async function saveIceBreakers(tenantId: string, input: readonly { question?: unknown; payload?: unknown }[]): Promise<ProfileResult<IceBreaker[]>> {
  const clean = cleanIceBreakers(input);
  if (!clean.ok) return { ok: false, error: `ice breakers: ${clean.error}` };
  if (clean.items.length === 0) {
    const r = await removeFields(tenantId, "IG remove ice breakers", "ice_breakers");
    return r.ok ? { ok: true, data: [] } : r;
  }
  await ensurePostbacks(tenantId);
  const r = await graph(tenantId, "IG save ice breakers", { method: "POST", path: (ig) => `${ig}/messenger_profile`, body: iceBreakersBody(clean.items) });
  return r.ok ? { ok: true, data: clean.items } : r;
}

// ---------- persistent menu -------------------------------------------------

/** The current persistent menu on the account (GET). */
export async function loadPersistentMenu(tenantId: string): Promise<ProfileResult<MenuItem[]>> {
  const r = await graph(tenantId, "IG read menu", { method: "GET", path: () => "me/messenger_profile", query: { fields: "persistent_menu" } });
  return r.ok ? { ok: true, data: readPersistentMenu(r.data) } : r;
}

/** Replaces the persistent menu with `input` (up to 5 items). An empty list removes it. Chats already open keep the old menu until refreshed. */
export async function savePersistentMenu(tenantId: string, input: readonly { type?: unknown; title?: unknown; payload?: unknown; url?: unknown }[]): Promise<ProfileResult<MenuItem[]>> {
  const clean = cleanMenu(input);
  if (!clean.ok) return { ok: false, error: `menu: ${clean.error}` };
  if (clean.items.length === 0) {
    const r = await removeFields(tenantId, "IG remove menu", "persistent_menu");
    return r.ok ? { ok: true, data: [] } : r;
  }
  await ensurePostbacks(tenantId);
  const r = await graph(tenantId, "IG save menu", { method: "POST", path: () => "me/messenger_profile", body: persistentMenuBody(clean.items) });
  return r.ok ? { ok: true, data: clean.items } : r;
}
