/**
 * How long a Wayl payment link lives, in days. Wayl's `linkExpiresIn` (POST /api/v1/links) is number + unit (m, h or d), from 1m to
 * 30d, and 1h when it is not sent: an unpaid invoice's link was handed out again after it had died ("Broken Link", 2026-12-26).
 * The pending invoice is kept exactly as long (invoices.ts INVOICE_TTL_MS). A module of its own, so tests that mock ./wayl keep it.
 */
export const LINK_LIFE_DAYS = 3;
