// The connected AI apps, API keys and last actions of a workspace: read by Settings and by "Your AI app" (/app/mcp).

import { db } from "@/lib/db";
import type { McpCardState } from "./mcp-card";

export async function loadMcpCard(tenantId: string): Promise<McpCardState> {
  const now = new Date();
  const [grants, keys, audit] = await Promise.all([
    db.mcpGrant.findMany({ where: { tenantId, revokedAt: null, refreshExpiresAt: { gt: now } }, select: { clientId: true, lastUsedAt: true, createdAt: true }, take: 200 }),
    db.mcpApiKey.findMany({ where: { tenantId, revokedAt: null }, orderBy: { createdAt: "asc" }, take: 10, select: { id: true, name: true, prefix: true, lastUsedAt: true } }),
    db.auditLog.findMany({ where: { tenantId, action: "mcp.tool" }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, createdAt: true, metadata: true } }),
  ]);
  const clients = await db.mcpClient.findMany({ where: { clientId: { in: [...new Set(grants.map((g) => g.clientId))] } }, select: { clientId: true, name: true } });
  const names = new Map(clients.map((c) => [c.clientId, c.name]));
  const byClient = new Map<string, number>();
  for (const g of grants) {
    const at = (g.lastUsedAt ?? g.createdAt).getTime();
    byClient.set(g.clientId, Math.max(byClient.get(g.clientId) ?? 0, g.lastUsedAt ? at : 0));
  }
  return {
    apps: [...byClient].map(([clientId, last]) => ({ clientId, name: names.get(clientId) ?? "AI app", lastUsedAt: last ? new Date(last).toISOString() : null })),
    keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null })),
    actions: audit.map((a) => {
      const m = (a.metadata ?? {}) as { clientName?: unknown; tool?: unknown; ok?: unknown };
      return { id: a.id, at: a.createdAt.toISOString(), client: typeof m.clientName === "string" ? m.clientName : "", tool: typeof m.tool === "string" ? m.tool : "", ok: m.ok === true };
    }),
  };
}
