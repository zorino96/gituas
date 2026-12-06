// ---------------------------------------------------------------------------
//  Messenger profile of a Facebook Page (OC-3-FB, G-49): the Get Started button, the greeting, the persistent menu and the ice breakers.
//  The mirror of instagram-profile.ts (G-9). Scopes held: pages_messaging + pages_manage_metadata. No new scope.
// ---------------------------------------------------------------------------
//
//  Docs read 2026-12-07 (Messenger Platform, Messenger Profile API):
//    POST   /{page-id}/messenger_profile   { get_started: { payload } }  { greeting: [{ locale: "default", text }] }
//                                          { persistent_menu: [{ locale: "default", composer_input_disabled: false, call_to_actions: [...] }] }
//                                          { ice_breakers: [{ call_to_actions: [{ question, payload }], locale: "default" }] }  (new format: a "default" locale is required)
//    GET    /{page-id}/messenger_profile?fields=get_started,greeting,persistent_menu,ice_breakers   -> { data: [ { ... } ] }
//    DELETE /{page-id}/messenger_profile   { fields: ["greeting", ...] }
//    Only the properties sent are overwritten. Rate limit: 10 calls per 10 minutes per Page. Get Started needs the messaging_postbacks webhook.
//  Not documented in the pages read: the greeting's length (Messenger's 160 characters is used) and the menu's hard item limit (5, as for Instagram).
//  Postbacks come back through the same webhook parser as Instagram's (src/lib/shop/webhook-parse.ts).

import { cleanIceBreakers, cleanMenu, MAX_CTA_PAYLOAD, readIceBreakers, readPersistentMenu, type IceBreaker, type MenuItem } from "@/lib/shop/ice-breakers";
import { FB_V, loadFbCred } from "./facebook";

export const MAX_GREETING = 160;

export type ProfileResult<T> = { ok: true; data: T } | { ok: false; error: string };

const fail = (label: string, status: number, body: unknown) => `${label} ${status}: ${JSON.stringify((body as { error?: unknown })?.error ?? body).slice(0, 250)}`;

