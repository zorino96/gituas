// Everything "Your AI app" shows, read for the signed-in workspace. Each part that cannot be read is left out, never the page.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { readPlan, type PlanInfo } from "@/lib/mcp/limits";
import { SHOP_LIMITS } from "@/lib/shop/plans";
import { workspacePlan } from "@/lib/shop/tenant-plans";
import { sideNames } from "@/lib/i18n/bot-fix-words";
import { ruleSides } from "@/lib/shop/broken";
import { ACTED_STATUSES, listStoredRules, storeSwitches } from "@/lib/shop/rules/db";
import { rulesDryRun, rulesEnabled } from "@/lib/shop/rules/enabled";
import { ruleSentence } from "@/lib/shop/rules/render";
import { connectedPlatforms, ticksOf, type AiTicks } from "@/lib/workspace/ai-app";
import type { AiPlatform } from "@/lib/i18n/ai-app-words";
import { can } from "@/lib/workspace/roles";
import { zoneOf } from "@/lib/time-zone";
import { loadConnections, type Workspace } from "../data";
import { loadChatConnections } from "../assistant/chat-connections";
import { loadAccountsBlock } from "../settings/accounts-data";
import { loadMcpCard } from "../settings/mcp-card-data";
import type { AccountsBlock } from "../settings/accounts-card";
import { listScheduled, type ScheduledRow } from "../publish/schedule-actions";

export interface RuleRow {
  id: string;
  name: string;
  sentence: string;
  /** The shop's name, only in a workspace with several shops that have rules. */
  shop: string;
  state: "on" | "paused" | "auto";
  /** Times it acted in the last 7 days. */
  runs: number;
  /** On, but the shop's own switches let nothing go out. */
  silent: boolean;
  /** The names of the rule's own sides that Meta refuses: it sends nothing there. */
  stoppedOn?: string;
}

export interface AiAppData {
  canConfigure: boolean;
  canBill: boolean;
  ticks: AiTicks;
  connected: AiPlatform[];
  /** The accounts block of Settings; null for staff, who get no buttons. */
  accounts: AccountsBlock | null;
  /** Null while standing rules are switched off. */
  rules: RuleRow[] | null;
  testMode: boolean;
  /** On Free: how many of the newest posts comment rules act on, and up to what age; null where the note does not apply. */
  freeRules: { posts: number; days: number } | null;
  scheduled: ScheduledRow[];
  plan: PlanInfo | null;
  apps: { clientId: string; name: string; lastUsedAt: string | null }[];
  zone: string;
}

const WEEK = 7 * 86_400_000;

async function loadRules(tenantId: string, lang: Lang): Promise<RuleRow[]> {
  const rules = await listStoredRules(tenantId);
  if (!rules.length) return [];
  const storeIds = [...new Set(rules.map((r) => r.storeId))];
  const [runs, switches] = await Promise.all([
    db.ruleRun.groupBy({
      by: ["ruleId"],
      where: { ruleId: { in: rules.map((r) => r.id) }, status: { in: [...ACTED_STATUSES] }, createdAt: { gt: new Date(Date.now() - WEEK) } },
      _count: { _all: true },
    }),
    Promise.all(storeIds.map(async (id) => [id, await storeSwitches(id)] as const)),
  ]);
  const count = new Map(runs.map((r) => [r.ruleId, r._count._all]));
  const shop = new Map(switches);
  return rules.map((r) => {
    const s = shop.get(r.storeId);
    const { stopped, paused } = ruleSides(s?.pausedReason, r.spec?.trigger.platforms ?? []);
    const off = !!s && (!s.automatic || paused || (s.commentsOff && r.spec?.trigger.channel === "comment"));
    return {
      id: r.id,
      name: r.name,
      sentence: r.spec ? ruleSentence(r.spec, lang) : r.sentence,
      shop: storeIds.length > 1 ? r.shopName : "",
      state: r.status === "ACTIVE" ? "on" : r.status === "PAUSED_AUTO" ? "auto" : "paused",
      runs: count.get(r.id) ?? 0,
      silent: r.status === "ACTIVE" && off,
      ...(r.status === "ACTIVE" && stopped.length && s?.automatic ? { stoppedOn: sideNames(lang, stopped) } : {}),
    };
  });
}

async function loadTicks(tenantId: string, connected: AiPlatform[]): Promise<AiTicks> {
  const [live, key, tool, rule, thread, grants] = await Promise.all([
    db.mcpGrant.findFirst({ where: { tenantId, revokedAt: null, refreshExpiresAt: { gt: new Date() } }, select: { id: true } }),
    db.mcpApiKey.findFirst({ where: { tenantId, revokedAt: null, lastUsedAt: { not: null } }, select: { id: true } }),
    db.auditLog.findFirst({ where: { tenantId, action: "mcp.tool" }, select: { id: true } }),
    db.shopRule.findFirst({ where: { tenantId }, select: { id: true } }),
    db.chatThread.findFirst({ where: { tenantId }, select: { id: true } }),
    // Rotated and revoked grants count too: the use of them happened.
    db.mcpGrant.findMany({ where: { tenantId, lastUsedAt: { not: null } }, orderBy: { lastUsedAt: "desc" }, take: 200, select: { createdAt: true, lastUsedAt: true } }),
  ]);
  return ticksOf({ connected, liveGrant: !!live, usedKey: !!key, toolRow: !!tool, mcpRule: !!rule && !thread, grants });
}

export async function loadAiApp(ws: Workspace, lang: Lang): Promise<AiAppData> {
  const canConfigure = can(ws.role, "configure");
  const conns = await loadConnections(ws.id);
  const chat = await loadChatConnections(ws.id, conns, { light: true });
  const connected = connectedPlatforms(chat);

  const [block, ticks, rules, plan, scheduled, card, shopPlan, store] = await Promise.all([
    canConfigure ? loadAccountsBlock(ws, lang).catch(() => null) : null,
    loadTicks(ws.id, connected).catch(() => ({ account: connected.length > 0, added: false, used: false })),
    rulesEnabled() ? loadRules(ws.id, lang).catch(() => null) : null,
    readPlan(ws.id).catch(() => null),
    listScheduled().catch(() => []),
    // Which apps are connected is the owner's and the admins' to see, as in Settings.
    canConfigure ? loadMcpCard(ws.id).catch(() => null) : null,
    workspacePlan(ws.id).catch(() => null),
    db.store.findFirst({ where: { tenantId: ws.id }, orderBy: { expiryDays: "asc" }, select: { expiryDays: true } }).catch(() => null),
  ]);
  // MCP Unlimited lifts both post limits for standing rules (owner, 2026-12-29), so the note is only for the others.
  const posts = shopPlan?.name === "FREE" && !plan?.unlimited ? SHOP_LIMITS.FREE.posts : null;

  return {
    canConfigure,
    canBill: can(ws.role, "billing"),
    ticks,
    connected,
    // TikTok Ads is no step towards an AI app: listed here only once connected, so step 1 stays short on a phone. Settings offers it.
    accounts: block ? { connections: block.connections.filter((c) => c.provider !== "TIKTOK_ADS" || c.connected), waNumber: block.waNumber, telegram: block.telegram } : null,
    rules,
    testMode: rulesDryRun(),
    freeRules: posts === null ? null : { posts, days: store?.expiryDays ?? 30 },
    scheduled,
    plan,
    apps: card?.apps ?? [],
    zone: zoneOf(ws),
  };
}
