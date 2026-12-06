import { NextResponse, type NextRequest } from "next/server";

import { routeFor } from "@/lib/hosts";
import { isLang, LANG_COOKIE } from "@/lib/i18n/lang";

/** Keeps the shop on gituas.com and the newsroom on hawalnoos.com (rules in src/lib/hosts.ts). */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // ?ui_lang= (not ?lang=, which the newsroom news filter uses) arrives from the other domain's redirect (cookies do not cross domains): set the cookie when the value is one of ours, then strip it. Unknown values are dropped unread.
  if (request.nextUrl.searchParams.has("ui_lang") && (request.method === "GET" || request.method === "HEAD") && !pathname.startsWith("/api/")) {
    const lang = request.nextUrl.searchParams.get("ui_lang");
    const clean = request.nextUrl.clone();
    clean.searchParams.delete("ui_lang");
    const res = NextResponse.redirect(clean, 307);
    if (isLang(lang)) res.cookies.set(LANG_COOKIE, lang, { sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
    return res;
  }
  const route = routeFor(request.headers.get("host") ?? "", pathname, search);
  // 308 for the permanent address changes (www to the bare domain, the website's pages on the newsroom host), 307 otherwise.
  if (route.kind === "redirect") {
    const target = new URL(route.url);
    const chosen = request.cookies.get(LANG_COOKIE)?.value;
    // Carry the visitor's language over to the other domain (the newsroom pages the shop domain hands off).
    if (isLang(chosen) && target.host !== request.nextUrl.host && target.pathname.startsWith("/newsroom")) target.searchParams.set("ui_lang", chosen);
    return NextResponse.redirect(target, route.permanent ? 308 : 307);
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
  return NextResponse.next();
}

export const config = {
  // Everything except build assets; routeFor itself lets APIs, media and files through.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
