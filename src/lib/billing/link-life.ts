/**
 * How long a Wayl payment link lives, in days. Wayl's `linkExpiresIn` (POST /api/v1/links) is number + unit (m, h or d), from 1m to
 * 30d, and 1h when it is not sent: an unpaid invoice's link was handed out again after it had died ("Broken Link", 2026-12-26).
 * The pending invoice is kept exactly as long (invoices.ts INVOICE_TTL_MS). A module of its own, so tests that mock ./wayl keep it.
 */
export const LINK_LIFE_DAYS = 3;

/**
 * Links made before this moment died after one hour: the version that asks Wayl for LINK_LIFE_DAYS was live just before it (the first
 * link seen with a life of three days, 2026-12-26 19:54 Baghdad). Nothing may say that an older link still works.
 */
export const LONG_LINKS_SINCE = new Date("2026-12-26T16:54:00Z");
