// Two products on two domains, one app: the shop lives on gituas.com and the
// newsroom on hawalnoos.com. Sessions are per domain, so each product keeps
// its own sign-in. gituas.vercel.app, previews and localhost serve everything
// as before (platform OAuth callbacks come back there).

import { detectLang } from "@/lib/i18n/detect";
import { isLang } from "@/lib/i18n/lang";
import { LANG_TO_SITE, type SiteLang } from "@/lib/site/langs";

export const SHOP_ORIGIN = "https://gituas.com";
export const NEWSROOM_ORIGIN = "https://hawalnoos.com";

const SHOP_HOSTS = new Set(["gituas.com", "www.gituas.com"]);
const NEWS_HOSTS = new Set(["hawalnoos.com", "www.hawalnoos.com"]);

export type Route = { kind: "next" } | { kind: "rewrite"; path: string } | { kind: "redirect"; url: string; permanent?: boolean };

const NEXT: Route = { kind: "next" };
const AUTH_PAGES = new Set(["/login", "/signup", "/forgot"]);
/** Shop-only and operator-only areas. */
const SHOP_ONLY = /^\/(app|dashboard|mobile|w)(\/|$)/;
/** The public website's pages (landing, guides, pricing in /en /ku /ar) belong to the shop domain. */
const SITE_PAGES = /^\/(en|ku|ar)(\/|$)/;
const NEWSROOM = /^\/newsroom(\/|$)/;
/** The Gituas MCP server (shop only): its endpoint, consent page, personal-link pages and OAuth/MCP discovery documents. */
const MCP_PATHS = /^\/(mcp|mcp-oauth|mcp-link|\.well-known)(\/|$)/;

/** Where a request belongs, by host and path. Pure, so the proxy stays thin and testable. */
export function routeFor(hostHeader: string, path: string, search: string): Route {
  const host = hostHeader.toLowerCase().split(":")[0];
  if (!SHOP_HOSTS.has(host) && !NEWS_HOSTS.has(host)) return NEXT;
  // Plumbing and files are served as they are on either domain.
  if (path.startsWith("/api/") || path.startsWith("/_next/") || path.startsWith("/m/") || /\.[a-z0-9]+$/i.test(path)) return NEXT;

  const params = new URLSearchParams(search);
  const next = params.get("next") ?? "";

  if (NEWS_HOSTS.has(host)) {
    // MCP belongs to the shop domain only (307: the method and body of a POST survive).
    if (MCP_PATHS.test(path)) return { kind: "redirect", url: `${SHOP_ORIGIN}${path}${search}` };
    if (host !== "hawalnoos.com") return { kind: "redirect", url: `${NEWSROOM_ORIGIN}${path}${search}`, permanent: true };
    if (path === "/") return { kind: "rewrite", path: "/newsroom" };
    if (SITE_PAGES.test(path)) return { kind: "redirect", url: `${SHOP_ORIGIN}${path}${search}`, permanent: true };
    if (SHOP_ONLY.test(path)) return { kind: "redirect", url: `${SHOP_ORIGIN}${path}${search}` };
    if (AUTH_PAGES.has(path)) {
      if (next.startsWith("/app")) return { kind: "redirect", url: `${SHOP_ORIGIN}${path}${search}` };
      if (!next && !params.has("callbackUrl")) {
        params.set("next", "/newsroom/news");
        return { kind: "redirect", url: `${NEWSROOM_ORIGIN}${path}?${params.toString()}` };
      }
    }
    return NEXT;
  }

  // The shop domain: its root opens the shop (or the shop's sign-in).
  if (host !== "gituas.com") return { kind: "redirect", url: `${SHOP_ORIGIN}${path}${search}`, permanent: true };
  // /welcome is the root's internal page (the proxy rewrites "/" to it): asked for directly, it is the root.
  if (path === "/welcome") return { kind: "redirect", url: `${SHOP_ORIGIN}/${search}`, permanent: true };
  // Its root is the public welcome page; that page sends signed-in people on to /app. The proxy sends signed-out visitors on to /en, /ku or /ar (see rootLang).
  if (path === "/") return { kind: "rewrite", path: "/welcome" };
  // MCP clients and their discovery requests pass through untouched (no sign-in rewrite, no language rule).
  if (MCP_PATHS.test(path)) return NEXT;
  if (NEWSROOM.test(path)) return { kind: "redirect", url: `${NEWSROOM_ORIGIN}${path}${search}` };
  if (AUTH_PAGES.has(path)) {
    if (next.startsWith("/newsroom")) return { kind: "redirect", url: `${NEWSROOM_ORIGIN}${path}${search}` };
    // A bare sign-in is the shop's. A failed attempt (?error=) keeps the login page's own cookie-based fallback.
    if (!next && !params.has("callbackUrl") && !params.has("error")) {
      params.set("next", "/app");
      return { kind: "redirect", url: `${SHOP_ORIGIN}${path}?${params.toString()}` };
    }
  }
  return NEXT;
}

const PUBLIC_DUPLICATE_PATHS = /^\/((en|ku|ar|welcome|privacy|terms|data-deletion)(\/|$))/;

/**
 * Whether a response must carry `X-Robots-Tag: noindex`: the public pages served from any host that is not gituas.com or
 * hawalnoos.com (gituas.vercel.app, which still serves this code for the platform OAuth callbacks, the Railway address,
 * previews). Those are copies of the real site; search engines must not list them next to it. Nothing is redirected: the
 * OAuth and bridge paths on those hosts keep working.
 */
export function noindexFor(hostHeader: string, path: string): boolean {
  const host = hostHeader.toLowerCase().split(":")[0];
  if (SHOP_HOSTS.has(host) || NEWS_HOSTS.has(host)) return false;
  return PUBLIC_DUPLICATE_PATHS.test(path);
}

/** The cookie Auth.js sets for a signed-in person (plain and chunked, with and without the secure prefix). */
export function hasSessionCookie(names: Iterable<string>): boolean {
  for (const n of names) if (/^(__Secure-)?authjs\.session-token(\.\d+)?$/.test(n) || /^(__Secure-)?next-auth\.session-token(\.\d+)?$/.test(n)) return true;
  return false;
}

/**
 * The website language a signed-out visitor of "/" is sent to: the language they chose before (gm_lang cookie), else the
 * browser's (Accept-Language; English for the world and for crawlers, Arabic for an Arabic browser in Iraq; rules in
 * src/lib/i18n/detect.ts). Never the user agent.
 */
export function rootLang(o: { cookie?: string | null; acceptLanguage?: string | null; country?: string | null }): SiteLang {
  if (isLang(o.cookie)) return LANG_TO_SITE[o.cookie];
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
  if ((SHOP_HOSTS.has(host) || NEWS_HOSTS.has(host)) && url.host !== host) {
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
    NEWSROOM_ORIGIN,
    "https://www.gituas.com",
    "https://www.hawalnoos.com",
    "https://gituas.vercel.app",
    "http://localhost:3001",
  ]);
  const own = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (own) allowed.add(own);
  return allowed.has(origin);
}
