// OAuth 2.1 authorization server for the Gituas MCP server: client registration, one-time codes, token exchange,
// refresh rotation with reuse detection, revocation. Only SHA-256 hex digests are stored; raw values are returned once.
import { db } from "@/lib/db";
import { canUseAssistant } from "@/lib/workspace/roles";
import { takeDaily } from "@/lib/ai/slots";
import { SITE_ORIGIN } from "@/lib/site/langs";
import { MCP_LOGO_URL, MCP_TITLE } from "@/lib/mcp/public-info";
import {
  MCP_SCOPES, allScopesKnown, formatScopes, isValidChallenge, isValidRedirectUri, requestedScopes,
  pkceS256Verify, randomToken, redirectUriRegistered, sha256hex,
} from "@/lib/mcp/tokens";

export const MCP_RESOURCE = `${SITE_ORIGIN}/mcp`;
export const CODE_TTL_MS = 60_000;
export const ACCESS_TTL_S = 3600;
export const REFRESH_TTL_MS = 30 * 24 * 3_600_000;
export const REGISTER_PER_DAY = 20;
/** All callers together: caps registrations and Usage rows even if addresses are rotated. */
export const REGISTER_GLOBAL_PER_DAY = 500;
const MAX_REDIRECTS = 10;

export type OAuthCode =
  | "invalid_request" | "invalid_client" | "invalid_grant" | "invalid_scope" | "invalid_redirect_uri"
  | "access_denied" | "unsupported_grant_type" | "rate_limited";

/** An OAuth error: only the RFC code and a short fixed description ever reach the client. */
export class OAuthError extends Error {
  constructor(public code: OAuthCode, public description: string, public status = 400) {
    super(code);
  }
}

export function protectedResourceMetadata() {
  return {
    resource: MCP_RESOURCE,
    resource_name: MCP_TITLE,
    resource_documentation: `${SITE_ORIGIN}/en/connect-ai`,
    resource_logo_uri: MCP_LOGO_URL,
    authorization_servers: [SITE_ORIGIN],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
  };
}

