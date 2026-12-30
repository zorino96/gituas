import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { linkProblem, linkShell } from "../shell";
import { db } from "@/lib/db";
import { dict } from "@/lib/i18n";
import { currentWorkspace } from "@/app/app/data";
import { GapNotes } from "@/app/connect/gap-notes";
import { connectGaps } from "@/lib/oauth/gaps";
import { connectNotice } from "@/lib/oauth/notice";
import { consentConnections, type ConnectedKey } from "@/lib/mcp/consent-connections";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { consumeLink, peekLink } from "@/lib/mcp/links";
import { TELEGRAM_HUB } from "@/lib/mcp/telegram-hints";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { can } from "@/lib/workspace/roles";
import { ConnectButton } from "./connect-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", whatsapp: "WhatsApp" };
const PROVIDER_OF: Record<string, string> = { facebook: "META_FACEBOOK", instagram: "META_INSTAGRAM", youtube: "YOUTUBE" };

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
    const d = dict(lang);
    // A platform that sent the person back with a problem: one safe sentence (unknown codes get the generic one).
    const problem = typeof sp.error === "string" && sp.error ? connectNotice(sp.error, lang, d) : null;
    const noticeEl = problem ? (
      <p className="gm-err" role="alert" style={{ margin: 0 }}>
        {problem.text} {problem.upgrade ? <Link href="/app/billing" className="gm-link">{d.settings.billingLink}</Link> : null}
      </p>
    ) : null;
    // Sent back here by a connect that finished.
    const justBack = typeof sp.connected === "string" && !problem;
    const done = <p role="status" style={{ margin: 0 }}>{w.back.connected}</p>;
    const seen = await peekLink(t, "connect", { userId });
    // A link that ran out while the person was on the platform's page: the connect it started still worked.
    if (!seen.ok && (seen.reason === "used" || seen.reason === "expired") && justBack) return done;
    if (!seen.ok || !mcpTenantAllowed(seen.link.tenantId)) {
      return (
        <>
          {noticeEl}
          {linkProblem(lang, seen.ok ? "invalid" : seen.reason)}
        </>
      );
    }
    const platform = typeof seen.link.payload.platform === "string" ? seen.link.payload.platform : "";
    // Same rule as the connect step (and WhatsApp's session("configure")): a shop member whose role may configure. Said here, before a button
    // that would only fail (and a single-platform link would be used up for nothing).
    const m = await db.membership.findFirst({ where: { userId, tenantId: seen.link.tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
    if (!m || m.tenant.kind !== "MERCHANT" || !can(m.role, "configure")) return linkProblem(lang, "not_allowed");
    const tenant = await db.tenant.findUnique({ where: { id: seen.link.tenantId }, select: { name: true } });
    // What the platform pages of this link can show: the names of the connected accounts, and what a connect did not give.
    const { tenantId } = seen.link;
    const names = (await consentConnections([tenantId]).catch(() => null))?.[tenantId] ?? {};
    const gaps = await connectGaps(tenantId);
    // A note's own reconnect button goes into the workspace being worked in: offered only when that is the link's (the platform
    // buttons below switch to it by themselves).
    const gapsNext = gaps.length && (await currentWorkspace().catch(() => null))?.id === tenantId ? `/mcp-link/connect?t=${t}` : null;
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
          {justBack ? <p role="status" style={{ margin: 0 }}>{device ? w.link.deviceConnected : w.back.connected}</p> : null}
          {noticeEl}
          <GapNotes gaps={gaps} lang={lang} next={gapsNext} />
          {Object.entries(NAMES).map(([key, name]) => {
            const account = names[key as ConnectedKey];
            return <ConnectButton key={key} token={t} platform={key} label={account ? `✓ ${name} · ${account}` : name} soon={key === "tiktok" && tiktokSoon} />;
          })}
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
    const account = names[platform as ConnectedKey];
    if (justBack && account) {
      const own = gaps.filter((g) => g.provider === PROVIDER_OF[platform]);
      // Nothing left to repair: the link has done its work.
      if (!own.length) await consumeLink(t, "connect", { userId });
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h1 className="gm-title kufi" style={{ margin: 0 }}>
            ✓ {NAMES[platform]}: <bdi>{account}</bdi>
          </h1>
          {done}
          <GapNotes gaps={own} lang={lang} next={gapsNext} />
        </div>
      );
    }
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
