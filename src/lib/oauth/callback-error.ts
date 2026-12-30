// The ?error= a platform sends to the OAuth callback, as an opaque Gituas code. Nothing the platform wrote is ever forwarded to the
// address: only whitelisted words map to their own code, everything else becomes oauth_failed (or tiktok_soon while TikTok's
// sandbox app is the one in use, because there the unknown error is TikTok's developer-mode page for a non-tester).

const KNOWN: Record<string, string> = {
  access_denied: "access_denied",
  user_cancelled: "access_denied",
  invalid_scope: "scope_not_authorized",
};

export function providerErrorCode(provider: string, raw: string, env: Record<string, string | undefined> = process.env): string {
  const key = raw.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KNOWN, key)) return KNOWN[key];
  if (provider.toLowerCase() === "tiktok" && env.TIKTOK_SANDBOX === "1") return "tiktok_soon";
  return "oauth_failed";
}

/** The platform let the person in, but what came back cannot work: nothing is saved, and the callback sends the code back. */
export class ConnectRefusedError extends Error {
  constructor(public readonly code: "youtube_no_channel" | "youtube_permission" | "youtube_failed") {
    super(code);
  }
}
