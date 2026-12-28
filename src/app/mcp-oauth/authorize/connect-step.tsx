"use client";

import { lazy, Suspense, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { useLang, useT } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import type { ConnectedKey, ConsentConnections } from "@/lib/mcp/consent-connections";
import { connectErrorNotice } from "@/app/app/assistant/chat-connect-error";
import { TikTokSoonChip } from "@/components/soon-chip";
import { chooseWorkspaceAction, startConnectAction } from "./actions";

// The WhatsApp pop-up (Embedded Signup) is only loaded once the person asks for it.
const WaConnect = lazy(() => import("@/app/app/whatsapp/whatsapp-client").then((m) => ({ default: m.Connect })));

const PLATFORMS: { key: ConnectedKey; label: string }[] = [
  { key: "facebook", label: "Facebook" },
  { key: "instagram", label: "Instagram" },
  { key: "tiktok", label: "TikTok" },
  { key: "youtube", label: "YouTube" },
  { key: "whatsapp", label: "WhatsApp" },
];

/**
 * "Connect your accounts", before Allow: one button per platform, a tick and the account name where one is connected for the
 * chosen workspace. Each platform goes through the normal connect and comes back to this same authorize request (the server
 * rebuilds it from the checked fields). Optional: Allow works with none.
 */
export function ConnectStep({
  fields, appName, tenantId, activeId, connections, telegram, tiktokSoon, wa, failed, errorCode,
}: {
  fields: Record<string, string>;
  /** The AI app, to say why connecting now helps while this workspace has nothing connected. */
  appName?: string;
  tenantId: string;
  /** The workspace the server already treats as the current one (cookie). */
  activeId: string;
  connections: ConsentConnections;
  /** Per workspace id: a Telegram bot is connected there (it has no button here, but the workspace is not empty). */
  telegram?: Record<string, boolean>;
  /** Per workspace id: connecting a new TikTok account is still coming soon there (the button becomes a note). */
  tiktokSoon?: Record<string, boolean>;
  wa: { appId: string; configId: string; version: string } | null;
  failed: boolean;
  /** The code the platform round trip came back with: a known one gets its own sentence. */
  errorCode?: string;
}) {
  const w = mcpWords(useLang()).consent;
  const all = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState(failed);
  const [ack, setAck] = useState(false);
  const [needAck, setNeedAck] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const ackBox = useRef<HTMLInputElement>(null);
  const synced = useRef(activeId);

  useEffect(() => {
    try {
      setAck(window.localStorage.getItem("gm_authority_ack") === "1");
    } catch {
      /* not remembered */
    }
  }, []);

  // The platform pages and the WhatsApp pop-up act on the current workspace: keep it the one picked here.
  useEffect(() => {
    if (!tenantId || tenantId === synced.current) return;
    synced.current = tenantId;
    void chooseWorkspaceAction(tenantId);
  }, [tenantId]);

  const mine = connections[tenantId] ?? {};
  const nothing = Object.keys(mine).length === 0 && !telegram?.[tenantId];
  // Only the error that came back with the page (not a refusal from a button pressed since) has a code.
  const [pressed, setPressed] = useState(false);
  const notice = errorCode ? connectErrorNotice(errorCode, all) : null;
  const failedByCode = !pressed;

  function askForBox() {
    setNeedAck(true);
    ackBox.current?.focus();
  }

  function go(platform: string) {
    if (!ack) return askForBox();
    setErr(false);
    setPressed(true);
    start(async () => {
      // A started connect leaves this page; it only returns here when something was refused.
      await startConnectAction(fields, tenantId, platform, true);
      setErr(true);
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-connect-step>
      <p className="gm-sec" style={{ marginTop: 0 }}>{w.connectTitle}</p>
      <p className="gm-hint" style={{ margin: 0 }}>{appName && nothing ? w.connectWhy(appName) : w.connectHint}</p>

      <label className="gm-row" style={{ gap: 8, alignItems: "flex-start" }}>
        <input
          ref={ackBox}
          type="checkbox"
          checked={ack}
          style={{ marginTop: 4 }}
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
        <small className="gm-hint">{all.settings.authorityAck}</small>
      </label>
      {needAck && !ack && <p className="gm-err" role="alert" style={{ margin: 0 }}>{all.settings.authorityNeeded}</p>}

      {PLATFORMS.map(({ key, label }) => {
        const name = mine[key];
        const done = name !== undefined;
        if (key === "whatsapp") {
          return (
            <div key={key} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                type="button"
                className="gm-btn quiet block"
                aria-expanded={waOpen}
                disabled={!wa}
                onClick={() => (waOpen || ack ? setWaOpen((o) => !o) : askForBox())}
                style={{ justifyContent: "space-between" }}
              >
                <span>{label}</span>
                {done && <Tick text={w.connectedAs(name)} name={name} />}
              </button>
              {waOpen && wa && (
                <div>
                  <p className="gm-hint" style={{ marginTop: 0 }}>{w.connectWhatsapp}</p>
                  <Suspense fallback={null}>
                    <WaConnect sdk={wa} ack={ack} onNeedAck={askForBox} onDone={() => router.refresh()} />
                  </Suspense>
                </div>
              )}
            </div>
          );
        }
        if (key === "tiktok" && tiktokSoon?.[tenantId]) return <TikTokSoonChip key={key} block />;
        return (
          <button
            key={key}
            type="button"
            className="gm-btn quiet block"
            disabled={pending}
            aria-label={done ? `${label}: ${w.connectedAs(name)}. ${w.connectAgain}` : label}
            onClick={() => go(key)}
            style={{ justifyContent: "space-between" }}
          >
            <span>{label}</span>
            {done && <Tick text={w.connectedAs(name)} name={name} />}
          </button>
        );
      })}
      {err && <p className="gm-err" role="alert" style={{ margin: 0 }}>{(failedByCode && notice?.text) || w.connectFailed}</p>}
    </div>
  );
}

/** A tick and the account name (isolated: a name in another script must not reorder the line). */
function Tick({ text, name }: { text: string; name: string }) {
  return (
    <span className="gm-ok" style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0, minWidth: 0 }} title={text} data-tick>
      <Check size={16} aria-hidden="true" />
      <bdi style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "11em" }}>{name}</bdi>
    </span>
  );
}
