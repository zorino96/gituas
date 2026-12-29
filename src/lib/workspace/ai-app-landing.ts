// Which first screen /app opens. A NEW shop that has not used the bot, the in-app chat, products or orders starts on "Your AI app"
// (/app/mcp); every other workspace keeps the screen it had. Worked out from rows that are already there, nothing is stored, so
// the first chat message, product or order gives the old first screen back. Server only.

import { db } from "@/lib/db";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";

const listed = (id: string, value: string | undefined) => (value ?? "").split(",").some((x) => x.trim() === id);

/** Shops made before this day are present shops: they keep their first screen, used or not (owner, 2026-12-29). */
export const AI_APP_FIRST_FROM = new Date("2026-12-29T15:10:00+03:00");

/** The workspaces that platform reviewers work in: their screens stay as their instructions describe them. */
export const reviewWorkspace = (id: string) => listed(id, process.env.INSIGHTS_REVIEW_TENANTS) || listed(id, process.env.BUSINESS_REVIEW_TENANTS);

/** Whether the workspace has used the screens of a shop: the chat, orders, products or the bot (automatic replies and autopilot). */
async function hasUsedShop(tenantId: string): Promise<boolean> {
  const [thread, order, stores] = await Promise.all([
    db.chatThread.findFirst({ where: { tenantId }, select: { id: true } }),
    db.order.findFirst({ where: { tenantId }, select: { id: true } }),
    db.store.findMany({ where: { tenantId }, select: { id: true, automationEnabled: true, aiReplies: true, autoMode: true, videoAutoMode: true }, take: 50 }),
  ]);
  if (thread || order) return true;
  if (stores.some((s) => s.aiReplies || (s.autoMode ?? "OFF") !== "OFF" || (s.videoAutoMode ?? "OFF") !== "OFF")) return true;
  if (!stores.length) return false;
  const ids = stores.map((s) => s.id);
  const [product, started, answered, rule] = await Promise.all([
    db.product.findFirst({ where: { storeId: { in: ids } }, select: { id: true } }),
    db.auditLog.findFirst({ where: { tenantId, action: "app.bot_start" }, select: { id: true } }),
    // An answer of the bot's own, not of a standing rule made from an AI app.
    db.conversationMessage.findFirst({ where: { storeId: { in: ids }, outcome: "AUTO_REPLIED", ruleRuns: { none: {} } }, select: { id: true } }),
    db.shopRule.findFirst({ where: { tenantId }, select: { id: true } }),
  ]);
  if (product || started || answered) return true;
  // Confirming a standing rule switches automatic replies on by itself, so with a rule the switch alone says nothing.
  return !rule && stores.some((s) => s.automationEnabled);
}

/** True when /app should open "Your AI app". Anything that cannot be read keeps the old first screen. */
export async function landsOnAiApp(ws: { id: string; kind: string }): Promise<boolean> {
  if (ws.kind !== "MERCHANT" || !mcpEnabled() || !mcpTenantAllowed(ws.id) || reviewWorkspace(ws.id)) return false;
  try {
    // One row settles it for a present shop, so /app reads nothing more for it. An unlimited workspace (the owner's tests, the
    // directory's demo shop) stays as it is.
    const tenant = await db.tenant.findUnique({ where: { id: ws.id }, select: { unlimited: true, createdAt: true } });
    if (!tenant || tenant.unlimited || !(tenant.createdAt >= AI_APP_FIRST_FROM)) return false;
    return !(await hasUsedShop(ws.id));
  } catch (e) {
    console.error("[ai-app] first screen:", e instanceof Error ? e.message.slice(0, 120) : "unknown error");
    return false;
  }
}

/** The same for /app as it was asked for: an address with anything after it (?ui=classic, ?connected=, ?next=) stays where it is. */
export async function opensOnAiApp(ws: { id: string; kind: string }, query: Record<string, unknown>): Promise<boolean> {
  return Object.keys(query).length === 0 && landsOnAiApp(ws);
}
