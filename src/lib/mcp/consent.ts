// Validation of an OAuth authorize request for the consent page. Pure apart from one client lookup; used by the page and by its action.
import { db } from "@/lib/db";
import { mcpAllowlistActive, mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { issueCode, MCP_RESOURCE, OAuthError } from "@/lib/mcp/oauth";
import { SITE_ORIGIN } from "@/lib/site/langs";
import { safeNext } from "@/lib/safe-next";
import { can } from "@/lib/newsroom/roles";
import { ensureShop } from "@/lib/shop/ensure-shop";
import { allScopesKnown, formatScopes, isValidChallenge, redirectUriRegistered, requestedScopes, type McpScope } from "@/lib/mcp/tokens";

export interface AuthorizeRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  challenge: string;
  /** Space separated scope string as asked (empty = all). */
  scope: string;
  scopes: McpScope[];
  state: string;
}

type Raw = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? "" : v ?? "");

/** Returns the request, or null when anything is wrong (the page then shows an error and never redirects). */
export async function parseAuthorize(p: Raw): Promise<AuthorizeRequest | null> {
  const clientId = one(p.client_id).slice(0, 200);
  const redirectUri = one(p.redirect_uri).slice(0, 2000);
  const challenge = one(p.code_challenge);
  const scope = one(p.scope).slice(0, 200);
  const state = one(p.state).slice(0, 2000);
  const resource = one(p.resource);
  if (!clientId || !redirectUri) return null;
  if (one(p.response_type) !== "code" || one(p.code_challenge_method) !== "S256" || !isValidChallenge(challenge)) return null;
  // RFC 8707: the server URL the app was given, or the bare site origin some apps send instead.
  const asked = resource.replace(/\/$/, "");
  if (asked && asked !== MCP_RESOURCE && asked !== SITE_ORIGIN) return null;
  if (scope.trim() && !allScopesKnown(scope)) return null;
  const client = await db.mcpClient.findUnique({ where: { clientId }, select: { name: true, redirectUris: true } }).catch(() => null);
  if (!client || !redirectUriRegistered(redirectUri, client.redirectUris)) return null;
  const scopes = requestedScopes(scope);
  return { clientId, clientName: client.name, redirectUri, challenge, scope, scopes, state };
}

