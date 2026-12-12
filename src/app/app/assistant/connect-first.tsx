"use client";

// The first step of a new owner's first screen while nothing is connected: "Connect your page first". One short sentence on why, then big
// buttons that start the existing connect flows (Facebook, Instagram, TikTok through /api/oauth/…/start; WhatsApp through the WhatsApp page,
// which has its own sign-up). It is drawn in the chat (a new chat, and a slim bar above any stored chat) and on the Today page, and
// it is not drawn at all once a Facebook Page, an Instagram account or a WhatsApp number is connected (see connectFirstMode).

import { useEffect, useState } from "react";

import { TikTokSoonChip } from "@/components/soon-chip";
import { connectFirstButtons, connectFirstMode, type FirstButton, type FirstScreenConnections } from "@/lib/chat/connect-first";
import { useT } from "@/lib/i18n/client";
import { connectHref } from "./chat-accounts";

const ACK_KEY = "gm_authority_ack";

/** The start link of one platform: back to `next`, and a Facebook or Instagram link goes on to the setup interview for a shop with no store yet. */
export function connectFirstHref(platform: Exclude<FirstButton, "WA">, c: FirstScreenConnections, next = "/app/assistant"): string {
  const base = connectHref(platform, "shop", true);
  const to = c.setupFirst && (platform === "FB" || platform === "IG") ? "/app/setup" : next;
  return base.replace("=/app/assistant", `=${to}`);
}

export function ConnectFirst({ connections, compact = false, next = "/app/assistant" }: { connections: FirstScreenConnections; /** A slim bar (above a chat that has messages) instead of the whole step. */ compact?: boolean; next?: string }) {
  const all = useT();
  const t = all.assistant.connectFirst;
  const [ack, setAck] = useState(false);
  const [needAck, setNeedAck] = useState(false);
  // Safari does not share the Facebook app's sign-in, so an iPhone owner is asked for a password they did not expect. Known only in the browser.
  const [iphone, setIphone] = useState(false);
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
  const label: Record<FirstButton, string> = { FB: t.facebook, IG: t.instagram, TT: t.tiktok, WA: t.whatsapp, YT: t.youtube };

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
    if (p === "TT" && connections.tiktokSoon) return <TikTokSoonChip key={p} />;
    return (
      <a
        key={p}
        className={cls}
        href={connectFirstHref(p, connections, next)}
        onClick={(e) => {
          // Not before the person said they own the account (or may manage it).
          if (!ack) {
            e.preventDefault();
            setNeedAck(true);
          }
        }}
      >
        {label[p]}
      </a>
    );
  };

  return (
    <section className={`cf${compact ? " compact" : ""}`} aria-label={t.title} data-mode={mode}>
      <b className="cf-title kufi">{t.title}</b>
      <p className="cf-why">{compact ? (mode === "none" ? t.bar : t.barMeta) : mode === "none" ? t.why : t.whyMeta}</p>
      <label className="ch-ack cf-ack">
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
        <small>{all.settings.authorityAck}</small>
      </label>
      {needAck && !ack && (
        <p className="ch-err cf-err" role="alert">
          {all.settings.authorityNeeded}
        </p>
      )}
      <div className="cf-buttons">{main.map((p) => button(p, true))}</div>
      {more.length > 0 && <div className="cf-more">{more.map((p) => button(p, false))}</div>}
      {iphone && main.includes("FB") && <p className="cf-nopage">{t.iphone}</p>}
      {!compact && mode === "none" && <p className="cf-nopage">{t.noPage}</p>}
    </section>
  );
}
