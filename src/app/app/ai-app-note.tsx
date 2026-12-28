"use client";

// The one quiet card about AI apps, for a workspace that keeps its own first screen and has none connected. "Not now" closes it
// for a year (the same dismiss cookie as the billing notes).

import Link from "next/link";
import { useState } from "react";

import { addDismissed, aiAppNoteKey, dismissMaxAge, RENEW_DISMISS_COOKIE } from "@/lib/billing/renew-dismiss";
import { aiAppWords } from "@/lib/i18n/ai-app-words";
import { useLang } from "@/lib/i18n/client";

export function AiAppNote({ tenantId, dismissed }: { tenantId: string; /** The cookie's current value, so one dismissal adds to the others. */ dismissed: string }) {
  const w = aiAppWords(useLang());
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  function hide() {
    const now = document.cookie.split("; ").find((c) => c.startsWith(`${RENEW_DISMISS_COOKIE}=`));
    const next = addDismissed(now ? decodeURIComponent(now.slice(RENEW_DISMISS_COOKIE.length + 1)) : dismissed, aiAppNoteKey(tenantId));
    document.cookie = `${RENEW_DISMISS_COOKIE}=${encodeURIComponent(next)}; path=/app; max-age=${dismissMaxAge(next)}; samesite=lax`;
    setHidden(true);
  }
  return (
    <div className="gm-note gm-ainote">
      <b className="kufi">{w.cardTitle}</b>
      <p style={{ margin: "4px 0 10px" }}>{w.cardBody}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href="/app/mcp" className="gm-btn small">{w.cardCta}</Link>
        <button type="button" className="gm-btn small quiet" onClick={hide}>{w.cardLater}</button>
      </div>
    </div>
  );
}
