import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { recordConnectStep } from "@/lib/oauth/connect-steps";
import { buildAuthorizeUrl } from "@/lib/oauth/flow";
import type { OAuthProvider } from "@/generated/prisma/client";
import { currentWorkspace } from "@/app/app/data";
import { can } from "@/lib/workspace/roles";
import { oauthReturnTo, returnsToWorkspace } from "@/lib/oauth/return-to";
import { isAppOrigin, publicUrl } from "@/lib/hosts";
import { tiktokAdsConfigured } from "@/lib/ads/tiktok-config";
import { isSoon } from "@/lib/platform/coming-soon";
import { loadSoonFacts } from "@/lib/platform/coming-soon-facts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  // The address the person used (self-hosted, req.url is the local listen address).
  const here = publicUrl(req);
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", here));

  const { provider } = await ctx.params;
  const upper = provider.toUpperCase() as OAuthProvider;

  // Where to land after the provider sends the user back. Only our own
  // surfaces are allowed, so this can never become an open redirect.
  const next = here.searchParams.get("next");
  // The parsed, normalised path is what's checked and stored, so encoded
  // dot-segments can't smuggle in another host.
  const returnTo = oauthReturnTo(next);

  // The shop connects pages to the workspace being worked in,
  // and only owners and editors may. The operator dashboard keeps its own tenant.
  let tenantId: string;
  if (returnsToWorkspace(returnTo)) {
    const ws = await currentWorkspace();
    if (!ws) return NextResponse.redirect(new URL("/login", here));
    if (!can(ws.role, "configure")) {
      const back = new URL(returnTo, here);
      back.searchParams.set("error", "not_allowed");
      return NextResponse.redirect(back);
    }
    tenantId = ws.id;
  } else {
    const tenant = await db.tenant.findFirst({ where: { ownerId: session.user.id }, select: { id: true } });
    if (!tenant) return NextResponse.json({ error: "No tenant" }, { status: 400 });
    tenantId = tenant.id;
  }

  // While only the sandbox TikTok app takes new connections, anyone not on the sandbox list would land on TikTok's own developer-mode
  // page. Say "coming soon" here instead, whatever button or typed-in address got them to this route.
  if (upper === "TIKTOK" && isSoon("tiktok_connect", process.env, await loadSoonFacts(tenantId))) {
    const back = new URL(returnTo, here);
    back.searchParams.set("error", "tiktok_soon");
    return NextResponse.redirect(back);
  }

  // The provider always calls back on the app's registered address; remember
  // which of our domains this started on (gituas.com), so the
  // person lands back where their session is.
  const origin = here.origin;
  const backTo = isAppOrigin(origin) ? `${origin}${returnTo}` : returnTo;

  // The Settings screen asks the person to confirm they own the account or are authorized to manage
  // it, and sends ack=1 when they did; it is kept in the audit log. Other entry points just proceed.
  if (here.searchParams.get("ack") === "1") {
    await db.auditLog
      .create({
        data: {
          tenantId,
          actor: "USER",
          action: "integrations.authority_confirmed",
          reasoning: `Confirmed ownership of, or authorization to manage, the ${upper} account being connected.`,
          metadata: { provider: upper, userId: session.user.id },
        },
      })
      .catch(() => undefined);
  }

  // TikTok Ads is hidden where its app is not set up; a typed-in address gets the same answer as any failed connect.
  if (upper === "TIKTOK_ADS" && !tiktokAdsConfigured()) {
    const back = new URL(returnTo, here);
    back.searchParams.set("error", "oauth_failed");
    return NextResponse.redirect(back);
  }

  try {
    // switch=1: "use another account", so the platform must ask who is signing in.
    const opts = { ...(here.searchParams.get("more") === "1" ? { reask: true } : {}), ...(here.searchParams.get("switch") === "1" ? { switchAccount: true } : {}) };
    const url = Object.keys(opts).length
      ? await buildAuthorizeUrl(upper, tenantId, backTo, session.user.id, opts)
      : await buildAuthorizeUrl(upper, tenantId, backTo, session.user.id);
    await recordConnectStep("integrations.connect_started", { tenantId, userId: session.user.id, provider: upper, ua: req.headers.get("user-agent") });
    return NextResponse.redirect(url);
  } catch {
    // An opaque code only: the Error text can carry env names or provider details and must never reach the address bar.
    const back = new URL(returnTo, here);
    back.searchParams.set("error", "oauth_failed");
    return NextResponse.redirect(back);
  }
}
