// ---------------------------------------------------------------------------
//  Instagram ice breakers and persistent menu (G-9): validation, request bodies and reading the replies.
// ---------------------------------------------------------------------------
//
//  Both live on the Instagram account's messenger profile (Instagram API with Instagram Login, scope
//  instagram_business_manage_messages, which the shop already asks for):
//    Ice breakers (up to 4 questions a new chat shows as buttons):
//      POST   /{ig-user-id}/messenger_profile  { platform: "instagram", ice_breakers: [{ call_to_actions: [{ question, payload }] }] }
//      GET    /me/messenger_profile?fields=ice_breakers
//      DELETE /me/messenger_profile  { fields: ["ice_breakers"] }
//    Persistent menu (the bottom-left menu of the chat):
//      POST   /me/messenger_profile  { platform: "instagram", persistent_menu: [{ locale: "default", call_to_actions: [...] }] }
//      Items: { type: "postback", title, payload } or { type: "web_url", title, url }
//      GET / DELETE as above with fields=persistent_menu.
//  Docs: developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/ice-breakers
//        developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/persistent-menu
//
//  A tap on either one comes back as a postback (the G-8 webhook): the payload we set, and the title. Our own payloads
//  ("gt:<kind>:<lang>") are read by quick-replies.ts, so the standard questions below reach the same automatic answers.
//
//  Limits: the ice-breaker page gives 4 questions and no length; Messenger's 80 characters are used here. The menu page says
//  "5 items for best experience" and gives no hard limit; 5 is used. Menu titles: 30 characters (Messenger's limit).
//  All of this is verify live on a connected account.
//
//  This module only validates and builds. The HTTP calls live in src/lib/publishers/instagram-profile.ts.

import type { Lang } from "./money";
import { payloadFor, REPLY_WORDS, type ReplyKind } from "./quick-replies";

export const MAX_ICE_BREAKERS = 4;
export const MAX_ICE_QUESTION = 80;
export const MAX_MENU_ITEMS = 5;
export const MAX_MENU_TITLE = 30;
export const MAX_CTA_PAYLOAD = 1000;
export const MAX_MENU_URL = 1000;

export interface IceBreaker {
  question: string;
  payload: string;
}

export type MenuItem = { type: "postback"; title: string; payload: string } | { type: "web_url"; title: string; url: string };

/** Why an edit was refused. `index` is the row (0-based) it is about, when there is one. */
export type ProfileError = "too_many" | "missing" | "too_long" | "bad_url";
export type CleanResult<T> = { ok: true; items: T[] } | { ok: false; error: ProfileError; index?: number };

const len = (s: string) => Array.from(s).length;
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/**
 * What the owner typed for the ice breakers. Empty rows are dropped, repeated questions too, the payload falls back to the question.
 * More than 4, a question over 80 characters or a payload over 1000 are refused (not cut), so the owner sees the real text.
 */
export function cleanIceBreakers(input: readonly { question?: unknown; payload?: unknown }[] | null | undefined): CleanResult<IceBreaker> {
  const out: IceBreaker[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(input) ? input : []) {
    const question = clean(row?.question);
    if (!question) continue;
    if (seen.has(question)) continue;
    seen.add(question);
    const payload = clean(row?.payload) || question;
    if (len(question) > MAX_ICE_QUESTION) return { ok: false, error: "too_long", index: out.length };
    if (len(payload) > MAX_CTA_PAYLOAD) return { ok: false, error: "too_long", index: out.length };
    out.push({ question, payload });
  }
  if (out.length > MAX_ICE_BREAKERS) return { ok: false, error: "too_many", index: MAX_ICE_BREAKERS };
  return { ok: true, items: out };
}

/**
 * What the owner typed for the persistent menu. Empty rows are dropped. A postback needs a title (30 characters at most);
 * its payload defaults to the title. A web link needs a title and an https address.
 */
