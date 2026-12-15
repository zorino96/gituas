"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { MCP_MAX_KEYS, mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { MCP_SCOPES, formatScopes, randomToken, sha256hex } from "@/lib/mcp/tokens";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";
import { keyNameOf } from "@/lib/mcp/key-name";

/** The workspace of the signed-in person, only when AI apps are on for it and the role may configure. */
async function gate() {
  const [session, ws] = await Promise.all([auth(), currentWorkspace()]);
  const userId = session?.user?.id;
  if (!userId || !ws || ws.kind !== "MERCHANT" || !can(ws.role, "configure") || !mcpEnabled() || !mcpTenantAllowed(ws.id)) return null;
  return { userId, tenantId: ws.id };
}

/** Disconnects one AI app from this workspace: every grant it holds here is revoked at once. */
export async function disconnectAppAction(clientId: string): Promise<{ ok: boolean }> {
  const g = await gate();
  if (!g || typeof clientId !== "string" || !clientId) return { ok: false };
  await db.mcpGrant.updateMany({ where: { tenantId: g.tenantId, clientId, revokedAt: null }, data: { revokedAt: new Date() } });
  revalidatePath("/app/settings");
  return { ok: true };
}

/** Creates a personal key. The raw key is returned this once; only its hash is stored. */
export async function createKeyAction(name: string): Promise<{ ok: true; key: string; id: string; name: string; prefix: string } | { ok: false; error: "limit" | "failed" | "name" }> {
  const g = await gate();
  if (!g) return { ok: false, error: "failed" };
  const clean = keyNameOf(name);
  if (clean === null) return { ok: false, error: "name" };
  const label = clean || "API key";
  const live = await db.mcpApiKey.count({ where: { tenantId: g.tenantId, revokedAt: null } });
  if (live >= MCP_MAX_KEYS) return { ok: false, error: "limit" };
  const key = randomToken("gk_");
  const row = await db.mcpApiKey.create({
    data: { tenantId: g.tenantId, userId: g.userId, name: label, keyHash: sha256hex(key), prefix: key.slice(0, 8), scopes: formatScopes(MCP_SCOPES) },
  });
  revalidatePath("/app/settings");
  return { ok: true, key, id: row.id, name: row.name, prefix: row.prefix };
}

/** Revokes a key of this workspace at once. */
export async function revokeKeyAction(id: string): Promise<{ ok: boolean }> {
  const g = await gate();
  if (!g || typeof id !== "string" || !id) return { ok: false };
  await db.mcpApiKey.updateMany({ where: { id, tenantId: g.tenantId, revokedAt: null }, data: { revokedAt: new Date() } });
  revalidatePath("/app/settings");
  return { ok: true };
}
