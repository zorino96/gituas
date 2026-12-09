import { NextResponse, type NextRequest } from "next/server";

import { hasSessionCookie, noindexFor, routeFor, rootLang, SHOP_ORIGIN } from "@/lib/hosts";
import { chooserUrl, isGateHost, needsLanguageChoice } from "@/lib/i18n/gate";
import { isLang, LANG_COOKIE, langCookieOptions } from "@/lib/i18n/lang";

/** Keeps the shop on gituas.com and the newsroom on hawalnoos.com (rules in src/lib/hosts.ts). */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // ?ui_lang= (not ?lang=, which the newsroom news filter uses) arrives from the other domain's redirect (cookies do not cross domains): set the cookie when the value is one of ours, then strip it. Unknown values are dropped unread.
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
  // 308 for the permanent address changes (www to the bare domain, the website's pages on the newsroom host), 307 otherwise.
  if (route.kind === "redirect") {
    const target = new URL(route.url);
    const chosen = request.cookies.get(LANG_COOKIE)?.value;
    // Carry the visitor's language over to the other domain (the newsroom pages the shop domain hands off).
    if (isLang(chosen) && target.host !== request.nextUrl.host && target.pathname.startsWith("/newsroom")) target.searchParams.set("ui_lang", chosen);
    return NextResponse.redirect(target, route.permanent ? 308 : 307);
  }
  // The shop domain's root: a signed-out visitor goes to the website in their language (the saved choice, else the browser's; English for crawlers and everyone we cannot read). A signed-in person keeps the rewrite, and the welcome page sends them on to /app.
  if (route.kind === "rewrite" && route.path === "/welcome" && (request.method === "GET" || request.method === "HEAD") && !hasSessionCookie(request.cookies.getAll().map((c) => c.name))) {
    const lang = rootLang({ cookie: request.cookies.get(LANG_COOKIE)?.value, acceptLanguage: request.headers.get("accept-language"), country: request.headers.get("cf-ipcountry") });
    const res = NextResponse.redirect(`${SHOP_ORIGIN}/${lang}${search}`, 302);
    // The answer depends on the visitor's language and cookie: never reuse it for someone else.
    res.headers.set("Vary", "Accept-Language, Cookie");
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  }
  // The language gate: a person opening the shop for the first time picks a language before anything else (rules and exemptions in src/lib/i18n/gate.ts).
  if (
    isGateHost(hostHeader) &&
    needsLanguageChoice({
      method: request.method,
      accept: request.headers.get("accept"),
      path: pathname,
      search,
      cookie: request.cookies.get(LANG_COOKIE)?.value,
      userAgent: request.headers.get("user-agent"),
      internalFetch: request.headers.has("rsc") || request.headers.has("next-router-prefetch") || request.headers.has("next-action"),
    })
  ) {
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
  matcher: ["/((?!_next/static|_next/image).*)"],
};