export function authorizationServerMetadata() {
  return {
    issuer: SITE_ORIGIN,
    authorization_endpoint: `${SITE_ORIGIN}/mcp-oauth/authorize`,
    token_endpoint: `${SITE_ORIGIN}/api/mcp/oauth/token`,
    registration_endpoint: `${SITE_ORIGIN}/api/mcp/oauth/register`,
    revocation_endpoint: `${SITE_ORIGIN}/api/mcp/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
    scopes_supported: [...MCP_SCOPES],
  };
}

/** RFC 7591 registration of a public client. Rate limited per caller (hashed address), never stores the address. */
export async function registerClient(input: { client_name?: unknown; redirect_uris?: unknown }, callerKey: string) {
  const uris = input.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECTS || !uris.every((u) => typeof u === "string" && isValidRedirectUri(u))) {
    throw new OAuthError("invalid_redirect_uri", "Redirect URIs must be https, localhost http, or an app scheme.");
  }
  const rawName = typeof input.client_name === "string" ? input.client_name : "";
  const name = rawName.replace(/[\x00-\x1f\x7f<>]/g, "").trim().slice(0, 80) || "AI app";
  const granted = await takeDaily(`mcpreg:${sha256hex(callerKey).slice(0, 24)}`, "mcp_register_day", 1, REGISTER_PER_DAY);
  if (granted < 1) throw new OAuthError("rate_limited", "Too many registrations. Try again tomorrow.", 429);
  const globalGranted = await takeDaily("mcpreg:all", "mcp_register_all_day", 1, REGISTER_GLOBAL_PER_DAY);
  if (globalGranted < 1) throw new OAuthError("rate_limited", "Too many registrations. Try again tomorrow.", 429);
  const clientId = randomToken("gc_");
  const row = await db.mcpClient.create({ data: { clientId, name, redirectUris: [...new Set(uris as string[])] } });
  return {
    client_id: row.clientId,
    client_name: row.name,
    redirect_uris: row.redirectUris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
  };
}

/**
 * Validates an authorize request and mints a one-time code. Called by the consent page after the user pressed Allow.
 * Returns the raw code (shown only in the redirect). Membership and the configure role are checked here, at issue time.
 */
export async function issueCode(input: {
  clientId: string; redirectUri: string; challenge: string; scope: string | null | undefined; userId: string; tenantId: string;
}): Promise<string> {
  const client = await db.mcpClient.findUnique({ where: { clientId: input.clientId } });
  if (!client) throw new OAuthError("invalid_client", "Unknown client.", 401);
  if (!redirectUriRegistered(input.redirectUri, client.redirectUris)) throw new OAuthError("invalid_request", "Redirect URI is not registered.");
  if (!isValidChallenge(input.challenge)) throw new OAuthError("invalid_request", "A PKCE S256 code_challenge is required.");
  if (input.scope && !allScopesKnown(input.scope)) throw new OAuthError("invalid_scope", "Unknown scope.");
  const scopes = requestedScopes(input.scope);
  const m = await db.membership.findFirst({ where: { userId: input.userId, tenantId: input.tenantId }, select: { role: true } });
  if (!m || !canUseAssistant(m.role)) throw new OAuthError("access_denied", "This account cannot connect an AI app to that workspace.");
  const code = randomToken();
  await db.mcpAuthCode.create({
    data: {
      codeHash: sha256hex(code), clientId: client.clientId, userId: input.userId, tenantId: input.tenantId,
      redirectUri: input.redirectUri, challenge: input.challenge, scopes: formatScopes(scopes), expiresAt: new Date(Date.now() + CODE_TTL_MS),
    },
  });
  return code;
}

export interface TokenSet { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string }

async function mintGrant(g: { clientId: string; userId: string; tenantId: string; scopes: string }): Promise<TokenSet> {
  const access = randomToken("gat_");
  const refresh = randomToken("grt_");
  const now = Date.now();
  await db.mcpGrant.create({
    data: {
      ...g, accessHash: sha256hex(access), refreshHash: sha256hex(refresh),
      accessExpiresAt: new Date(now + ACCESS_TTL_S * 1000), refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
    },
  });
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: g.scopes };
}

/** authorization_code grant. A code is single use; replaying one revokes what it produced (RFC 6749 4.1.2). */
export async function exchangeCode(input: { clientId: string; code: string; redirectUri: string; verifier: string }): Promise<TokenSet> {
  const bad = new OAuthError("invalid_grant", "The code is invalid, expired or already used.");
  if (!input.clientId || !input.code || !input.verifier) throw new OAuthError("invalid_request", "Missing parameter.");
  const row = await db.mcpAuthCode.findUnique({ where: { codeHash: sha256hex(input.code) } });
  if (!row || row.clientId !== input.clientId) throw bad;
  if (row.usedAt) {
    await db.mcpGrant.updateMany({
      where: { clientId: row.clientId, userId: row.userId, tenantId: row.tenantId, createdAt: { gte: row.createdAt }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw bad;
  }
  if (row.expiresAt.getTime() <= Date.now() || row.redirectUri !== input.redirectUri || !pkceS256Verify(input.verifier, row.challenge)) throw bad;
  // Claim atomically: of two parallel exchanges only one wins.
  const claimed = await db.mcpAuthCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count !== 1) throw bad;
  const m = await db.membership.findFirst({ where: { userId: row.userId, tenantId: row.tenantId }, select: { role: true } });
  if (!m || !canUseAssistant(m.role)) throw bad;
  await db.mcpClient.update({ where: { clientId: row.clientId }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return mintGrant({ clientId: row.clientId, userId: row.userId, tenantId: row.tenantId, scopes: row.scopes });
}

/**
 * refresh_token grant with rotation. The used grant row is kept and marked revoked; a second use of the same refresh token
 * finds that revoked row and revokes every grant the person gave that app since (reuse detection).
 */
export async function refresh(input: { clientId: string; refreshToken: string }): Promise<TokenSet> {
  const bad = new OAuthError("invalid_grant", "The refresh token is invalid or expired.");
  if (!input.clientId || !input.refreshToken) throw new OAuthError("invalid_request", "Missing parameter.");
  const row = await db.mcpGrant.findUnique({ where: { refreshHash: sha256hex(input.refreshToken) } });
  if (!row || row.clientId !== input.clientId) throw bad;
  if (row.revokedAt) {
    await db.mcpGrant.updateMany({
      where: { clientId: row.clientId, userId: row.userId, tenantId: row.tenantId, createdAt: { gte: row.createdAt }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw bad;
  }
  if (row.refreshExpiresAt.getTime() <= Date.now()) throw bad;
  const claimed = await db.mcpGrant.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (claimed.count !== 1) throw bad;
  const m = await db.membership.findFirst({ where: { userId: row.userId, tenantId: row.tenantId }, select: { role: true } });
  if (!m || !canUseAssistant(m.role)) throw bad;
  return mintGrant({ clientId: row.clientId, userId: row.userId, tenantId: row.tenantId, scopes: row.scopes });
}

/** RFC 7009: revokes the grant behind an access or refresh token. Unknown tokens are not an error (no oracle). */
export async function revokeToken(token: string, clientId?: string): Promise<void> {
  if (!token) return;
  const h = sha256hex(token);
  const row = await db.mcpGrant.findFirst({ where: { OR: [{ accessHash: h }, { refreshHash: h }] }, select: { id: true, clientId: true } });
  if (!row || (clientId && row.clientId !== clientId)) return;
  await db.mcpGrant.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
}
