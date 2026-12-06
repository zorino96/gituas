// The language gate: the first time a person opens the shop (gituas.com) with no saved language, they are sent to a page
// where they pick Kurdish, Arabic or English, and the whole product (screens, payments, e-mails) then follows that choice.
// Pure functions, so the proxy stays thin and every rule is table-tested (tests/i18n/gate.test.ts).
//
// The gate is deliberately narrow. It only asks a HUMAN who is NAVIGATING (GET/HEAD for an HTML page) to one of the
// product's own entrances. It never touches the API, files, webhooks, the MCP endpoints and their pages, the public
// website (/en /ku /ar) or the legal pages platform reviewers read, and crawlers read the page in the visitor-rule language.

import { safeNext } from "@/lib/safe-next";
import { isCrawler } from "./bots";
import { isLang, type Lang } from "./lang";

export const CHOOSE_PATH = "/choose-language";

/** The entrances that need a language: the welcome page, the sign-in pages, the app, the platform connect pages and the offline page. */
const GATED_EXACT = new Set(["/", "/login", "/signup", "/forgot", "/offline"]);
const GATED_PREFIX = ["/app", "/connect"];
const AUTH_PAGES = new Set(["/login", "/signup", "/forgot"]);
/** Pages of an AI app's connect flow: their language is the MCP flow's own business (English by default), never the gate's. */
const MCP_FLOW = /^\/(mcp-oauth|mcp-link)(\/|$)/;
/** The page an MCP connect ends on, inside /app but still part of that flow. */
const MCP_DONE = /^\/app\/mcp-done(\/|$)/;

/** Where a request is going, with the trailing slash dropped (except for the root). */
function cleanPath(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

function inMcpFlow(search: string): boolean {
  const params = new URLSearchParams(search);
  for (const key of ["next", "callbackUrl"]) {
    const v = params.get(key);
    if (!v) continue;
    // callbackUrl can be a full address; only its path matters.
    let path = v;
    try {
      path = new URL(v, "https://gituas.invalid").pathname;
    } catch {
      /* keep the raw value */
    }
    if (MCP_FLOW.test(path)) return true;
  }
  return false;
}

/** The gate belongs to the shop's own domain (and a local run); the newsroom, previews and vercel.app forwarder are left alone. */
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

/** Whether this request must first be sent to the language chooser. */
export function needsLanguageChoice(i: GateInput): boolean {
  if (i.method !== "GET" && i.method !== "HEAD") return false;
  if (i.internalFetch) return false;
  if (!i.accept || !i.accept.toLowerCase().includes("text/html")) return false;
  if (isLang(i.cookie)) return false;
  if (isCrawler(i.userAgent)) return false;
  const path = cleanPath(i.path);
  const gated = GATED_EXACT.has(path) || GATED_PREFIX.some((p) => path === p || path.startsWith(`${p}/`));
  if (!gated) return false;
  if (MCP_DONE.test(path)) return false;
  if (AUTH_PAGES.has(path) && inMcpFlow(i.search ?? "")) return false;
  return true;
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
