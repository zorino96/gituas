// Bearer authentication for /mcp: an OAuth access token (gat_...) or a personal API key (gk_...) becomes
// { userId, tenantId, role, scopes }. Cookies are never read. Only SHA-256 digests are looked up; the role is re-read from
// Membership on every request, so a removed or demoted member loses access at once.
import { db } from "@/lib/db";
import { clientFamily, isClaudeClient, isGeminiClient, isOpenAiPlugin, type ClientFamily } from "@/lib/mcp/client-trust";
import { canUseAssistant, type Role } from "@/lib/workspace/roles";
import { touchActive } from "@/lib/workspace/team-active";
import { parseScopes, sha256hex, type McpScope } from "@/lib/mcp/tokens";
import { DEFAULT_ZONE, zoneOf } from "@/lib/time-zone";

export interface McpAuth {
  kind: "oauth" | "key";
  /** McpGrant.id or McpApiKey.id (never the token). */
  id: string;
  userId: string;
  tenantId: string;
  role: Role;
  scopes: McpScope[];
  /** Set when the token belongs to an OAuth client ChatGPT registered; left out for Claude, every other app and API keys. */
  client?: ClientFamily;
  /** Set only with client "openai": the client is OpenAI's directory plugin, not a connector added by its address (openai-plugin.ts). */
  plugin?: true;
  /** Set when the token belongs to an OAuth client Claude registered: only there can a file of the conversation be sent to us (claude-files.ts). */
  fromClaude?: true;
  /** Set when the token belongs to an OAuth client the Gemini app registered (file-hints.ts tells its users to upload on the website). */
  fromGemini?: true;
  /** Set for one request whose app declared it can send files (MCP 2026-07-28 files extension; modern.ts). */
  uploadDeclared?: true;
  /** The workspace's time zone when it is not Baghdad's: the clock of every time a tool takes or returns. */
  zone?: string;
}

/** The app behind a grant, from the redirect addresses its OAuth client registered. Unknown or unreadable: nothing (the default wording). */
async function appOf(clientId: string): Promise<Pick<McpAuth, "client" | "plugin" | "fromClaude" | "fromGemini">> {
  try {
    const client = await db.mcpClient.findUnique({ where: { clientId }, select: { redirectUris: true } });
    const family = client ? clientFamily(client.redirectUris) : undefined;
    if (family) return { client: family, ...(isOpenAiPlugin(client!.redirectUris) ? { plugin: true as const } : {}) };
    if (client && isGeminiClient(client.redirectUris)) return { fromGemini: true };
    return client && isClaudeClient(client.redirectUris) ? { fromClaude: true } : {};
  } catch {
    return {};
  }
}

export function bearerOf(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S{8,512})$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** Returns the caller, or null for any reason a token cannot be used (unknown, expired, revoked, wrong kind, no longer allowed). */
export async function authenticate(req: Request): Promise<McpAuth | null> {
  const raw = bearerOf(req);
  if (!raw) return null;
  const hash = sha256hex(raw);
  const now = new Date();

  let found: { kind: McpAuth["kind"]; id: string; userId: string; tenantId: string; scopes: string; clientId?: string } | null = null;
  if (raw.startsWith("gk_")) {
    const k = await db.mcpApiKey.findUnique({ where: { keyHash: hash } });
    if (k && !k.revokedAt && (!k.expiresAt || k.expiresAt > now)) found = { kind: "key", id: k.id, userId: k.userId, tenantId: k.tenantId, scopes: k.scopes };
  } else if (raw.startsWith("gat_")) {
    const g = await db.mcpGrant.findUnique({ where: { accessHash: hash } });
    if (g && !g.revokedAt && g.accessExpiresAt > now) found = { kind: "oauth", id: g.id, userId: g.userId, tenantId: g.tenantId, scopes: g.scopes, clientId: g.clientId };
  }
  if (!found) return null;

  const m = await db.membership.findFirst({
    where: { userId: found.userId, tenantId: found.tenantId },
    select: { role: true, tenant: { select: { kind: true, region: true, timeZone: true } } },
  });
  // Gituas shops only. Same bar as the chat: any member (the tool list is cut by role in server.ts and the tools).
  if (!m || m.tenant.kind !== "MERCHANT" || !canUseAssistant(m.role)) return null;
  touchActive(found.tenantId, found.userId);

  const touch = { lastUsedAt: now };
  void (found.kind === "key"
    ? db.mcpApiKey.update({ where: { id: found.id }, data: touch })
    : db.mcpGrant.update({ where: { id: found.id }, data: touch })
  ).catch(() => undefined);

  const zone = zoneOf(m.tenant);
  const app = found.clientId ? await appOf(found.clientId) : {};
  return { kind: found.kind, id: found.id, userId: found.userId, tenantId: found.tenantId, role: m.role, scopes: parseScopes(found.scopes), ...app, ...(zone !== DEFAULT_ZONE ? { zone } : {}) };
}
