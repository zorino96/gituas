import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { linkProblem, linkShell } from "../shell";
import { db } from "@/lib/db";
import { dict } from "@/lib/i18n";
import { connectErrorNotice } from "@/app/app/assistant/chat-connect-error";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { peekLink } from "@/lib/mcp/links";
import { TELEGRAM_HUB } from "@/lib/mcp/telegram-hints";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { can } from "@/lib/workspace/roles";
import { ConnectButton } from "./connect-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", whatsapp: "WhatsApp" };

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
    // Same rule as the connect step (and WhatsApp's session("configure")): a shop member whose role may configure. Said here, before a button
    // that would only fail (and a single-platform link would be used up for nothing).
    const m = await db.membership.findFirst({ where: { userId, tenantId: seen.link.tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
    if (!m || m.tenant.kind !== "MERCHANT" || !can(m.role, "configure")) return linkProblem(lang, "not_allowed");
    const tenant = await db.tenant.findUnique({ where: { id: seen.link.tenantId }, select: { name: true } });
    // A platform that sent the person back with a problem: one safe sentence (unknown codes get the generic one).
    const notice = typeof sp.error === "string" && sp.error ? connectErrorNotice(sp.error, dict(lang))?.text : undefined;
    const noticeEl = notice ? <p className="gm-err" role="alert" style={{ margin: 0 }}>{notice}</p> : null;
    const tiktokSoon = await tiktokConnectSoon(seen.link.tenantId).catch(() => true);
    if (!platform) {
      // The hub: every platform on one page, one button each. "device": opened from "Finish on another device" of the app, not from an AI app.
      const device = seen.link.payload.from === "device";
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.link.hubTitle}</h1>
          <p className="gm-hint" style={{ margin: 0 }}>
            {w.consent.workspace}: <bdi>{tenant?.name ?? ""}</bdi>
          </p>
          <p style={{ margin: 0 }}>{device ? w.link.deviceHint : w.link.hubHint}</p>
          {device && sp.connected && !notice ? <p role="status" style={{ margin: 0 }}>{w.link.deviceConnected}</p> : null}
          {noticeEl}
          {Object.entries(NAMES).map(([key, name]) => (
            <ConnectButton key={key} token={t} platform={key} label={name} soon={key === "tiktok" && tiktokSoon} />
          ))}
          <p className="gm-hint" style={{ margin: 0 }}>{w.link.whatsappHint}</p>
          {telegramEnabledFor(seen.link.tenantId) ? (
            <>
              <ConnectButton token={t} platform="telegram" label={TELEGRAM_HUB[lang].name} />
              <p className="gm-hint" style={{ margin: 0 }}>{TELEGRAM_HUB[lang].hint}</p>
            </>
          ) : null}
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
        <p style={{ margin: 0 }}>{platform === "whatsapp" ? w.link.whatsappHint : w.link.connectHint}</p>
        {noticeEl}
        <ConnectButton token={t} soon={platform === "tiktok" && tiktokSoon} />
      </div>
    );
  });
}
