"use client";

// A new chat in a shop with no Facebook Page or Instagram account connected: the two buttons to connect them (after the
// person says they own those accounts), and the "connected" note when they come back from the platform. Connecting is also
// in Settings; this is the shortcut the older assistant screen had.

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { connectNotice } from "@/lib/oauth/notice";
import { connectHref } from "./chat-accounts";
import { TikTokSoonChip } from "@/components/soon-chip";

/**
 * `setupFirst`: the shop has no store yet and the setup interview is on, so the FIRST Facebook or Instagram connection goes on to the
 * interview (/app/setup), like the Connect buttons in Settings do. Without it the person lands back in the chat.
 */
export function ConnectCard({ connections, justConnected }: { connections: { facebook: boolean; instagram: boolean; tiktok?: boolean; youtube?: boolean; setupFirst?: boolean; tiktokSoon?: boolean }; justConnected: boolean }) {
  const all = useT();
  const t = all.assistant.connect;
  const [ack, setAck] = useState(false);
  const [needAck, setNeedAck] = useState(false);
  useEffect(() => {
    try {
      setAck(window.localStorage.getItem("gm_authority_ack") === "1");
    } catch {
      /* the box starts empty */
    }
  }, []);

  const missing = [
    ...(connections.facebook ? [] : [{ provider: "FB" as const, label: t.facebook }]),
    ...(connections.instagram ? [] : [{ provider: "IG" as const, label: t.instagram }]),
    ...(connections.tiktok ? [] : [{ provider: "TT" as const, label: t.tiktok }]),
    ...(connections.youtube ? [] : [{ provider: "YT" as const, label: t.youtube }]),
  ];

  return (
    <>
      {justConnected && (
        <p className="ch-ok" role="status">
          {t.connected}
        </p>
      )}
      {missing.length > 0 && (
        <div className="ch-connect">
          <b>{t.title}</b>
          <p>{t.help}</p>
          <label className="ch-ack">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => {
                setAck(e.target.checked);
                if (e.target.checked) setNeedAck(false);
                try {
                  window.localStorage.setItem("gm_authority_ack", e.target.checked ? "1" : "0");
                } catch {
                  /* not remembered */
                }
              }}
            />
            <small>{all.settings.authorityAck}</small>
          </label>
          {needAck && !ack && (
            <p className="ch-err" role="alert">
              {all.settings.authorityNeeded}
            </p>
          )}
          <div className="ch-connect-buttons">
            {missing.map((m) => m.provider === "TT" && connections.tiktokSoon ? (
              <TikTokSoonChip key={m.provider} />
            ) : (
              <a
                key={m.provider}
                className="gm-btn small"
                href={connections.setupFirst && (m.provider === "FB" || m.provider === "IG") ? connectHref(m.provider, "shop", true).replace("=/app/assistant", "=/app/setup") : connectHref(m.provider, "shop", true)}
                onClick={(e) => {
                  if (!ack) {
                    e.preventDefault();
                    setNeedAck(true);
                  }
                }}
              >
                {m.label}
              </a>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** The ?error= code the platform sent the person back with: one safe sentence, dismissible; the code is dropped from the address. */
export function ConnectErrorNotice({ code }: { code?: string }) {
  const all = useT();
  const lang = useLang();
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const notice = open ? connectNotice(code, lang, all) : null;
  if (!notice) return null;
  return (
    <div className="ch-error" role="alert">
      <p>{notice.text}</p>
      <div className="ch-connect-buttons">
        {notice.upgrade && (
          <a className="gm-btn small" href="/app/billing">
            {all.settings.billingLink}
          </a>
        )}
        <button
          type="button"
          className="gm-btn small ghost"
          onClick={() => {
            setOpen(false);
            router.replace("/app/assistant");
          }}
        >
          {all.assistant.connect.dismiss}
        </button>
      </div>
    </div>
  );
}
