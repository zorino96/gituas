"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { continueConnectAction } from "./actions";

export function ConnectButton({ token }: { token: string }) {
  const words = mcpWords(useLang());
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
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
            window.history.replaceState(null, "", window.location.pathname);
            const r = await continueConnectAction(token);
            if (!r.ok) setFailed(true);
          });
        }}
      >
        {words.link.continue}
      </button>
      {failed ? <p className="gm-err">{words.back.invalid}</p> : null}
    </>
  );
}
