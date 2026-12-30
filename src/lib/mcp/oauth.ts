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
/** A refresh token that arrives again this soon after it was used is the app trying again (the answer was lost, or two requests ran at once). */
export const REFRESH_GRACE_MS = 60_000;
/** How many token pairs one refresh token can ever give within that time. */
const MAX_PAIRS_PER_TOKEN = 3;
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

async function mintGrant(g: { clientId: string; userId: string; tenantId: string; scopes: string }, born?: Date, client: Pick<typeof db, "mcpGrant"> = db): Promise<TokenSet> {
  const access = randomToken("gat_");
  const refresh = randomToken("grt_");
  const now = Date.now();
  await client.mcpGrant.create({
    data: {
      ...g, accessHash: sha256hex(access), refreshHash: sha256hex(refresh),
      accessExpiresAt: new Date(now + ACCESS_TTL_S * 1000), refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
      // A successor is born at the very moment its predecessor was revoked: that is what links a rotation chain (no column).
      ...(born ? { createdAt: born } : {}),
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
 * refresh_token grant with rotation. The used grant row is kept and marked revoked. The same token again within REFRESH_GRACE_MS,
 * while its successor is still unused, is a retry and gets a new pair; any later use is reuse and revokes that token's chain.
 */
export async function refresh(input: { clientId: string; refreshToken: string }): Promise<TokenSet> {
  const bad = new OAuthError("invalid_grant", "The refresh token is invalid or expired.");
  if (!input.clientId || !input.refreshToken) throw new OAuthError("invalid_request", "Missing parameter.");
  const where = { refreshHash: sha256hex(input.refreshToken) };
  const row = await db.mcpGrant.findUnique({ where });
  if (!row || row.clientId !== input.clientId) throw bad;
  if (row.revokedAt) return usedAgain(row, bad);
  if (row.refreshExpiresAt.getTime() <= Date.now()) throw bad;
  await requireMember(row, bad);
  // One transaction: the old token dies only together with the birth of its successor, so a failed write leaves it usable, and a
  // request that lost the race to another one finds that successor.
  const at = new Date();
  const tokens = await db.$transaction(async (tx) => {
    const claimed = await tx.mcpGrant.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: at } });
    if (claimed.count !== 1) return null;
    // A repeat can leave two live successors of one token. The one used first is the app's: the others die here, so a copied
    // token does not live on beside it. (A millisecond later than `at`, so that none of them counts as rotated.)
    await tx.mcpGrant.updateMany({
      where: { clientId: row.clientId, userId: row.userId, tenantId: row.tenantId, createdAt: row.createdAt, id: { not: row.id }, revokedAt: null },
      data: { revokedAt: new Date(at.getTime() + 1) },
    });
    return mintGrant(grantOf(row), at, tx);
  });
  if (tokens) return tokens;
  const used = await db.mcpGrant.findUnique({ where });
  if (!used?.revokedAt) throw bad;
  return usedAgain(used, bad);
}

interface UsedGrant { id: string; clientId: string; userId: string; tenantId: string; scopes: string; createdAt: Date; revokedAt: Date | null }

const grantOf = (r: UsedGrant) => ({ clientId: r.clientId, userId: r.userId, tenantId: r.tenantId, scopes: r.scopes });

async function requireMember(r: UsedGrant, bad: OAuthError): Promise<void> {
  const m = await db.membership.findFirst({ where: { userId: r.userId, tenantId: r.tenantId }, select: { role: true } });
  if (!m || !canUseAssistant(m.role)) throw bad;
}

/** A refresh token that was already used (or revoked) is here again. */
async function usedAgain(row: UsedGrant, bad: OAuthError): Promise<TokenSet> {
  const at = row.revokedAt!;
  const family = { clientId: row.clientId, userId: row.userId, tenantId: row.tenantId };
  const since = await db.mcpGrant.findMany({ where: { ...family, createdAt: { gte: row.createdAt } }, select: { id: true, createdAt: true, revokedAt: true } });
  const bornAt = (t: Date) => since.filter((g) => g.id !== row.id && g.createdAt.getTime() === t.getTime());
  const next = bornAt(at);
  // Successors that are all still live: nobody has moved on from them, and nobody has disconnected the app.
  if (next.length > 0 && next.length < MAX_PAIRS_PER_TOKEN && next.every((g) => !g.revokedAt) && Date.now() - at.getTime() <= REFRESH_GRACE_MS) {
    await requireMember(row, bad);
    console.warn("[mcp:oauth] a repeat within the grace time: a new pair was given");
    return mintGrant(grantOf(row), at);
  }
  // Reuse: everything that grew from this token is revoked, and nothing else (a sign-in made since then stays).
  const chain: string[] = [];
  const seen = new Set<string>();
  for (let level = next; level.length > 0; ) {
    const fresh = level.filter((g) => !seen.has(g.id));
    fresh.forEach((g) => (seen.add(g.id), chain.push(g.id)));
    level = fresh.flatMap((g) => (g.revokedAt ? bornAt(g.revokedAt) : []));
  }
  // A row rotated before successors were linked: one born right beside its revocation shows it was rotated, so its whole family goes.
  const unlinked = next.length === 0 && since.some((g) => g.id !== row.id && Math.abs(g.createdAt.getTime() - at.getTime()) < 10_000);
  if (chain.length > 0 || unlinked) {
    const hit = await db.mcpGrant.updateMany({
      where: { ...family, ...(unlinked ? { createdAt: { gte: row.createdAt } } : { id: { in: chain } }), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (hit.count > 0) console.warn(`[mcp:oauth] a late repeat: ${hit.count} grant(s) revoked`);
  }
  throw bad;
}

/** RFC 7009: revokes the grant behind an access or refresh token. Unknown tokens are not an error (no oracle). */
export async function revokeToken(token: string, clientId?: string): Promise<void> {
  if (!token) return;
  const h = sha256hex(token);
  const row = await db.mcpGrant.findFirst({ where: { OR: [{ accessHash: h }, { refreshHash: h }] }, select: { id: true, clientId: true } });
  if (!row || (clientId && row.clientId !== clientId)) return;
  await db.mcpGrant.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
}
