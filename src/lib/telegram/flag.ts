// Telegram is off unless TELEGRAM_ENABLED=1. Read at call time so tests and Railway env changes apply without reload.
export function telegramEnabled(): boolean {
  return process.env.TELEGRAM_ENABLED === "1";
}

// Optional canary list: TELEGRAM_TENANTS unset or empty means every tenant.
export function telegramEnabledFor(tenantId: string): boolean {
  if (!telegramEnabled()) return false;
  const list = (process.env.TELEGRAM_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.length === 0 || list.includes(tenantId);
}
