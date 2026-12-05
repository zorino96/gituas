// Which TikTok app (sandbox or production) issued a stored credential.
//
// A refresh token only works with the client key of the app that issued it.
// While TIKTOK_SANDBOX=1 new connections go through the sandbox app, so a
// token saved then must be refreshed with the sandbox key even after the
// switch is turned off (and the other way round). The marker lives in the
// credential's existing `scopes` list, so no schema change is needed.

export type TikTokApp = "sandbox" | "production";

const MARKER: Record<TikTokApp, string> = {
  sandbox: "gituas:app=sandbox",
  production: "gituas:app=production",
};

type Env = Record<string, string | undefined>;

/** The app that new connections use right now. */
export function activeTikTokApp(env: Env = process.env): TikTokApp {
  return env.TIKTOK_SANDBOX === "1" ? "sandbox" : "production";
}

/** Client key and secret of one app, or null when either is not set. */
export function tiktokAppKeys(app: TikTokApp, env: Env = process.env): { clientKey: string; clientSecret: string } | null {
  const clientKey = app === "sandbox" ? env.TIKTOK_SANDBOX_CLIENT_KEY : env.TIKTOK_CLIENT_KEY;
  const clientSecret = app === "sandbox" ? env.TIKTOK_SANDBOX_CLIENT_SECRET : env.TIKTOK_CLIENT_SECRET;
  return clientKey && clientSecret ? { clientKey, clientSecret } : null;
}

/** The app recorded on a credential, or null for one saved before the marker existed. */
export function tiktokAppOf(scopes: readonly string[] | null | undefined): TikTokApp | null {
  const list = scopes ?? [];
  if (list.includes(MARKER.sandbox)) return "sandbox";
  if (list.includes(MARKER.production)) return "production";
  return null;
}

/** The scope list with exactly one app marker on it (an older marker is replaced). */
export function withTikTokAppMarker(scopes: readonly string[] | null | undefined, app: TikTokApp): string[] {
  const markers = new Set<string>(Object.values(MARKER));
  return [...(scopes ?? []).filter((s) => !markers.has(s)), MARKER[app]];
}
