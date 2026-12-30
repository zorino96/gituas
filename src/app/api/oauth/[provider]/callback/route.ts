import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { auth } from "@/auth";
import { isAppOrigin, publicUrl } from "@/lib/hosts";
import { recordConnectStep } from "@/lib/oauth/connect-steps";
import { completeOAuth, NoAdAccountError } from "@/lib/oauth/flow";
import { ConnectRefusedError, providerErrorCode } from "@/lib/oauth/callback-error";
import { findProvider } from "@/lib/oauth/registry";
import { AccountLimitError } from "@/lib/oauth/account-limit";
import { oauthReturnTo } from "@/lib/oauth/return-to";
import type { OAuthProvider } from "@/generated/prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const upper = provider.toUpperCase() as OAuthProvider;
  // The address the person used (self-hosted, req.url is the local listen address).
  const url = publicUrl(req);
  // TikTok's Marketing API names the grant `auth_code`; everyone else says `code`.
  const code = url.searchParams.get("code") ?? url.searchParams.get("auth_code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  // Failures return the user to the surface they started from, when the state
  // row still says where that was. Read before completeOAuth, which uses the row up.
  const started = state ? await db.oAuthState.findUnique({ where: { state }, select: { redirectTo: true, tenantId: true, userId: true } }).catch(() => null) : null;
  const home = started?.redirectTo ?? "/app/settings";
  const stopped = (code: string) =>
    recordConnectStep("integrations.connect_stopped", { tenantId: started?.tenantId, userId: started?.userId, provider: upper, ua: req.headers.get("user-agent"), code });

  if (oauthError) {
    // Our own code only, never the platform's words.
    console.warn(`[oauth:${upper.toLowerCase().replace(/[^a-z_]/g, "").slice(0, 20)}] returned without a connect:`, providerErrorCode(provider, oauthError));
    await stopped(providerErrorCode(provider, oauthError));
    const back = new URL(home, url);
    back.searchParams.set("error", providerErrorCode(provider, oauthError));
    return NextResponse.redirect(back);
  }
  if (!code || !state) {
    await stopped("oauth_failed");
    const back = new URL(home, url);
    back.searchParams.set("error", "oauth_failed");
    return NextResponse.redirect(back);
  }

  // The provider calls back on the app's registered address; the person's session lives on the
  // domain the connect started from. Send the callback there, so it is finished with that session.
  const startOrigin = /^https?:\/\//.test(home) ? new URL(home).origin : null;
  if (startOrigin && startOrigin !== url.origin && isAppOrigin(startOrigin)) {
    return NextResponse.redirect(`${startOrigin}${url.pathname}${url.search}`);
  }
  try {
    const session = await auth();
    const { redirectTo } = await completeOAuth(upper, code, state, session?.user?.id ?? null);
    const back = new URL(redirectTo, url);
    back.searchParams.set("connected", upper.toLowerCase());
    return NextResponse.redirect(back);
  } catch (err) {
    // Raw messages can echo provider API bodies (token-exchange responses),
    // which must not end up in the URL / browser history. Log server-side,
    // forward an opaque code.
    const msg = err instanceof Error ? err.message : "OAuth failed";
    // The address is anybody's to write: only a provider we know is named, since the tag reaches the owner's notice.
    console.error(`[oauth:${findProvider(upper) ? upper.toLowerCase() : "unknown"}] callback failed:`, msg);
    const code = err instanceof AccountLimitError
      ? "account_limit"
      : err instanceof ConnectRefusedError
      ? err.code
      : err instanceof NoAdAccountError
      ? "no_ad_account"
      : /no page token returned/i.test(msg)
      ? "no_pages"
      : /state/i.test(msg)
      ? "state_expired"
      : /exchange|token/i.test(msg)
        ? "token_exchange_failed"
        : /session mismatch/i.test(msg)
          ? "session_mismatch"
        : /mismatch/i.test(msg)
          ? "provider_mismatch"
          : "oauth_failed";
    await stopped(code);
    // Facebook sent no Page: a page of our own explains what to do, and keeps the way back to where the connect started.
    if (code === "no_pages" && upper === "META_FACEBOOK") {
      const from = new URL(home, url);
      const help = new URL("/connect/facebook/no-page", url);
      help.searchParams.set("next", oauthReturnTo(from.pathname + from.search));
      return NextResponse.redirect(help);
    }
    const back = new URL(home, url);
    back.searchParams.set("error", code);
    return NextResponse.redirect(back);
  }
}