async function graph(tenantId: string, label: string, method: "GET" | "POST" | "DELETE", opts: { query?: Record<string, string>; body?: unknown } = {}): Promise<ProfileResult<Record<string, unknown>>> {
  const cred = await loadFbCred(tenantId);
  if (!cred) return { ok: false, error: "Facebook Page not connected (or token expired — reconnect)" };
  const qs = new URLSearchParams({ ...(opts.query ?? {}), access_token: cred.token });
  try {
    const res = await fetch(`${FB_V}/${cred.pageId}/messenger_profile?${qs}`, {
      method,
      headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || j.error) return { ok: false, error: fail(label, res.status, j) };
    return { ok: true, data: j };
  } catch (err) {
    return { ok: false, error: `${label}: ${err instanceof Error ? err.message : "request failed"}` };
  }
}

export interface MessengerProfile {
  getStarted: string | null;
  greeting: string | null;
  iceBreakers: IceBreaker[];
  persistentMenu: MenuItem[];
}

const rows = (j: unknown): Record<string, unknown>[] => {
  const root = (j ?? {}) as Record<string, unknown>;
  return Array.isArray(root.data) ? (root.data as Record<string, unknown>[]) : [root];
};

/** What the Page's Messenger profile holds now. */
export async function loadMessengerProfile(tenantId: string): Promise<ProfileResult<MessengerProfile>> {
  const r = await graph(tenantId, "FB read messenger profile", "GET", { query: { fields: "get_started,greeting,persistent_menu,ice_breakers" } });
  if (!r.ok) return r;
  let getStarted: string | null = null;
  let greeting: string | null = null;
  for (const row of rows(r.data)) {
    const gs = row.get_started as { payload?: unknown } | undefined;
    if (!getStarted && typeof gs?.payload === "string") getStarted = gs.payload;
    const greetings = Array.isArray(row.greeting) ? (row.greeting as { locale?: unknown; text?: unknown }[]) : [];
    const g = greetings.find((x) => x.locale === "default") ?? greetings[0];
    if (!greeting && typeof g?.text === "string") greeting = g.text;
  }
  return { ok: true, data: { getStarted, greeting, iceBreakers: readIceBreakers(r.data), persistentMenu: readPersistentMenu(r.data) } };
}

export interface MessengerProfileEdit {
  /** The postback payload the Get Started button sends; "" removes the button. */
  getStarted?: string;
  /** The greeting text shown before the first message; "" removes it. */
  greeting?: string;
  iceBreakers?: readonly { question?: unknown; payload?: unknown }[];
  persistentMenu?: readonly { type?: unknown; title?: unknown; payload?: unknown; url?: unknown }[];
}

/** The body of POST /{page-id}/messenger_profile for the parts being SET (a part with an empty value is deleted instead). */
export function profileBody(edit: MessengerProfileEdit): { ok: true; set: Record<string, unknown>; remove: string[]; done: Partial<MessengerProfile> } | { ok: false; error: string } {
  const set: Record<string, unknown> = {};
  const remove: string[] = [];
  const done: Partial<MessengerProfile> = {};
  if (edit.getStarted !== undefined) {
    const p = edit.getStarted.trim();
    if (!p) remove.push("get_started");
    else if (Array.from(p).length > MAX_CTA_PAYLOAD) return { ok: false, error: "The Get Started payload is too long." };
    else set.get_started = { payload: p };
    done.getStarted = p || null;
  }
  if (edit.greeting !== undefined) {
    const text = edit.greeting.replace(/\s+/g, " ").trim();
    if (!text) remove.push("greeting");
    else if (Array.from(text).length > MAX_GREETING) return { ok: false, error: `The greeting is at most ${MAX_GREETING} characters.` };
    else set.greeting = [{ locale: "default", text }];
    done.greeting = text || null;
  }
  if (edit.iceBreakers !== undefined) {
    const clean = cleanIceBreakers(edit.iceBreakers);
    if (!clean.ok) return { ok: false, error: `ice breakers: ${clean.error}` };
    if (!clean.items.length) remove.push("ice_breakers");
    else set.ice_breakers = [{ call_to_actions: clean.items.map((i) => ({ question: i.question, payload: i.payload })), locale: "default" }];
    done.iceBreakers = clean.items;
  }
  if (edit.persistentMenu !== undefined) {
    const clean = cleanMenu(edit.persistentMenu);
    if (!clean.ok) return { ok: false, error: `menu: ${clean.error}` };
    if (!clean.items.length) remove.push("persistent_menu");
    else {
      set.persistent_menu = [
        {
          locale: "default",
          composer_input_disabled: false,
          call_to_actions: clean.items.map((i) => (i.type === "web_url" ? { type: i.type, title: i.title, url: i.url } : { type: i.type, title: i.title, payload: i.payload })),
        },
      ];
    }
    done.persistentMenu = clean.items;
  }
  if (!Object.keys(set).length && !remove.length) return { ok: false, error: "Nothing to change: give at least one part." };
  return { ok: true, set, remove, done };
}

/** Saves the parts given; a part left out is kept. An empty value removes that part. */
export async function saveMessengerProfile(tenantId: string, edit: MessengerProfileEdit): Promise<ProfileResult<Partial<MessengerProfile>>> {
  const built = profileBody(edit);
  if (!built.ok) return built;
  if (Object.keys(built.set).length) {
    const r = await graph(tenantId, "FB save messenger profile", "POST", { body: built.set });
    if (!r.ok) return r;
  }
  if (built.remove.length) {
    const r = await graph(tenantId, "FB remove messenger profile", "DELETE", { body: { fields: built.remove } });
    if (!r.ok) return r;
  }
  return { ok: true, data: built.done };
}
