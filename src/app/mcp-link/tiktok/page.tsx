import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { loadAccountLists } from "@/app/app/data";
import { auth } from "@/auth";
import { linkProblem, linkShell } from "../shell";
import { db } from "@/lib/db";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { peekLink } from "@/lib/mcp/links";
import { readTikTokLink } from "@/lib/mcp/tiktok-link";
import { zoneOf } from "@/lib/time-zone";
import { can } from "@/lib/workspace/roles";
import { TikTokLinkClient } from "./tiktok-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * Personal TikTok link: the AI app prepared a post (picture or video, caption); here the person sees TikTok's own settings and posts it
 * themselves. Sign-in is required and the link must be theirs. Viewing does not use the link up; posting does.
 */
export default async function TikTokLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const t = typeof sp.t === "string" ? sp.t : "";
  return linkShell(async (lang) => {
    const w = mcpWords(lang);
    if (!mcpEnabled()) return linkProblem(lang, "invalid");
    const userId = (await auth())?.user?.id;
    if (!userId) {
      // Sign in first and come back here (the link stays the one credential for the post).
      if (!t) return linkProblem(lang, "invalid");
      redirect(`/login?next=${encodeURIComponent(`/mcp-link/tiktok?t=${t}`)}`);
    }
    const seen = await peekLink(t, "tiktok", { userId });
    if (!seen.ok || !mcpTenantAllowed(seen.link.tenantId)) return linkProblem(lang, seen.ok ? "invalid" : seen.reason);
    const prepared = readTikTokLink(seen.link);
    const m = await db.membership.findFirst({ where: { userId, tenantId: seen.link.tenantId }, select: { role: true, tenant: { select: { name: true, kind: true, region: true, timeZone: true } } } });
    if (!prepared || !m || m.tenant.kind !== "MERCHANT" || !can(m.role, "publish") || !can(m.role, "configure")) return linkProblem(lang, "invalid");
    // Id, name and picture only: no token or scope ever goes to the page.
    const accounts = (await loadAccountLists(seen.link.tenantId)).TIKTOK;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.link.tiktokTitle}</h1>
        <p className="gm-hint" style={{ margin: 0 }}>
          {w.consent.workspace}: <bdi>{m.tenant.name}</bdi>
        </p>
        <p style={{ margin: 0 }}>{w.link.tiktokHint}</p>
        <TikTokLinkClient
          token={t}
          accounts={accounts}
          caption={prepared.caption}
          mediaUrl={prepared.media.url}
          mediaUrls={prepared.mediaList?.map((f) => f.url)}
          isVideo={prepared.media.type === "VIDEO"}
          when={prepared.when ?? null}
          zone={zoneOf(m.tenant)}
          autoAddMusic={prepared.autoAddMusic}
          coverMs={prepared.coverMs}
        />
      </div>
    );
  });
}
