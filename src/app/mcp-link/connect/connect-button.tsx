"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { TikTokSoonChip } from "@/components/soon-chip";
import { continueConnectAction } from "./actions";

export function ConnectButton({ token, platform, label, soon = false }: { token: string; platform?: string; label?: string; soon?: boolean }) {
  const words = mcpWords(useLang());
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  if (soon) return <TikTokSoonChip block />;
  return (
    <>
      <button
        type="button"
        className="gm-btn block"
        disabled={pending}
        onClick={() => {
          setFailed(false);
          start(async () => {
            // The link is used up here, so its token leaves the address bar before the platform page opens.
            // (A hub link keeps its token: it is looked at, not used up, so several platforms can be added from it.)
            if (platform === undefined) window.history.replaceState(null, "", window.location.pathname);
            const r = await continueConnectAction(token, platform);
            if (!r.ok) setFailed(true);
          });
        }}
      >
        {label ?? words.link.continue}
      </button>
      {failed ? <p className="gm-err">{words.back.invalid}</p> : null}
    </>
  );
}
