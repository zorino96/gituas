// The banner's dismiss cookie (ML-5). Kept apart from ./reminders.ts, which reads the dictionaries (server only), so the client banner can import it.

/** The dismiss cookie: a short list of keys, written by the banner. */
export const RENEW_DISMISS_COOKIE = "gm_renew_x";
const MAX_DISMISSED = 8;

/** The key of the quiet card about AI apps (ai-app-note.tsx): it has no paid period, so the date in it is fixed. */
export const aiAppNoteKey = (tenantId: string) => `MCP.app-${tenantId}.2000-01-01`;

/** How long the cookie is kept: ten days cover any reminder window; a closed card about AI apps stays closed for a year. */
export const dismissMaxAge = (value: string): number => (/(^|,)MCP\.app-/.test(value) ? 365 : 10) * 86_400;

export function parseDismissed(raw: string | undefined | null): Set<string> {
  if (!raw) return new Set();
  return new Set(raw.split(",").map((s) => s.trim()).filter((s) => /^(AI|SHOP|MCP)\.[A-Za-z0-9_-]*\.\d{4}-\d{2}-\d{2}$/.test(s)).slice(-MAX_DISMISSED));
}

export function addDismissed(raw: string | undefined | null, key: string): string {
  const list = [...parseDismissed(raw)].filter((k) => k !== key);
  list.push(key);
  return list.slice(-MAX_DISMISSED).join(",");
}
