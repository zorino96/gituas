import { callerKey, json, oauthError, preflight, readBody, str } from "@/lib/mcp/http";
import { mcpEnabled } from "@/lib/mcp/flags";
import { OAuthError, exchangeCode, refresh } from "@/lib/mcp/oauth";
import { takeDaily } from "@/lib/ai/slots";
import { sha256hex } from "@/lib/mcp/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

const TOKEN_CALLS_PER_DAY = 2000;

export async function POST(req: Request) {
  if (!mcpEnabled()) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  try {
    // Public clients: client_id in the body; a client_secret, if one is sent, is ignored (none is ever issued).
    const b = await readBody(req);
    const ok = await takeDaily(`mcptok:${sha256hex(callerKey(req)).slice(0, 24)}`, "mcp_token_day", 1, TOKEN_CALLS_PER_DAY);
    if (ok < 1) throw new OAuthError("rate_limited", "Too many requests.", 429);
    const grant = str(b.grant_type);
    if (grant === "authorization_code") {
      return json(await exchangeCode({ clientId: str(b.client_id), code: str(b.code), redirectUri: str(b.redirect_uri), verifier: str(b.code_verifier) }));
    }
    if (grant === "refresh_token") {
      return json(await refresh({ clientId: str(b.client_id), refreshToken: str(b.refresh_token) }));
    }
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (e) {
    return oauthError(e);
  }
}
