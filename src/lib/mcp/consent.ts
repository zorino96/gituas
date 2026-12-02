// Validation of an OAuth authorize request for the consent page. Pure apart from one client lookup; used by the page and by its action.
import { db } from "@/lib/db";
import { MCP_RESOURCE } from "@/lib/mcp/oauth";
import { allScopesKnown, isValidChallenge, parseScopes, redirectUriRegistered, MCP_SCOPES, type McpScope } from "@/lib/mcp/tokens";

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
  if (resource && resource.replace(/\/$/, "") !== MCP_RESOURCE) return null;
  if (scope.trim() && !allScopesKnown(scope)) return null;
  const client = await db.mcpClient.findUnique({ where: { clientId }, select: { name: true, redirectUris: true } }).catch(() => null);
  if (!client || !redirectUriRegistered(redirectUri, client.redirectUris)) return null;
  const scopes = parseScopes(scope.trim() ? scope : [...MCP_SCOPES]);
  if (scopes.length === 0) return null;
  return { clientId, clientName: client.name, redirectUri, challenge, scope, scopes, state };
}

/** The address the person returns to, with the result added. Built with URL so state and code are encoded. */
export function returnUrl(redirectUri: string, params: Record<string, string>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.toString();
}
