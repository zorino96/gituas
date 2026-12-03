import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { linkProblem, linkShell } from "../shell";
import { db } from "@/lib/db";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { peekLink } from "@/lib/mcp/links";
import { ConnectButton } from "./connect-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube" };

/** Personal connect link: shows the shop and the platform, then goes on through the normal connect start. Viewing does not use the link up. */
export default async function ConnectLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const t = typeof sp.t === "string" ? sp.t : "";
  return linkShell(async (lang) => {
    const w = mcpWords(lang);
    if (!mcpEnabled()) return linkProblem(lang, "invalid");
    const userId = (await auth())?.user?.id;
    if (!userId) {
      // Sign in first and come back here (the link stays the one credential for the platform step).
      if (!t) return linkProblem(lang, "invalid");
      redirect(`/login?next=${encodeURIComponent(`/mcp-link/connect?t=${t}`)}`);
    }
    const seen = await peekLink(t, "connect", { userId });
    if (!seen.ok || !mcpTenantAllowed(seen.link.tenantId)) return linkProblem(lang, seen.ok ? "invalid" : seen.reason);
    const platform = typeof seen.link.payload.platform === "string" ? seen.link.payload.platform : "";
    const tenant = await db.tenant.findUnique({ where: { id: seen.link.tenantId }, select: { name: true } });
    if (!platform) {
      // The hub: every platform on one page, one button each.
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.link.hubTitle}</h1>
          <p className="gm-hint" style={{ margin: 0 }}>
            {w.consent.workspace}: <bdi>{tenant?.name ?? ""}</bdi>
          </p>
          <p style={{ margin: 0 }}>{w.link.hubHint}</p>
          {Object.entries(NAMES).map(([key, name]) => (
            <ConnectButton key={key} token={t} platform={key} label={name} />
          ))}
        </div>
      );
    }
    if (!NAMES[platform]) return linkProblem(lang, "invalid");
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.link.connectTitle(NAMES[platform])}</h1>
        <p className="gm-hint" style={{ margin: 0 }}>
          {w.consent.workspace}: <bdi>{tenant?.name ?? ""}</bdi>
        </p>
        <p style={{ margin: 0 }}>{w.link.connectHint}</p>
        <ConnectButton token={t} />
      </div>
    );
  });
}
