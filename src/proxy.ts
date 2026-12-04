import { NextResponse, type NextRequest } from "next/server";

import { routeFor } from "@/lib/hosts";

/** Keeps the shop on gituas.com and the newsroom on hawalnoos.com (rules in src/lib/hosts.ts). */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const route = routeFor(request.headers.get("host") ?? "", pathname, search);
  // 308 for the permanent address changes (www to the bare domain, the website's pages on the newsroom host), 307 otherwise.
  if (route.kind === "redirect") return NextResponse.redirect(route.url, route.permanent ? 308 : 307);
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
