import { db } from "@/lib/db";
import { vaultDecrypt, vaultEncrypt } from "@/lib/vault";
import { tiktokAppKeys, tiktokAppOf, withTikTokAppMarker, type TikTokApp } from "@/lib/oauth/tiktok-app";

const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";

type TokenReply = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

/** Errors that mean "this key did not issue this refresh token", the only case
 *  where trying the other app's key can help. A network failure or a 5xx is not. */
function wrongKey(j: TokenReply | null): boolean {
  const e = j?.error ?? "";
  if (e === "invalid_client" || e === "invalid_grant") return true;
  return /refresh[ _]?token/i.test(j?.error_description ?? "");
}

type Attempt = { ok: true; j: TokenReply & { access_token: string } } | { ok: false; wrongKey: boolean };

async function attempt(app: TikTokApp, credId: string, refreshToken: string): Promise<Attempt> {
  const keys = tiktokAppKeys(app);
  if (!keys) return { ok: false, wrongKey: false };
  try {
    const r = await fetch(TOKEN_URL, {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: keys.clientKey,
        client_secret: keys.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }).toString(),
    });
    const j: TokenReply | null = await r.json().catch(() => null);
    if (!r.ok || !j?.access_token) {
      console.error(
        `[tiktok] refresh failed (${app} app) for credential ${credId}: ` +
          `${j?.error ?? r.status} ${j?.error_description ?? ""}`.trim(),
      );
      return { ok: false, wrongKey: wrongKey(j) };
    }
    return { ok: true, j: { ...j, access_token: j.access_token } };
  } catch (err) {
    console.error(`[tiktok] refresh threw (${app} app) for credential ${credId}:`, err);
    return { ok: false, wrongKey: false };
  }
}

/** Trade the stored refresh_token for a fresh access token, and persist both.
 *
 *  TikTok access tokens live 24 hours. Without this, a creator who connected
 *  yesterday opens the Post to TikTok screen today and is told to reconnect --
 *  every day, forever. That is fine for a demo account and unusable for a
 *  customer.
 *
 *  Two details the docs are quiet about and that make this easy to get wrong:
 *  TikTok ROTATES the refresh token on every call, so the response's
 *  refresh_token must be written back or the next refresh fails; and a failure
 *  here must NOT delete the credential -- a network blip would log the creator
 *  out of an account they never disconnected. On failure we leave the row alone
 *  and return null, which surfaces as "reconnect on Integrations".
 *
 *  A refresh token only works with the key of the app that issued it. The app
 *  is recorded in the credential's scopes at connect time; that app's key is
 *  used. A credential saved before the marker existed is tried with the
 *  production key first, then once with the sandbox key if the production key
 *  was refused as the wrong one. Whichever works is recorded for next time. */
export async function refreshTikTokToken(cred: {
  id: string;
  refreshTokenEncrypted: string | null;
  scopes?: string[] | null;
}): Promise<string | null> {
  if (!cred.refreshTokenEncrypted) return null;

  let refreshToken: string;
  try {
    refreshToken = vaultDecrypt(cred.refreshTokenEncrypted);
  } catch {
    return null;
  }

  const marked = tiktokAppOf(cred.scopes);
  const order: TikTokApp[] = marked ? [marked] : ["production", "sandbox"];

  let used: TikTokApp | null = null;
  let j: (TokenReply & { access_token: string }) | null = null;
  for (const app of order) {
    const res = await attempt(app, cred.id, refreshToken);
    if (res.ok) {
      used = app;
      j = res.j;
      break;
    }
    // Only a "wrong key" answer from an unmarked credential is worth another try.
    if (marked || !res.wrongKey) return null;
  }
  if (!used || !j) return null;

  const accessToken = j.access_token;
  await db.oAuthCredential.update({
    where: { id: cred.id },
    data: {
      tokenEncrypted: vaultEncrypt(accessToken),
      // Rotated on every refresh — keep the old one only if TikTok omitted it.
      ...(j.refresh_token ? { refreshTokenEncrypted: vaultEncrypt(j.refresh_token) } : {}),
      expiresAt: j.expires_in ? new Date(Date.now() + j.expires_in * 1000) : null,
      // Remember which app answered, so the next refresh goes straight to it.
      ...(!marked && cred.scopes ? { scopes: withTikTokAppMarker(cred.scopes, used) } : {}),
    },
  });
  return accessToken;
}
