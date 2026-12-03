// Where a platform connect may send the person back to. Only our own surfaces are allowed, so the start route can never become an open redirect.
import { safeNext } from "@/lib/safe-next";

/** The surfaces a connect may return to: the apps, the operator dashboard, the AI-app consent page and the in-chat connect hub (with their own query kept). */
const ALLOWED = /^\/(app|newsroom|dashboard)(\/|\?|$)|^\/(mcp-oauth\/authorize|mcp-link\/connect)(\?|$)/;
/** The ones that belong to the workspace being worked in (the consent page and the hub use the workspace the person picked there). */
const WORKSPACE_BOUND = /^\/(app|newsroom)(\/|$)|^\/(mcp-oauth\/authorize|mcp-link\/connect)(\?|$)/;

/** The normalised return path, or /app/settings when the asked one is not an allowed surface. */
export function oauthReturnTo(next: string | null | undefined): string {
  const cleaned = safeNext(next, "");
  return ALLOWED.test(cleaned) ? cleaned : "/app/settings";
}

export function returnsToWorkspace(returnTo: string): boolean {
  return WORKSPACE_BOUND.test(returnTo);
}

/** True for a same-site path (query optional) that a connect may return to; used again where a stored return address is reused. */
export function isOwnReturnPath(path: string): boolean {
  return ALLOWED.test(path);
}
