"use server";

import { auth } from "@/auth";
import { parseAuthorize, returnUrl } from "@/lib/mcp/consent";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { issueCode, OAuthError } from "@/lib/mcp/oauth";

/** Allow or Deny. Everything is checked again from the posted fields; the result is the address to send the person to. */
export async function decideAction(
  fields: Record<string, string>,
  tenantId: string,
  allow: boolean,
): Promise<{ ok: true; url: string } | { ok: false }> {
  const safe: Record<string, string> = {};
  for (const k of ["client_id", "redirect_uri", "code_challenge", "scope", "state"]) safe[k] = typeof fields?.[k] === "string" ? fields[k] : "";
  const req = await parseAuthorize({ ...safe, response_type: "code", code_challenge_method: "S256" });
  if (!req) return { ok: false };
  if (!allow) return { ok: true, url: returnUrl(req.redirectUri, { error: "access_denied", state: req.state }) };
  const userId = (await auth())?.user?.id;
  const tid = typeof tenantId === "string" ? tenantId : "";
  if (!userId || !mcpEnabled() || !tid || !mcpTenantAllowed(tid)) return { ok: false };
  try {
    const code = await issueCode({
      clientId: req.clientId, redirectUri: req.redirectUri, challenge: req.challenge, scope: req.scope, userId, tenantId: tid,
    });
    return { ok: true, url: returnUrl(req.redirectUri, { code, state: req.state }) };
  } catch (e) {
    if (e instanceof OAuthError) return { ok: false };
    throw e;
  }
}
