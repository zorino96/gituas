// The language gate: the first time a person opens the shop (gituas.com) with no saved language, they are sent to a page
// where they pick Kurdish, Arabic or English, and the whole product (screens, payments, e-mails) then follows that choice. Where the language
// is already plain (see languageWithoutAsking) it is saved without asking.
// Pure functions, so the proxy stays thin and every rule is table-tested (tests/i18n/gate.test.ts).
//
// The gate is deliberately narrow. It only asks a HUMAN who is NAVIGATING (GET/HEAD for an HTML page) to one of the
// product's own entrances. It never touches the API, files, webhooks, the MCP endpoints and their pages, the public
// website (/en /ku /ar /es /pt, and its front page) or the legal pages platform reviewers read, and crawlers read the page in the visitor-rule language.

import { safeNext } from "@/lib/safe-next";
import { isCrawler } from "./bots";
import { detectLang } from "./detect";
import { isLang, type Lang } from "./lang";
import type { IpPlace } from "./ip-place";
import { mcpFlowPath, mcpFlowSearch } from "./mcp-default";

export const CHOOSE_PATH = "/choose-language";

/**
 * The entrances that need a language: the sign-in pages, the app and the offline page. Not the front page "/" (the public website: it has
 * its own language links and is what platform reviewers open) and not /connect/* (the page a platform sign-in comes back to, reached only
 * after a sign-in, and also by AI-app connects that have their own English default).
 */
const GATED_EXACT = new Set(["/login", "/signup", "/forgot", "/offline"]);
const GATED_PREFIX = ["/app"];
const AUTH_PAGES = new Set(["/login", "/signup", "/forgot"]);

/** Where a request is going, with the trailing slash dropped (except for the root). */
function cleanPath(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** The gate belongs to the shop's own domain (and a local run); previews and vercel.app forwarder are left alone. */
export function isGateHost(hostHeader: string): boolean {
  const host = hostHeader.toLowerCase().split(":")[0];
  return host === "gituas.com" || host === "www.gituas.com" || host === "localhost" || host === "127.0.0.1";
}

export interface GateInput {
  method: string;
  /** The Accept header: an HTML navigation names text/html; a script's fetch does not. */
  accept?: string | null;
  path: string;
  search?: string;
  /** The raw gm_lang cookie value. */
  cookie?: string | null;
  userAgent?: string | null;
  /** True for Next's own data requests (RSC, prefetch, server actions): those are never a page opening. */
  internalFetch?: boolean;
}

/** Whether a person with no saved language is opening one of the shop's entrances, by a full page load or by a link inside the site. */
function firstEntrance(i: GateInput): boolean {
  if (i.method !== "GET" && i.method !== "HEAD") return false;
  if (isLang(i.cookie)) return false;
  if (isCrawler(i.userAgent)) return false;
  const path = cleanPath(i.path);
  const gated = GATED_EXACT.has(path) || GATED_PREFIX.some((p) => path === p || path.startsWith(`${p}/`));
  if (!gated) return false;
  // Pages of an AI app's connect flow (and the sign-in pages leading into it): their language is that flow's own business (English by default), never the gate's.
  if (mcpFlowPath(path)) return false;
  if (AUTH_PAGES.has(path) && mcpFlowSearch(i.search ?? "")) return false;
  return true;
}

/** Whether this request must first be sent to the language chooser. */
export function needsLanguageChoice(i: GateInput): boolean {
  if (i.internalFetch) return false;
  if (!i.accept || !i.accept.toLowerCase().includes("text/html")) return false;
  return firstEntrance(i);
}

/**
 * The language to give a first-time visitor without asking, or null to ask (or leave the request as it is).
 * Everywhere, Iraq too: a `lang` in the page's own address (the "open in Chrome / Safari / copy link" buttons of an app's built-in browser
 * carry it, because that other browser has none of our cookies), else the Kurdish or Arabic website page they came from (a Spanish or
 * Portuguese page gives English: the app has neither).
 * Otherwise, owner's rule, 2026-12-12: the chooser is for Iraq; everyone else gets English at once, and the switch on the page changes it,
 * except that a phone set to Kurdish or Arabic is still asked. In Iraq, or at an address we cannot place, they are asked.
 * Links inside the site count too: they never pass the chooser.
 */
export function languageWithoutAsking(i: GateInput & { place: IpPlace; acceptLanguage?: string | null; referer?: string | null }): Lang | null {
  if (!firstEntrance(i)) return null;
  const carried = new URLSearchParams(i.search ?? "").get("lang");
  if (isLang(carried)) return carried;
  const reading = /^https?:\/\/(?:www\.)?gituas\.com\/(ku|ar|es|pt)(?:[/?#]|$)/.exec(i.referer ?? "")?.[1];
  if (reading) return reading === "ku" ? "ckb" : reading === "ar" ? "ar" : "en";
  if (i.place !== "outside") return null;
  return detectLang({ acceptLanguage: i.acceptLanguage, publicSite: true }) === "en" ? "en" : null;
}

/** The chooser's address for a request that needs it; `next` carries the page the visitor asked for. */
export function chooserUrl(path: string, search: string): string {
  const params = new URLSearchParams({ next: `${path}${search}` });
  return `${CHOOSE_PATH}?${params.toString()}`;
}

/** Where to go once a language is picked: the requested page when it stays on this site, else the front page. Never the chooser again. */
export function afterChoice(next: unknown): string {
  const target = safeNext(typeof next === "string" ? next : undefined, "/");
  const path = new URL(target, "https://gituas.invalid").pathname;
  return path === CHOOSE_PATH || path.startsWith(`${CHOOSE_PATH}/`) ? "/" : target;
}

/** A submitted choice: the language when it is one of ours (else null: show the chooser again) and the page to continue to. */
export function resolveChoice(langRaw: unknown, nextRaw: unknown): { lang: Lang | null; target: string } {
  return { lang: isLang(langRaw) ? langRaw : null, target: afterChoice(nextRaw) };
}
