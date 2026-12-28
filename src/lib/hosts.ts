// The shop lives on gituas.com. The retired hawalnoos.com addresses (and any www copy of
// ours) are sent on to it with a permanent redirect. gituas.vercel.app, previews and
// localhost serve everything as before (platform OAuth callbacks come back there).

import { acceptedLanguages, detectLang } from "@/lib/i18n/detect";
import { isLang } from "@/lib/i18n/lang";
import { hasPage } from "@/lib/site/coverage";
import { LANG_TO_SITE, PARTIAL_LANGS, type PartialLang, type PublicLang } from "@/lib/site/langs";

export const SHOP_ORIGIN = "https://gituas.com";

const SHOP_HOSTS = new Set(["gituas.com", "www.gituas.com"]);
/** The retired newsroom domain: every request is moved to the shop domain (308, so a POST keeps its method and body). */
const RETIRED_HOSTS = new Set(["hawalnoos.com", "www.hawalnoos.com"]);

export type Route = { kind: "next" } | { kind: "rewrite"; path: string } | { kind: "redirect"; url: string; permanent?: boolean };

const NEXT: Route = { kind: "next" };
const AUTH_PAGES = new Set(["/login", "/signup", "/forgot"]);
/** Pages of the retired newsroom: they have no counterpart, so they land on the shop's home. */
const RETIRED_PAGES = /^\/newsroom(\/|$)/;
/** The Gituas MCP server (shop only): its endpoint, consent page, personal-link pages and OAuth/MCP discovery documents. */
const MCP_PATHS = /^\/(mcp|mcp-oauth|mcp-link|\.well-known)(\/|$)/;

/** Where a request belongs, by host and path. Pure, so the proxy stays thin and testable. */
export function routeFor(hostHeader: string, path: string, search: string): Route {
  const host = hostHeader.toLowerCase().split(":")[0];
  if (RETIRED_HOSTS.has(host)) {
    const retired = RETIRED_PAGES.test(path);
    return { kind: "redirect", url: `${SHOP_ORIGIN}${retired ? "/" : path + search}`, permanent: true };
  }
  if (!SHOP_HOSTS.has(host)) return NEXT;
  // Plumbing and files are served as they are.
  if (path.startsWith("/api/") || path.startsWith("/_next/") || path.startsWith("/m/") || /\.[a-z0-9]+$/i.test(path)) return NEXT;

  const params = new URLSearchParams(search);
  const next = params.get("next") ?? "";

  // The shop domain: its root opens the shop (or the shop's sign-in).
  if (host !== "gituas.com") return { kind: "redirect", url: `${SHOP_ORIGIN}${path}${search}`, permanent: true };
  // /welcome is the root's internal page (the proxy rewrites "/" to it): asked for directly, it is the root.
  if (path === "/welcome") return { kind: "redirect", url: `${SHOP_ORIGIN}/${search}`, permanent: true };
  // Its root is the public welcome page; that page sends signed-in people on to /app. The proxy sends signed-out visitors on to their language's home (see rootLang).
  if (path === "/") return { kind: "rewrite", path: "/welcome" };
  // MCP clients and their discovery requests pass through untouched (no sign-in rewrite, no language rule).
  if (MCP_PATHS.test(path)) return NEXT;
  if (AUTH_PAGES.has(path)) {
    // A bare sign-in is the shop's. A failed attempt (?error=) keeps the login page's own cookie-based fallback.
    if (!next && !params.has("callbackUrl") && !params.has("error")) {
      params.set("next", "/app");
      return { kind: "redirect", url: `${SHOP_ORIGIN}${path}?${params.toString()}` };
    }
  }
  return NEXT;
}

const PUBLIC_DUPLICATE_PATHS = /^\/((en|ku|ar|es|pt|welcome|privacy|terms|data-deletion)(\/|$))/;

/**
 * Whether a response must carry `X-Robots-Tag: noindex`: the public pages served from any host that is not gituas.com
 * (gituas.vercel.app, which still serves this code for the platform OAuth callbacks, the Railway address,
 * previews). Those are copies of the real site; search engines must not list them next to it. Nothing is redirected: the
 * OAuth and bridge paths on those hosts keep working.
 */
export function noindexFor(hostHeader: string, path: string): boolean {
  const host = hostHeader.toLowerCase().split(":")[0];
  if (SHOP_HOSTS.has(host) || RETIRED_HOSTS.has(host)) return false;
  return PUBLIC_DUPLICATE_PATHS.test(path);
}

/** The cookie Auth.js sets for a signed-in person (plain and chunked, with and without the secure prefix). */
export function hasSessionCookie(names: Iterable<string>): boolean {
  for (const n of names) if (/^(__Secure-)?authjs\.session-token(\.\d+)?$/.test(n) || /^(__Secure-)?next-auth\.session-token(\.\d+)?$/.test(n)) return true;
  return false;
}

/** The website's own cookie for a Spanish or Portuguese reader: the app has neither language, so gm_lang holds "en" beside it. */
export const SITE_COOKIE = "gm_site";

/** The value as a partial language whose home page is published, so "/" never sends anyone to a 404. */
const liveHome = (v: unknown): PartialLang | undefined => PARTIAL_LANGS.find((l) => l === v && hasPage(l, ""));

/**
 * The website language a signed-out visitor of "/" is sent to: the language they chose before (gm_lang cookie), else the
 * browser's (Accept-Language; English for the world and for crawlers, Arabic for an Arabic browser in Iraq; rules in
 * src/lib/i18n/detect.ts). Never the user agent. Spanish and Portuguese exist only outside Iraq and only once their home
 * page is published: the gm_site cookie wins over an "en" gm_lang, and with no cookie the browser's order decides.
 */
export function rootLang(o: { cookie?: string | null; site?: string | null; acceptLanguage?: string | null; country?: string | null }): PublicLang {
  const outside = o.country?.toUpperCase() !== "IQ";
  const chosen = outside && (!isLang(o.cookie) || o.cookie === "en") ? liveHome(o.site) : undefined;
  if (chosen) return chosen;
  if (isLang(o.cookie)) return LANG_TO_SITE[o.cookie];
  if (outside) {
    const first = acceptedLanguages(o.acceptLanguage).find((l) => ["ku", "ckb", "ar", "en"].includes(l) || liveHome(l));
    const partial = liveHome(first);
    if (partial) return partial;
  }
  return LANG_TO_SITE[detectLang({ acceptLanguage: o.acceptLanguage, country: o.country, publicSite: true })];
}

/**
 * The address the visitor actually used. Self-hosted `next start` puts its own listen address
 * (http://localhost:3000) in `req.url`; the Host header our Caddy forwards says which of our
 * domains it was. Only our own domains are trusted, so a forged Host can never steer a redirect
 * elsewhere, and on any other host (vercel.app, previews, localhost) the URL is left as it is.
 */
export function publicUrl(req: { url: string; headers: Headers }): URL {
  const url = new URL(req.url);
  const raw = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  const host = raw.split(",")[0].trim().toLowerCase().split(":")[0];
  if (SHOP_HOSTS.has(host) && url.host !== host) {
    url.protocol = "https:";
    url.host = host;
    url.port = "";
  }
  return url;
}

/** Origins our own pages may send people back to after a platform connect. */
export function isAppOrigin(origin: string): boolean {
  const allowed = new Set([
    SHOP_ORIGIN,
    "https://www.gituas.com",
    "https://gituas.vercel.app",
    "http://localhost:3001",
  ]);
  const own = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (own) allowed.add(own);
  return allowed.has(origin);
}