export function cleanMenu(input: readonly { type?: unknown; title?: unknown; payload?: unknown; url?: unknown }[] | null | undefined): CleanResult<MenuItem> {
  const out: MenuItem[] = [];
  for (const row of Array.isArray(input) ? input : []) {
    const title = clean(row?.title);
    const url = clean(row?.url);
    const payload = clean(row?.payload);
    if (!title && !url && !payload) continue;
    const index = out.length;
    if (!title) return { ok: false, error: "missing", index };
    if (len(title) > MAX_MENU_TITLE) return { ok: false, error: "too_long", index };
    if (row?.type === "web_url") {
      if (!url) return { ok: false, error: "missing", index };
      if (!isHttpsUrl(url)) return { ok: false, error: "bad_url", index };
      out.push({ type: "web_url", title, url });
      continue;
    }
    const p = payload || title;
    if (len(p) > MAX_CTA_PAYLOAD) return { ok: false, error: "too_long", index };
    out.push({ type: "postback", title, payload: p });
  }
  if (out.length > MAX_MENU_ITEMS) return { ok: false, error: "too_many", index: MAX_MENU_ITEMS };
  return { ok: true, items: out };
}

export function isHttpsUrl(raw: string): boolean {
  if (raw.length > MAX_MENU_URL) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

/** The standard questions in one language: price, delivery and order. Their payloads are Gituas's own, so the automatic answers recognise them. */
export function defaultIceBreakers(lang: Lang): IceBreaker[] {
  const kinds: ReplyKind[] = ["price", "delivery", "order"];
  return kinds.map((k) => ({ question: REPLY_WORDS[lang][k].asks, payload: payloadFor(k, lang) }));
}

/** The body of POST /{ig-user-id}/messenger_profile for the ice breakers. */
export function iceBreakersBody(items: readonly IceBreaker[]) {
  return {
    platform: "instagram",
    ice_breakers: [{ call_to_actions: items.map((i) => ({ question: i.question, payload: i.payload })) }],
  };
}

/** The body of POST /me/messenger_profile for the persistent menu (one default locale). */
export function persistentMenuBody(items: readonly MenuItem[]) {
  return {
    platform: "instagram",
    persistent_menu: [{ locale: "default", call_to_actions: items.map((i) => (i.type === "web_url" ? { type: i.type, title: i.title, url: i.url } : { type: i.type, title: i.title, payload: i.payload })) }],
  };
}

type Row = Record<string, unknown>;
const asRows = (j: unknown): Row[] => {
  const root = (j ?? {}) as Row;
  if (Array.isArray(root.data)) return root.data as Row[];
  return [root];
};

/** The ice breakers in a GET reply (`data[].ice_breakers[].call_to_actions[]`), flattened and cut to the limit. */
export function readIceBreakers(j: unknown): IceBreaker[] {
  const out: IceBreaker[] = [];
  for (const row of asRows(j)) {
    const groups = Array.isArray(row.ice_breakers) ? (row.ice_breakers as Row[]) : [];
    for (const g of groups) {
      for (const c of Array.isArray(g?.call_to_actions) ? (g.call_to_actions as Row[]) : []) {
        const question = clean(c?.question);
        if (question) out.push({ question, payload: clean(c?.payload) || question });
      }
    }
    if (out.length) break;
  }
  return out.slice(0, MAX_ICE_BREAKERS);
}

/** The menu in a GET reply (`data[].persistent_menu[]`): the default locale first, postback and web link items only. */
export function readPersistentMenu(j: unknown): MenuItem[] {
  for (const row of asRows(j)) {
    const menus = Array.isArray(row.persistent_menu) ? (row.persistent_menu as Row[]) : [];
    const menu = menus.find((m) => m?.locale === "default") ?? menus[0];
    if (!menu) continue;
    const out: MenuItem[] = [];
    for (const c of Array.isArray(menu.call_to_actions) ? (menu.call_to_actions as Row[]) : []) {
      const title = clean(c?.title);
      if (!title) continue;
      if (c?.type === "web_url" && typeof c.url === "string") out.push({ type: "web_url", title, url: c.url });
      else if (c?.type === "postback") out.push({ type: "postback", title, payload: clean(c?.payload) || title });
    }
    return out.slice(0, MAX_MENU_ITEMS);
  }
  return [];
}
