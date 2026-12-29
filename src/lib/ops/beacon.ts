// What a crashed page tells the server: which area of the site, and the error's name. No ids, no query, no message.
// Used by the browser (error.tsx, global-error.tsx) and by the route that takes it (/api/fault), so both speak the same small vocabulary.

const TOP = new Set(["app", "login", "signup", "forgot", "connect", "partner", "m", "mcp", "mcp-link", "mcp-oauth", "join", "w", "r", "welcome", "choose-language", "privacy", "terms", "data-deletion", "offline", "site", "other"]);
const APP = new Set(["assistant", "automation", "autopilot", "billing", "boost", "comments", "insights", "mcp", "mcp-done", "messages", "orders", "partners", "products", "publish", "settings", "setup", "studio", "telegram", "video", "whatsapp", "other"]);
const LANGS = new Set(["en", "ku", "ar", "es", "pt"]);
const NAMES = new Set(["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "AggregateError", "ChunkLoadError", "NotFoundError", "SecurityError", "AbortError", "NetworkError", "InvalidStateError", "QuotaExceededError", "NotAllowedError"]);

/** "/app/assistant/abc?x=1" is "/app/assistant"; an address that is not one of ours is "/other". */
export function areaOf(path: string): string {
  const [a, b] = path.split(/[?#]/)[0].split("/").filter(Boolean);
  if (!a) return "/";
  if (LANGS.has(a)) return "/site";
  if (!TOP.has(a)) return "/other";
  if (a !== "app" || !b) return `/${a}`;
  return `/app/${APP.has(b) ? b : "other"}`;
}

export const errorName = (name: unknown): string => (typeof name === "string" && NAMES.has(name) ? name : "Error");

/** Never throws: the page that calls it is already broken. */
export function sendFaultBeacon(error: { name?: string; digest?: string }): void {
  try {
    // A digest means the error came from the server's side of the page.
    const body = JSON.stringify({ where: areaOf(window.location.pathname), name: errorName(error?.name), server: !!error?.digest });
    if (!navigator.sendBeacon?.("/api/fault", body)) void fetch("/api/fault", { method: "POST", body, keepalive: true }).catch(() => undefined);
  } catch {
    // nothing to do
  }
}
