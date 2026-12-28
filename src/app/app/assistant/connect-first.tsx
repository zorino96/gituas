"use client";

// The first step of a new owner's first screen while nothing is connected: "Connect your page first". One short sentence on why, then big
// buttons that start the existing connect flows (Facebook, Instagram, TikTok through /api/oauth/…/start; WhatsApp through the WhatsApp page,
// which has its own sign-up). It is drawn in the chat (a new chat, and a slim bar above any stored chat) and on the Today page, and
// it is not drawn at all once a Facebook Page, an Instagram account or a WhatsApp number is connected (see connectFirstMode).
// Outside Iraq (connections.outside) the step is numbered, says what each platform asks for and offers e-mail help before anything fails.

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { TikTokSoonChip } from "@/components/soon-chip";
import { connectFirstButtons, connectFirstMode, type FirstButton, type FirstScreenConnections } from "@/lib/chat/connect-first";
import { useLang, useT } from "@/lib/i18n/client";
import { telegramConnectWords } from "@/lib/i18n/telegram-connect";
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP_DISPLAY, supportWhatsAppUrl } from "@/lib/support";
import { connectHref } from "./chat-accounts";
import { forgetStarted, rememberStarted, unfinishedIn, type StartedPlatform } from "./connect-resume";
import type { DeviceLink } from "./device-link-action";

const ACK_KEY = "gm_authority_ack";

/** The start link of one platform: back to `next`, and a Facebook or Instagram link goes on to the setup interview for a shop with no store yet. */
export function connectFirstHref(platform: Exclude<FirstButton, "WA" | "TG">, c: FirstScreenConnections, next = "/app/assistant"): string {
  const base = connectHref(platform, "shop", true);
  const to = c.setupFirst && (platform === "FB" || platform === "IG") ? "/app/setup" : next;
  return base.replace("=/app/assistant", `=${to}`);
}