/** The address the person returns to, with the result added. Built with URL so state and code are encoded. */
export function returnUrl(redirectUri: string, params: Record<string, string>): string {
  const u = new URL(redirectUri);
  // RFC 9207: every authorization response (code or error) names the issuer, so a client can tell which server answered.
  for (const [k, v] of Object.entries({ ...params, iss: SITE_ORIGIN })) if (v) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Allow, for a request that already passed parseAuthorize: issues the authorization code for this person and workspace and
 * returns the address to send them to (code, state and iss added). The one function behind both the Allow button and the
 * one-click path, so a code is never issued any other way. Membership and the configure role are checked again inside issueCode.
 */
export async function issueConsentCode(req: AuthorizeRequest, userId: string, tenantId: string): Promise<{ ok: true; url: string } | { ok: false }> {
  if (!userId || !mcpEnabled() || !tenantId || !mcpTenantAllowed(tenantId)) return { ok: false };
  try {
    const code = await issueCode({
      clientId: req.clientId, redirectUri: req.redirectUri, challenge: req.challenge, scope: req.scope, userId, tenantId,
    });
    return { ok: true, url: returnUrl(req.redirectUri, { code, state: req.state }) };
  } catch (e) {
    if (e instanceof OAuthError) return { ok: false };
    throw e;
  }
}

const AUTHORIZE_KEYS = ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource", "response_type", "code_challenge_method"];

/**
 * This very authorize request as a same-site path (parameters kept as sent). Dots are written %2E only where two
 * would touch, so a state or address containing ".." is not mistaken for a path trick by safeNext; decoded it is identical.
 */
export function authorizeReturnPath(p: Raw): string {
  const q = new URLSearchParams();
  for (const k of AUTHORIZE_KEYS) {
    const v = one(p[k]);
    if (v) q.set(k, v);
  }
  return `/mcp-oauth/authorize?${q.toString().replace(/\.(?=\.)/g, "%2E")}`;
}

/**
 * The only address Google sign-in may return to from the consent page: this authorize request, on this site.
 * Anything that does not survive safeNext unchanged (another host, a protocol-relative path, a dot-segment trick) gives null.
 */
export function authorizeCallbackUrl(p: Raw): string | null {
  const path = authorizeReturnPath(p);
  return safeNext(path, "") === path ? path : null;
}

/** The platforms the consent page can start a connect for (WhatsApp signs up in a pop-up on the page instead). */
export const CONNECT_PLATFORMS = ["facebook", "instagram", "tiktok", "youtube"] as const;
export type ConnectPlatform = (typeof CONNECT_PLATFORMS)[number];

/** The provider name the shop's connect start route takes, per platform. */
const START_PROVIDER: Record<ConnectPlatform, string> = { facebook: "meta_facebook", instagram: "meta_instagram", tiktok: "tiktok", youtube: "youtube" };

export function isConnectPlatform(v: unknown): v is ConnectPlatform {
  return typeof v === "string" && (CONNECT_PLATFORMS as readonly string[]).includes(v);
}

/**
 * The existing platform connect, started with a return address that is this very authorize request (client_id, redirect_uri,
 * state, code_challenge and the rest exactly as sent), so the person comes back to the same consent page. Null when the
 * platform is unknown or the return address does not survive the same-site check. ack=1 is added only when the person ticked
 * the box that says they own the account (as Settings does).
 */
export function connectStartHref(platform: string, p: Raw, ack = false): string | null {
  if (!isConnectPlatform(platform)) return null;
  const back = authorizeCallbackUrl(p);
  if (!back) return null;
  return `/api/oauth/${START_PROVIDER[platform]}/start?next=${encodeURIComponent(back)}${ack ? "&ack=1" : ""}`;
}

/**
 * The shop sign-in and sign-up, which carry the same ?next on to Google, the emailed code or a password. The next
 * address is this very authorize request, so after signing in or up they land back here with every parameter intact.
 */
export function authorizeLoginUrl(p: Raw): string {
  return `/login?next=${encodeURIComponent(authorizeReturnPath(p))}`;
}

export function authorizeSignupUrl(p: Raw): string {
  return `/signup?next=${encodeURIComponent(authorizeReturnPath(p))}`;
}

/**
 * The shops this person may connect an AI app to. A person with no shop of their own (a brand-new
 * sign-up, or a newsroom-only account) gets one made here with the same logic as "create a shop" on
 * /app, so the consent screen is never a dead end. Skipped while MCP_TENANTS limits the test to
 * named workspaces, since a new shop could not be in that list anyway. Several shops: all are returned
 * and the page shows its picker.
 */
export async function consentWorkspaces(userId: string): Promise<{ id: string; name: string }[]> {
  const load = () =>
    db.membership.findMany({
      where: { userId, tenant: { kind: "MERCHANT" } },
      select: { tenantId: true, role: true, tenant: { select: { name: true, kindChosen: true } } },
      take: 50,
    });
  let rows = await load();
  if (!rows.some((m) => m.tenant.kindChosen && can(m.role, "configure")) && !mcpAllowlistActive()) {
    await ensureShop(userId);
    rows = await load();
  }
  return rows.filter((m) => can(m.role, "configure") && mcpTenantAllowed(m.tenantId)).map((m) => ({ id: m.tenantId, name: m.tenant.name }));
}

/**
 * Remembered consent: the workspace this person already allowed this exact app for, so the consent page can be skipped.
 * Matches only by exact client_id (never the app's name), a grant that is neither revoked nor past its refresh expiry (Settings
 * lists only such grants, so only those can be seen and revoked there), exactly the same scopes as now asked, and a workspace
 * this person may still connect to. Only when that is the person's one eligible workspace: with several, the picker is shown
 * (as for one click), so the app is never silently attached to a workspace they did not choose this time. The redirect address
 * was already checked against the client's registered ones by parseAuthorize, and issueConsentCode checks it again.
 * Revoking in Settings revokes the grant, so the page then shows again.
 */
export async function rememberedWorkspaceId(
  req: AuthorizeRequest,
  userId: string,
  workspaces: readonly { id: string }[],
): Promise<string | null> {
  if (!userId || !req.clientId || workspaces.length !== 1) return null;
  const want = formatScopes(req.scopes);
  const grants = await db.mcpGrant
    .findMany({
      where: { userId, clientId: req.clientId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { tenantId: true, scopes: true, clientId: true, revokedAt: true, createdAt: true, refreshExpiresAt: true },
      take: 50,
    })
    .catch(() => []);
  const allowed = new Set(workspaces.map((w) => w.id));
  const recent = grants
    .filter((g) => g.clientId === req.clientId && !g.revokedAt && g.refreshExpiresAt.getTime() > Date.now() && allowed.has(g.tenantId) && formatScopes(g.scopes.split(/[\s,]+/)) === want)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return recent[0]?.tenantId ?? null;
}
