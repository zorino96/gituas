"use client";

import Link from "next/link";
import { useState } from "react";

import { addDismissed, dismissMaxAge, RENEW_DISMISS_COOKIE } from "@/lib/billing/renew-dismiss";

/**
 * One billing banner: a renewal (ML-5) or the notice about the AI credit (ai-room-banner.tsx). A plan that is about to end can be
 * dismissed for this paid period (the key goes into a cookie the server reads, so it stays hidden after a reload); a plan that has
 * already ended has no dismiss button and always shows.
 */
export function RenewalNote({
  noteKey,
  title,
  hint,
  href,
  renew,
  second,
  dismiss,
  dismissible,
  dismissed,
}: {
  noteKey: string;
  title: string;
  hint: string;
  href: string;
  renew: string;
  /** A second, quieter button. */
  second?: { href: string; label: string };
  dismiss: string;
  dismissible: boolean;
  /** The cookie's current value, so one dismissal adds to the others. */
  dismissed: string;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  function hide() {
    // Ten days: longer than a reminder window, so a dismissed period never comes back; the cookie keeps only the newest few keys.
    // Read as it is now: a second note dismissed on the same page must not forget the first one.
    const now = document.cookie.split("; ").find((c) => c.startsWith(`${RENEW_DISMISS_COOKIE}=`));
    const kept = now ? decodeURIComponent(now.slice(RENEW_DISMISS_COOKIE.length + 1)) : dismissed;
    const next = addDismissed(kept, noteKey);
    document.cookie = `${RENEW_DISMISS_COOKIE}=${encodeURIComponent(next)}; path=/app; max-age=${dismissMaxAge(next)}; samesite=lax`;
    setHidden(true);
  }
  return (
    <div className="gm-note warn" role="status" style={{ margin: "0 0 14px" }}>
      <b className="kufi">{title}</b>
      <p style={{ margin: "4px 0 10px" }}>{hint}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href={href} className="gm-btn small">
          {renew}
        </Link>
        {second && (
          <Link href={second.href} className="gm-btn small quiet">
            {second.label}
          </Link>
        )}
        {dismissible && (
          <button type="button" className="gm-btn small quiet" onClick={hide}>
            {dismiss}
          </button>
        )}
      </div>
    </div>
  );
}