export function ConnectFirst({ connections, compact = false, next = "/app/assistant" }: { connections: FirstScreenConnections; /** A slim bar (above a chat that has messages) instead of the whole step. */ compact?: boolean; next?: string }) {
  const all = useT();
  const lang = useLang();
  const t = all.assistant.connectFirst;
  const [ack, setAck] = useState(false);
  const [needAck, setNeedAck] = useState(false);
  // Safari does not share the Facebook app's sign-in, so an iPhone owner is asked for a password they did not expect. Known only in the browser.
  const [iphone, setIphone] = useState(false);
  // A connect started in this browser that did not come back connected.
  const [stopped, setStopped] = useState<StartedPlatform | null>(null);
  const keyOf = `${connections.facebook}${connections.instagram}${connections.tiktok}${connections.youtube}`;
  useEffect(() => {
    const look = () => {
      try {
        setStopped(unfinishedIn(window.localStorage, connections, Date.now()));
      } catch {
        /* no storage: nothing is known */
      }
    };
    look();
    // The browser's Back shows the page as it was left, without starting it again.
    window.addEventListener("pageshow", look);
    return () => window.removeEventListener("pageshow", look);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyOf stands for the connections that matter here
  }, [keyOf]);
  useEffect(() => {
    setIphone(/iPhone|iPad|iPod/.test(window.navigator.userAgent));
    try {
      setAck(window.localStorage.getItem(ACK_KEY) === "1");
    } catch {
      /* the box starts empty */
    }
  }, []);

  const mode = connectFirstMode(connections);
  if (!mode) return null;
  const { main, more } = connectFirstButtons(mode, connections);
  // The slim bar above a chat stays as small as it was; only the whole step is numbered.
  const steps = connections.outside && !compact ? t.outside : null;
  const label: Record<FirstButton, string> = { FB: t.facebook, IG: t.instagram, TT: t.tiktok, WA: t.whatsapp, YT: t.youtube, TG: telegramConnectWords(lang).connectFirst };

  /** Not before the person said they own the account (or may manage it); then this browser remembers what was started. */
  const guard = (p: StartedPlatform) => (e: { preventDefault(): void }) => {
    if (!ack) {
      e.preventDefault();
      setNeedAck(true);
      return;
    }
    try {
      rememberStarted(window.localStorage, p, Date.now());
    } catch {
      /* not remembered */
    }
  };
  const otherInstagram = (
    <a key="ig-other" className="gm-btn small quiet" href={`${connectFirstHref("IG", connections, next)}&switch=1`} onClick={guard("IG")}>
      {t.instagramOther}
    </a>
  );

  const button = (p: FirstButton, big: boolean) => {
    const cls = `gm-btn${big ? " cf-big" : " small quiet"}`;
    if (p === "WA") {
      // The WhatsApp page has its own sign-up and its own confirmations.
      return (
        <a key={p} className={cls} href="/app/whatsapp">
          {label[p]}
        </a>
      );
    }
    if (p === "TG") {
      // The Telegram page has its own token box and guide; nothing is started from here.
      return (
        <a key={p} className={cls} href="/app/telegram">
          {label[p]}
        </a>
      );
    }
    if (p === "TT" && connections.tiktokSoon) return <TikTokSoonChip key={p} />;
    return (
      <a
        key={p}
        className={cls}
        href={connectFirstHref(p, connections, next)}
        onClick={guard(p)}
      >
        {label[p]}
      </a>
    );
  };

  return (
    <section className={`cf${compact ? " compact" : ""}`} aria-label={t.title} data-mode={mode}>
      <b className="cf-title kufi">{t.title}</b>
      {steps ? (
        <>
          {mode === "meta" && <p className="cf-why">{t.barMeta}</p>}
          <p className="cf-how">{steps.how}</p>
          <p className="cf-nopage">{steps.needs}</p>
        </>
      ) : (
        <p className="cf-why">{compact ? (mode === "none" ? t.bar : t.barMeta) : mode === "none" ? t.why : t.whyMeta}</p>
      )}
      <label className={`ch-ack cf-ack${steps ? " cf-step" : ""}`}>
        <input
          type="checkbox"
          checked={ack}
          onChange={(e) => {
            setAck(e.target.checked);
            if (e.target.checked) setNeedAck(false);
            try {
              window.localStorage.setItem(ACK_KEY, e.target.checked ? "1" : "0");
            } catch {
              /* not remembered */
            }
          }}
        />
        {steps && <span className="cf-num" aria-hidden="true">1</span>}
        <small>{all.settings.authorityAck}</small>
      </label>
      {needAck && !ack && (
        <p className="ch-err cf-err" role="alert">
          {all.settings.authorityNeeded}
        </p>
      )}
      {stopped && (
        <div className="cf-stopped" role="status">
          <b>{t.stopped.title(all.chat.accounts.kind[stopped])}</b>
          <p>{t.stopped.hint[stopped]}</p>
          <div className="cf-more">
            <a className="gm-btn small" href={connectFirstHref(stopped, connections, next)} onClick={guard(stopped)}>
              {t.stopped.again}
            </a>
            {stopped === "IG" && otherInstagram}
            <a className="gm-btn small quiet" href={supportWhatsAppUrl(t.stopped.helpText(all.chat.accounts.kind[stopped]))} target="_blank" rel="noopener noreferrer">
              {t.stopped.help}
            </a>
            {connections.outside && (
              <a className="gm-btn small quiet" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(t.stopped.helpText(all.chat.accounts.kind[stopped]))}`}>
                {SUPPORT_EMAIL}
              </a>
            )}
            <button
              type="button"
              className="gm-btn small quiet"
              onClick={() => {
                try {
                  forgetStarted(window.localStorage);
                } catch {
                  /* nothing to forget */
                }
                setStopped(null);
              }}
            >
              {all.assistant.connect.dismiss}
            </button>
          </div>
        </div>
      )}
      {steps && (
        <p className="cf-press">
          <span className="cf-num" aria-hidden="true">2</span>
          {steps.press}
        </p>
      )}
      <div className="cf-buttons">{main.map((p) => button(p, true))}</div>
      {more.length > 0 && <div className="cf-more">{more.map((p) => button(p, false))}</div>}
      {steps && (
        <p className="cf-nopage cf-help">
          {steps.help} <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          {" · "}
          <a href={supportWhatsAppUrl()} target="_blank" rel="noopener noreferrer">
            WhatsApp <bdi dir="ltr">{SUPPORT_WHATSAPP_DISPLAY}</bdi>
          </a>
        </p>
      )}
      {(!compact || stopped) && <OtherDevice />}
      {iphone && main.includes("FB") && <p className="cf-nopage">{t.iphone}</p>}
      {!compact && mode === "none" && <p className="cf-nopage">{t.noPage}</p>}
    </section>
  );
}

/** "Finish on another device": the QR picture and the link of the page with every connect button, for a device that is already signed in. */
function OtherDevice() {
  const t = useT().assistant.connectFirst.device;
  const router = useRouter();
  const [link, setLink] = useState<DeviceLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  if (!link?.ok) {
    return (
      <div className="cf-more">
        <button
          type="button"
          className="gm-btn small quiet"
          disabled={pending}
          onClick={() =>
            start(async () => {
              // Loaded on the tap: a screen that is only drawn never pulls the server in.
              const r = await import("./device-link-action").then((m) => m.deviceLinkAction()).catch((): DeviceLink => ({ ok: false, code: "failed" }));
              setLink(r);
            })
          }
        >
          {t.open}
        </button>
        {link && !link.ok && (
          <p className="ch-err cf-err" role="alert">
            {link.code === "busy" ? t.busy : t.failed}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="cf-device">
      <svg viewBox={`0 0 ${link.qr.size} ${link.qr.size}`} width={176} height={176} role="img" aria-label="QR" shapeRendering="crispEdges">
        <rect width="100%" height="100%" fill="#fff" />
        <path d={link.qr.path} fill="#000" />
      </svg>
      <div className="cf-device-text">
        <p>{t.how}</p>
        <div className="cf-more">
          <button
            type="button"
            className="gm-btn small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link.url);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? t.copied : t.copy}
          </button>
          <button type="button" className="gm-btn small quiet" onClick={() => router.refresh()}>
            {t.done}
          </button>
        </div>
        <small>{t.valid}</small>
      </div>
    </div>
  );
}
