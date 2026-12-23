"use client";

import { Fragment, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";

import { normalizePhone } from "@/lib/merchant/phone";
import { disconnectAccountAction, saveWhatsAppAction } from "../actions";
import { disconnectWhatsAppAction } from "../whatsapp/actions";
import { TelegramSettingsRow, type TelegramSettings } from "../telegram/settings-row";
import { useLang, useT } from "@/lib/i18n/client";
import { ChatCard, type ChatCardState } from "./chat-card";
import { LanguageCard } from "./language-card";
import { ZoneCard, type ZoneOption } from "./zone-card";
import { PasswordCard } from "./password-card";
import { McpConnect } from "@/components/mcp-connect";
import { McpCard, type McpCardState } from "./mcp-card";
import { RedeemCard } from "./redeem-card";
import { TeamCard } from "./team-card";
import { teamWords } from "@/lib/i18n/team-words";
import type { TeamView } from "@/lib/workspace/team-view";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { TikTokSoonChip } from "@/components/soon-chip";
import { IceBreakersCard } from "./ice-breakers-card";
import { iceWords } from "@/lib/i18n/ice-words";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";

/** The account's picture. Facebook's picture addresses expire: then the first letter of the name, never a broken image. */
function AccountFace({ name, url }: { name: string; url: string | null }) {
  const [broken, setBroken] = useState(false);
  if (url && !broken) {
    // The picture may have failed before this page's script ran, when onError was not listened to yet: the ref looks once.
    const check = (el: HTMLImageElement | null) => {
      if (el?.complete && el.naturalWidth === 0) setBroken(true);
    };
    // eslint-disable-next-line @next/next/no-img-element
    return <img ref={check} src={url} alt="" width={26} height={26} style={{ borderRadius: 13 }} referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
  }
  return (
    <span
      aria-hidden="true"
      style={{ display: "inline-grid", placeItems: "center", flex: "none", width: 26, height: 26, borderRadius: 13, background: "var(--sunken)", border: "1px solid var(--line)", color: "var(--muted)", fontSize: 12, fontWeight: 700, textTransform: "uppercase" }}
    >
      {Array.from(name.replace(/^[@/]+/, ""))[0] ?? "?"}
    </span>
  );
}

interface Conn {
  provider: "META_FACEBOOK" | "META_INSTAGRAM" | "TIKTOK" | "YOUTUBE" | "TIKTOK_ADS";
  label: string;
  note: string;
  connected: boolean;
  name?: string;
  /** Every account connected for this platform (a workspace may have several). */
  accounts: { id: string; name: string; avatarUrl: string | null }[];
  /** TikTok only: connecting is still coming soon for this workspace, so the connect and reconnect buttons are replaced by a note. */
  soon?: boolean;
}

/** Iraqi numbers are shown back the way people read them: 0750 123 4567. */
function localForm(digits: string): string {
  if (/^9647\d{9}$/.test(digits)) {
    const d = "0" + digits.slice(3);
    return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  }
  return "+" + digits;
}

export function SettingsClient({
  slug,
  whatsappNumber,
  waNumber,
  telegram = null,
  connections,
  connected,
  connectError,
  account,
  setupPending = false,
  setupStores = [],
  redeem = null,
  team = null,
  staff = false,
  canBill = true,
  chat = null,
  mcp = null,
  igProfile = null,
  zone = null,
  partners = false,
  outside = false,
}: {
  account: { email: string | null; hasPassword: boolean };
  slug: string;
  whatsappNumber: string | null;
  /** The connected WhatsApp Business number (null: none; undefined: the row is not shown). */
  waNumber?: { phone: string } | null;
  /** The Telegram row (null = not shown: the Telegram flag is off for this workspace, or a role that may not configure). */
  telegram?: TelegramSettings | null;
  connections: Conn[];
  connected?: string;
  connectError?: string;
  /** The setup interview is on and not finished: a new connection goes on to it. */
  setupPending?: boolean;
  /** The stores whose setup answers can be opened again (empty while the interview is off). */
  setupStores?: { id: string; name: string }[];
  /** The test-code card (null = not shown: only the owner sees it). */
  redeem?: { unlimited: boolean } | null;
  /** The Team card (null = not shown: the team could not be read). */
  team?: { view: TeamView; workspaceName: string } | null;
  /** Staff (a role that may not configure): the accounts, WhatsApp number and setup answers are not offered. */
  staff?: boolean;
  /** Only the owner sees the billing link. */
  canBill?: boolean;
  /** The Chat card (null = not shown: the chat switched off for this kind of workspace, or a role that may not use it). */
  chat?: ChatCardState | null;
  /** Connected AI apps card (null = not shown: MCP off for this workspace, or a role that may not configure). */
  mcp?: McpCardState | null;
  /** Instagram quick questions and menu card (null = not shown: Instagram not connected, or a role that may not configure). */
  igProfile?: { workspaceId: string } | null;
  /** The time zone card (null = not shown: a workspace opened in Iraq, or a role that may not configure). */
  zone?: { current: string; options: ZoneOption[] } | null;
  /** The link to the owner's Partners page: true only for the platform owner while PARTNERS_ENABLED is on. */
  partners?: boolean;
  /** Opened outside Iraq: a WhatsApp number is written with + and the country code. */
  outside?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const s = t.settings;
  // not_allowed is worded with the team roles, not with the connect errors.
  const connectErrors: Record<string, string> = { ...s.connectErrors, not_allowed: t.common.notAllowed };
  // The person confirms they own the accounts they connect, or are authorized to manage them (an
  // agency for a client's Page). Remembered in this browser; the server records it when it is sent.
  const [ack, setAck] = useState(false);
  const [needAck, setNeedAck] = useState(false);
  useEffect(() => {
    try {
      setAck(window.localStorage.getItem("gm_authority_ack") === "1");
    } catch {
      /* storage blocked: the box simply starts empty */
    }
  }, []);
  const toggleAck = (v: boolean) => {
    setAck(v);
    if (v) setNeedAck(false);
    try {
      window.localStorage.setItem("gm_authority_ack", v ? "1" : "0");
    } catch {
      /* ignore */
    }
  };
  const connectHref = (provider: string) => `/api/oauth/${provider.toLowerCase()}/start?next=/app/${setupPending && (provider === "META_FACEBOOK" || provider === "META_INSTAGRAM") ? "setup" : "settings"}${ack ? "&ack=1" : ""}`;
  const [raw, setRaw] = useState(whatsappNumber ? (outside ? `+${whatsappNumber}` : localForm(whatsappNumber)) : "");
  const [saved, setSaved] = useState<string | null>(whatsappNumber);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const preview = raw.trim() ? normalizePhone(raw, { outside }) : null;
  const handoff = origin ? `${origin}/w/${slug}` : `/w/${slug}`;

  function save() {
    setMessage(null);
    start(async () => {
      const r = await saveWhatsAppAction(raw);
      if (r.ok) {
        setSaved(r.digits);
        setMessage({ ok: true, text: r.digits ? s.saved : s.numberRemoved });
      } else setMessage({ ok: false, text: r.error });
    });
  }

  return (
    <div className="gm-narrow">
      <h2 className="gm-title kufi">{s.title}</h2>

      {connected && <p className="gm-ok">{s.connected}</p>}
      {connectError && <p className="gm-err">{connectErrors[connectError] ?? s.connectFailed}</p>}

      <LanguageCard />
      {zone && <ZoneCard {...zone} />}

      {team && (
        <>
          <p className="gm-sec">{teamWords(lang).sec}</p>
          <TeamCard initial={team.view} workspaceName={team.workspaceName} />
        </>
      )}

      {chat && (
        <>
          <p className="gm-sec">{t.chat.settings.sec}</p>
          <ChatCard initial={chat} />
        </>
      )}

      {mcp && (
        <>
          <p className="gm-sec">{mcpWords(lang).settings.connectedApps}</p>
          <div className="gm-card" style={{ marginBottom: 12 }}>
            <McpConnect lang={lang} btn="gm-btn quiet small" headingTag="p" />
          </div>
          <McpCard initial={mcp} />
        </>
      )}

      {igProfile && (
        <>
          <p className="gm-sec">{iceWords(lang).sec}</p>
          <IceBreakersCard workspaceId={igProfile.workspaceId} />
        </>
      )}

      {!staff && setupStores.length > 0 && (
        <div className="gm-card gm-stack">
          <b className="kufi">{t.setup.todayTitle}</b>
          <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
            {setupStores.map((st) => (
              <Link key={st.id} href={`/app/setup?store=${st.id}`} className="gm-btn small quiet">
                {setupStores.length > 1 && st.name ? `${st.name}: ` : ""}{t.setup.editCta}
              </Link>
            ))}
          </div>
        </div>
      )}

      {canBill && (
      <div className="gm-card">
        <div className="gm-target">
          <p>
            <Link href={`/app/billing`} className="gm-link">
              {s.billingLink}
            </Link>
          </p>
        </div>
      </div>
      )}

      {!staff && (
      <>
      <p className="gm-sec">{s.accountsSec}</p>
      <div className="gm-card">
        <label className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 10 }}>
          <input type="checkbox" checked={ack} onChange={(e) => toggleAck(e.target.checked)} style={{ marginTop: 3 }} />
          <small>{s.authorityAck}</small>
        </label>
        {needAck && !ack && <p className="gm-err" role="alert">{s.authorityNeeded}</p>}
        {connections.map((c) => (
          <Fragment key={c.provider}>
            <div className="gm-target">
              <div>
                <p>
                  {c.label} {c.accounts.length ? <span className="gm-badge">{s.connectedCount(c.accounts.length)}</span> : <span className="gm-badge ghost">{s.notConnectedBadge}</span>}
                </p>
                {!c.accounts.length && <small>{c.note}</small>}
              </div>
              {/* One TikTok advertiser account per workspace: once it is connected, only Reconnect and Disconnect below. */}
              {c.soon ? (
                <TikTokSoonChip />
              ) : !(c.provider === "TIKTOK_ADS" && c.accounts.length) && (
                <a
                  href={connectHref(c.provider)}
                  className={`gm-btn small ${c.accounts.length ? "quiet" : ""}`}
                  onClick={(e) => {
                    if (!ack) {
                      e.preventDefault();
                      setNeedAck(true);
                    }
                  }}
                >
                  {c.accounts.length ? s.addAnother : s.connect}
                </a>
              )}
            </div>
            {c.accounts.map((a) => (
              <div key={a.id} className="gm-target" style={{ paddingInlineStart: 18 }}>
                <div className="gm-row" style={{ gap: 8 }}>
                  <AccountFace name={a.name} url={a.avatarUrl} />
                  <small dir="auto">{a.name}</small>
                </div>
                <div className="gm-row" style={{ gap: 6 }}>
                  {!c.soon && (
                    <a href={connectHref(c.provider)} className="gm-btn small quiet">
                      {s.reconnect}
                    </a>
                  )}
                  <button
                    type="button"
                    className="gm-btn small quiet"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(s.disconnectConfirm(a.name))) start(async () => void (await disconnectAccountAction(c.provider, a.id)));
                    }}
                  >
                    {s.disconnect}
                  </button>
                </div>
              </div>
            ))}
          </Fragment>
        ))}
        {waNumber !== undefined && (
          <>
            <div className="gm-target">
              <p>
                {t.wa.nav} {waNumber ? <span className="gm-badge">{t.wa.connected}</span> : <span className="gm-badge ghost">{s.notConnectedBadge}</span>}
              </p>
              <Link href="/app/whatsapp" className={`gm-btn small ${waNumber ? "quiet" : ""}`}>
                {waNumber ? t.chat.accounts.whatsappOpen : s.connect}
              </Link>
            </div>
            {waNumber && (
              <div className="gm-target" style={{ paddingInlineStart: 18 }}>
                <small><bdi dir="ltr">{waNumber.phone}</bdi></small>
                <button
                  type="button"
                  className="gm-btn small quiet"
                  disabled={pending}
                  onClick={() => {
                    if (!window.confirm(t.chat.accounts.waConfirm)) return;
                    start(async () => {
                      const r = await disconnectWhatsAppAction().catch(() => null);
                      if (r?.ok) router.refresh();
                      else window.alert(t.chat.accounts.waFailed);
                    });
                  }}
                >
                  {t.wa.disconnect}
                </button>
              </div>
            )}
          </>
        )}
        {telegram ? <TelegramSettingsRow {...telegram} /> : null}
      </div>
      <p className="gm-hint">{s.igHint}</p>

      <>
    <p className="gm-sec">{s.whatsappSec}</p>
    <div className="gm-card">
      <div className="gm-field">
        <label htmlFor="wa-number">{s.whatsappNumber}</label>
        <input
          id="wa-number"
          className="gm-input gm-ltr"
          inputMode="tel"
          dir="ltr"
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setMessage(null);
          }}
          placeholder={outside ? "+1 555 010 0199" : "0750 123 4567"}
        />
        {preview && (
          <p className={`gm-hint gm-ltr ${preview.ok ? "" : "gm-err"}`}>
            {preview.ok ? `wa.me/${preview.digits}` : outside ? t.actions.settings.badWhatsappOutside : s.numberInvalid}
          </p>
        )}
      </div>
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="gm-btn" onClick={save} disabled={pending || (!!preview && !preview.ok)}>
          {pending ? s.saving : s.save}
        </button>
        {saved && (
          <a href={`https://wa.me/${saved}?text=${encodeURIComponent(s.testMsgText)}`} target="_blank" rel="noreferrer" className="gm-btn quiet">
            {s.testMsgBtn}
          </a>
        )}
      </div>
      {message && <p className={message.ok ? "gm-ok" : "gm-err"}>{message.text}</p>}
      {saved && (
        <p className="gm-hint">
          {s.handoffHint} <span className="gm-ltr" style={{ display: "inline-block" }}>{handoff}</span>
        </p>
      )}
    </div>
      </>
      </>
      )}

      {account.email && (
        <>
          <p className="gm-sec">{s.passwordSec}</p>
          <PasswordCard email={account.email} hasPassword={account.hasPassword} />
        </>
      )}

      {redeem && (
        <>
          <p className="gm-sec">{s.redeemSec}</p>
          <RedeemCard unlimited={redeem.unlimited} />
        </>
      )}

      {partners && (
        <>
          <p className="gm-sec">{PARTNER_WORDS[lang].owner.settingsSec}</p>
          <Link href="/app/partners" className="gm-btn quiet">{PARTNER_WORDS[lang].owner.open}</Link>
        </>
      )}

      <p className="gm-sec">{s.accountSec}</p>
      {account.email && (
        <p className="gm-hint" style={{ marginTop: 0, marginBottom: 10 }}>
          {s.signedInAs} <bdi className="gm-ltr" dir="ltr">{account.email}</bdi>
        </p>
      )}
      <button type="button" className="gm-btn quiet" onClick={() => signOut({ callbackUrl: `/login?next=/app` })}>
        {s.signOut}
      </button>
    </div>
  );
}
