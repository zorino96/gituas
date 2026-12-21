"use client";

// A small one-time tip under the Today Telegram tile (PLAN-3): chats are waiting and the owner's own Telegram is not linked for alerts.
// Hidden for good after the owner presses "Hide" (localStorage). Nothing is shown on the server render, so a hidden tip never flashes.
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramAlertsWords } from "@/lib/i18n/telegram-alerts";

export const ALERTS_TIP_KEY = "gt_tg_alert_tip";

const noop = () => () => {};
function notDismissed(): boolean {
  try {
    return window.localStorage.getItem(ALERTS_TIP_KEY) !== "1";
  } catch {
    return true;
  }
}

export function AlertsTip() {
  const w = telegramAlertsWords(useLang()).tip;
  // false on the server and during hydration; the browser then reads the storage once.
  const fresh = useSyncExternalStore(noop, notDismissed, () => false);
  const [hidden, setHidden] = useState(false);

  if (!fresh || hidden) return null;

  function hide() {
    try {
      window.localStorage.setItem(ALERTS_TIP_KEY, "1");
    } catch {
      // no storage: the tip only hides until the next visit
    }
    setHidden(true);
  }

  return (
    <p className="gm-hint" role="note" style={{ marginBottom: 14 }}>
      {w.text}{" "}
      <Link href="/app/telegram#owner-alerts" className="gm-btn quiet small">{w.open}</Link>{" "}
      <button type="button" className="gm-btn quiet small" onClick={hide}>{w.dismiss}</button>
    </p>
  );
}
