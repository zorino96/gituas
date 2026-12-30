"use client";

// The accounts of a workspace: the ownership box, Connect, Reconnect and Disconnect, the WhatsApp number and the Telegram bot.
// One block, shown in Settings and as the first step of "Your AI app" (/app/mcp).

import { Fragment, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { TikTokSoonChip } from "@/components/soon-chip";
import { useLang, useT } from "@/lib/i18n/client";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import { disconnectAccountAction } from "../actions";
import { disconnectWhatsAppAction } from "../whatsapp/actions";
import { TelegramSettingsRow, type TelegramSettings } from "../telegram/settings-row";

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

export interface Conn {
  provider: "META_FACEBOOK" | "META_INSTAGRAM" | "TIKTOK" | "YOUTUBE" | "TIKTOK_ADS";
  label: string;
  note: string;
  connected: boolean;
  name?: string;
  /** Every account connected for this platform (a workspace may have several). */
  accounts: { id: string; name: string; avatarUrl: string | null }[];
  /** Connected once, permission run out: not usable, but still counted by the plan until it is connected again or removed. */
  expired?: { id: string; name: string; avatarUrl: string | null }[];
  /** TikTok only: connecting is still coming soon for this workspace, so the connect and reconnect buttons are replaced by a note. */
  soon?: boolean;
}

export interface AccountsBlock {
  connections: Conn[];
  /** The connected WhatsApp Business number (null: none; undefined: the row is not shown). */
  waNumber?: { phone: string } | null;
  /** The Telegram row (null = not shown: the Telegram flag is off for this workspace, or a role that may not configure). */
  telegram?: TelegramSettings | null;
}

export function AccountsCard({
  connections,
  waNumber,
  telegram = null,
  next,
  setupPending = false,
  more,
}: AccountsBlock & {
  /** Where a finished connect returns. */
  next: string;
  /** The setup interview is on and not finished: a new Facebook or Instagram connection goes on to it. */
  setupPending?: boolean;
  /** A short list ("Your AI app"): Facebook, Instagram and WhatsApp first, the rest behind this label while none of them is connected. */
  more?: string;
}) {
  const t = useT();
  const s = t.settings;
  const words = ENTRY_WORDS[useLang()];
  const router = useRouter();
  const [pending, start] = useTransition();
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
  const connectHref = (provider: string) => `/api/oauth/${provider.toLowerCase()}/start?next=${setupPending && (provider === "META_FACEBOOK" || provider === "META_INSTAGRAM") ? "/app/setup" : next}${ack ? "&ack=1" : ""}`;
  const row = (c: Conn) => (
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
      {[...c.accounts, ...(c.expired ?? []).map((a) => ({ ...a, expired: true }))].map((a) => (
        // On a phone the name and the two buttons do not fit one line: the buttons go under the name.
        <div key={a.id} className="gm-target" style={{ paddingInlineStart: 18, flexWrap: "wrap" }}>
          <div className="gm-row" style={{ gap: 8, minWidth: 0, overflowWrap: "anywhere" }}>
            <AccountFace name={a.name} url={a.avatarUrl} />
            <small dir="auto">{a.name}</small>
            {"expired" in a && <span className="gm-badge ghost">{words.expired}</span>}
          </div>
          <div className="gm-row" style={{ gap: 6, marginInlineStart: "auto" }}>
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
  );
  const late = (c: Conn) => c.provider !== "META_FACEBOOK" && c.provider !== "META_INSTAGRAM";
  const first = more === undefined ? connections : connections.filter((c) => !late(c));
  const rest = more === undefined ? [] : connections.filter(late);
  const fold = more !== undefined && !telegram?.connected && !rest.some((c) => c.connected || c.accounts.length) && (rest.length > 0 || !!telegram);
  const others = (
    <>
      {rest.map(row)}
      {telegram ? <TelegramSettingsRow {...telegram} /> : null}
    </>
  );
  return (
    <div className="gm-card gm-accounts">
      <label className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 10 }}>
        <input type="checkbox" checked={ack} onChange={(e) => toggleAck(e.target.checked)} style={{ marginTop: 3 }} />
        <small>{s.authorityAck}</small>
      </label>
      {needAck && !ack && <p className="gm-err" role="alert">{s.authorityNeeded}</p>}
      {first.map(row)}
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
      {fold ? (
        <details className="gm-more">
          <summary>
            {more} <small>{[...rest.map((c) => c.label), ...(telegram ? [t.platform.TG] : [])].join(t.fmt.listSep)}</small>
          </summary>
          {others}
        </details>
      ) : (
        others
      )}
    </div>
  );
}
