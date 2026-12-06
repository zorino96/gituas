// The banner's dismiss cookie (ML-5). Kept apart from ./reminders.ts, which reads the dictionaries (server only), so the client banner can import it.

/** The dismiss cookie: a short list of keys, written by the banner. */
export const RENEW_DISMISS_COOKIE = "gm_renew_x";
const MAX_DISMISSED = 8;

export function parseDismissed(raw: string | undefined | null): Set<string> {
  if (!raw) return new Set();
  return new Set(raw.split(",").map((s) => s.trim()).filter((s) => /^(AI|SHOP|MCP)\.[A-Za-z0-9_-]*\.\d{4}-\d{2}-\d{2}$/.test(s)).slice(-MAX_DISMISSED));
}

export function addDismissed(raw: string | undefined | null, key: string): string {
  const list = [...parseDismissed(raw)].filter((k) => k !== key);
  list.push(key);
  return list.slice(-MAX_DISMISSED).join(",");
}
