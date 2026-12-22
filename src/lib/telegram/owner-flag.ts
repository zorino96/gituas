import { telegramEnabled, telegramEnabledFor } from "@/lib/telegram/flag";

// Owner alerts on Telegram are off unless TELEGRAM_OWNER_ALERTS=1 (and Telegram itself is on).
// Read at call time, so with the flag unset nothing here touches a database or the network.
export function ownerAlertsEnabled(): boolean {
  return telegramEnabled() && process.env.TELEGRAM_OWNER_ALERTS === "1";
}

// Order buttons on the new-order alert: off unless TELEGRAM_ORDER_BUTTONS=1 as well.
export function orderButtonsEnabled(): boolean {
  return ownerAlertsEnabled() && process.env.TELEGRAM_ORDER_BUTTONS === "1";
}

export function ownerAlertsEnabledFor(tenantId: string): boolean {
  return telegramEnabledFor(tenantId) && process.env.TELEGRAM_OWNER_ALERTS === "1";
}

export const OWNER_ALERT_KINDS = ["needs_you", "order", "fault", "plan"] as const;
export type OwnerAlertKind = (typeof OWNER_ALERT_KINDS)[number];

// tgOwnerAlerts is null or a partial object: a missing key means on.
export function kindsOf(raw: unknown): Record<OwnerAlertKind, boolean> {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = {} as Record<OwnerAlertKind, boolean>;
  for (const k of OWNER_ALERT_KINDS) out[k] = o[k] !== false;
  return out;
}
