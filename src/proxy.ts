import { NextResponse, type NextRequest } from "next/server";

import { hasSessionCookie, noindexFor, routeFor, rootLang, SHOP_ORIGIN, SITE_COOKIE } from "@/lib/hosts";
import { clientIp } from "@/lib/client-ip";
import { chooserUrl, isGateHost, languageWithoutAsking, needsLanguageChoice } from "@/lib/i18n/gate";
import { ipPlace } from "@/lib/i18n/ip-place";
import { isCrawler } from "@/lib/i18n/bots";
import { isLang, LANG_COOKIE, langCookieOptions } from "@/lib/i18n/lang";
import { SOURCE_COOKIE, sourceCookieOptions, sourceOfVisit } from "@/lib/signup-source";

export function proxy(request: NextRequest) {
  const res = answer(request);
  rememberSource(request, res);
  return res;
}

/** A signed-out person's first page opened from a campaign link or another website: kept for sign-up (src/lib/signup-source.ts). The first one wins. */
function rememberSource(request: NextRequest, res: NextResponse): void {
  const host = request.headers.get("host") ?? "";
  if (request.method !== "GET" || !isGateHost(host) || host.toLowerCase().startsWith("www.")) return;
  if (!request.headers.get("accept")?.includes("text/html") || isCrawler(request.headers.get("user-agent"))) return;
  if (request.cookies.has(SOURCE_COOKIE) || hasSessionCookie(request.cookies.getAll().map((c) => c.name))) return;
  const source = sourceOfVisit({ path: request.nextUrl.pathname, params: request.nextUrl.searchParams, referer: request.headers.get("referer") });
  if (source) res.cookies.set(SOURCE_COOKIE, JSON.stringify(source), sourceCookieOptions());
}

/** Keeps the shop on gituas.com and sends the retired hawalnoos.com addresses there (rules in src/lib/hosts.ts). */
function answer(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  // ?ui_lang= arrives from a redirect (cookies do not cross domains): set the cookie when the value is one of ours, then strip it. Unknown values are dropped unread.
  if (request.nextUrl.searchParams.has("ui_lang") && (request.method === "GET" || request.method === "HEAD") && !pathname.startsWith("/api/")) {
    const lang = request.nextUrl.searchParams.get("ui_lang");
    const clean = request.nextUrl.clone();
    clean.searchParams.delete("ui_lang");
    const res = NextResponse.redirect(clean, 307);
    if (isLang(lang)) res.cookies.set(LANG_COOKIE, lang, langCookieOptions());
    return res;
  }
  const hostHeader = request.headers.get("host") ?? "";
  const route = routeFor(hostHeader, pathname, search);
  // 308 for the permanent address changes (www to the bare domain, the retired hawalnoos.com domain), 307 otherwise.
  if (route.kind === "redirect") {
    const target = new URL(route.url);
    return NextResponse.redirect(target, route.permanent ? 308 : 307);
  }
  // The shop domain's root: a signed-out visitor goes to the website in their language (the saved choice, else the browser's; English for crawlers and everyone we cannot read). A signed-in person keeps the rewrite, and the welcome page sends them on to /app.
  if (route.kind === "rewrite" && route.path === "/welcome" && (request.method === "GET" || request.method === "HEAD") && !hasSessionCookie(request.cookies.getAll().map((c) => c.name))) {
    const lang = rootLang({ cookie: request.cookies.get(LANG_COOKIE)?.value, site: request.cookies.get(SITE_COOKIE)?.value, acceptLanguage: request.headers.get("accept-language"), country: request.headers.get("cf-ipcountry") });
    const res = NextResponse.redirect(`${SHOP_ORIGIN}/${lang}${search}`, 302);
    // The answer depends on the visitor's language and cookie: never reuse it for someone else.
    res.headers.set("Vary", "Accept-Language, Cookie");
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  }
  // The language gate: a person opening the shop for the first time picks a language before anything else (rules and exemptions in src/lib/i18n/gate.ts).
  const visit = {
    method: request.method,
    accept: request.headers.get("accept"),
    path: pathname,
    search,
    cookie: request.cookies.get(LANG_COOKIE)?.value,
    userAgent: request.headers.get("user-agent"),
    internalFetch: request.headers.has("rsc") || request.headers.has("next-router-prefetch") || request.headers.has("next-action"),
  };
  // Nobody is asked whose language is already plain (the address's ?lang=, the Kurdish or Arabic website they came from, or English outside Iraq): it is saved now and this very page already reads it.
  const given = isGateHost(hostHeader)
    ? languageWithoutAsking({ ...visit, place: ipPlace(clientIp(request.headers)), acceptLanguage: request.headers.get("accept-language"), referer: request.headers.get("referer") })
    : null;
  if (given) {
    request.cookies.set(LANG_COOKIE, given);
    const headers = new Headers(request.headers);
    if (pathname.startsWith("/app/")) headers.set("x-gituas-next", pathname + search);
    const res = NextResponse.next({ request: { headers } });
    res.cookies.set(LANG_COOKIE, given, langCookieOptions());
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
  if (isGateHost(hostHeader) && needsLanguageChoice(visit)) {
    const to = request.nextUrl.clone();
    const [chooserPath, chooserQuery] = chooserUrl(pathname, search).split("?");
    to.pathname = chooserPath;
    to.search = `?${chooserQuery}`;
    const res = NextResponse.redirect(to, 307);
    // The answer depends on the visitor's cookie: never reuse it for someone else.
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
  if (route.kind === "rewrite") {
    const url = request.nextUrl.clone();
    url.pathname = route.path;
    // Behind our own Caddy the request says https, but Next listens on plain http: an https rewrite would be fetched as an outside URL and fail.
    if (process.env.SELF_HOSTED === "1") url.protocol = "http:";
    return NextResponse.rewrite(url);
  }
  // The shop layout reads this to send a signed-out visitor to the sign-in with the page they asked for (see src/lib/billing/pay-link.ts).
  if (pathname.startsWith("/app/")) {
    const headers = new Headers(request.headers);
    headers.set("x-gituas-next", pathname + search);
    return NextResponse.next({ request: { headers } });
  }
  const res = NextResponse.next();
  // A copy of the public site on another address (gituas.vercel.app, the Railway address, previews) must not be listed beside the real one.
  if (noindexFor(hostHeader, pathname)) res.headers.set("X-Robots-Tag", "noindex");
  return res;
}

export const config = {
  // Everything except build assets; routeFor itself lets APIs, media and files through.
  // api/mcp/file and api/mcp/upload (the in-chat upload box's PUT) take whole files: a body that passes through here is cut at 10 MB
  // (proxyClientMaxBodySize) without any error, which once posted the first 12 seconds of a video.
  matcher: ["/((?!_next/static|_next/image|api/mcp/file|api/mcp/upload).*)"],
};
