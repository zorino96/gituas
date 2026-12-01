// The ?error= code an OAuth callback sends back to the chat, as a safe sentence. Only known codes get their own words;
// anything else (a made-up code, markup) gets the generic text, so nothing from the address is ever shown.

import type { Dict } from "@/lib/i18n";

export interface ConnectNotice {
  text: string;
  /** The plan is full: the notice carries the Upgrade link. */
  upgrade: boolean;
}

export function connectErrorNotice(code: string | undefined, d: Pick<Dict, "settings" | "nr">): ConnectNotice | null {
  if (!code) return null;
  const known: Record<string, string> = { ...d.settings.connectErrors, not_allowed: d.nr.team.roles.notAllowed };
  const text = Object.prototype.hasOwnProperty.call(known, code) ? known[code] : d.settings.connectFailed;
  return { text, upgrade: code === "account_limit" };
}
