// How many accounts of one platform a workspace may connect, by its plan.
//
// Connecting several Pages / Instagram accounts / channels is allowed by the platforms; what the
// cap guards against is a free workspace holding dozens of businesses on free automation, and a
// long list of near-identical accounts that spam systems read as a network. Only NEW accounts are
// counted: reconnecting one that is already there always works, and nothing is removed when a
// plan lapses.

import type { OAuthProvider } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { AI_PLAN_LIMITS, isAiPlan } from "@/lib/shop/plans";
import { aiPlanOf } from "@/lib/shop/tenant-plans";

/** The providers whose accounts are counted (not ad accounts, WhatsApp numbers or the legacy ones). */
const COUNTED: readonly string[] = ["META_FACEBOOK", "META_INSTAGRAM", "TIKTOK", "YOUTUBE"];

/** Per platform, by the best plan among the workspace's stores. */
export const SHOP_ACCOUNT_CAP: Record<string, number> = { FREE: 2, MERCHANT: 5, PRO: 15, MAX: 30, UNLIMITED: 100 };
/** Per platform, by the newsroom's plan. */
export const NEWS_ACCOUNT_CAP: Record<string, number> = { LITE: 2, MANUAL: 3, AUTO: 5, ENTERPRISE: 20 };

/** The cap for a workspace kind and its plan(s); null when the kind has none. */
export function accountCap(kind: string, plans: readonly string[], aiPlan: string | null = null): number | null {
  // A paid Gituas AI plan (2 / 5 / 15) counts like a store plan: the workspace gets the best of them.
  if (kind === "MERCHANT") return Math.max(SHOP_ACCOUNT_CAP.FREE, ...plans.map((p) => SHOP_ACCOUNT_CAP[p] ?? 0), isAiPlan(aiPlan) ? AI_PLAN_LIMITS[aiPlan].accounts : 0);
  if (kind === "NEWS") return NEWS_ACCOUNT_CAP[plans[0] ?? ""] ?? NEWS_ACCOUNT_CAP.MANUAL;
  return null;
}

export class AccountLimitError extends Error {
  constructor(public readonly cap: number) {
    super("account_limit");
  }
}

/** A workspace holds one TikTok advertiser account, whatever its plan (ad spend is paid in TikTok, not here). Reconnecting that one is fine. */
export const TIKTOK_ADS_CAP = 1;

async function adsRoom(tenantId: string, accountIds: string[]): Promise<{ ok: true } | { ok: false; cap: number; have: number }> {
  const rows = await db.oAuthCredential.findMany({ where: { tenantId, provider: "TIKTOK_ADS" }, select: { providerAccountId: true } });
  // A row saved as "unknown" (the advertiser lookup failed) is invisible in Settings and cannot be disconnected: it must not use up the one place.
  const have = new Set(rows.map((r) => r.providerAccountId).filter((id) => id !== "unknown"));
  const fresh = [...new Set(accountIds)].filter((id) => !have.has(id));
  if (!fresh.length) return { ok: true };
  return have.size + fresh.length <= TIKTOK_ADS_CAP ? { ok: true } : { ok: false, cap: TIKTOK_ADS_CAP, have: have.size };
}

/** Whether these account ids fit under the cap, counting only the ones not connected yet. */
export async function accountRoom(tenantId: string, provider: OAuthProvider, accountIds: string[]): Promise<{ ok: true } | { ok: false; cap: number; have: number }> {
  if (provider === "TIKTOK_ADS") return adsRoom(tenantId, accountIds);
  if (!COUNTED.includes(provider)) return { ok: true };
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { kind: true, plan: true } });
  if (!tenant) return { ok: true };
  const plans = tenant.kind === "MERCHANT" ? (await db.store.findMany({ where: { tenantId }, select: { plan: true } })).map((s) => s.plan as string) : [tenant.plan as string];
  const cap = accountCap(tenant.kind, plans, tenant.kind === "MERCHANT" ? await aiPlanOf(tenantId) : null);
  if (cap == null) return { ok: true };
  const rows = await db.oAuthCredential.findMany({ where: { tenantId, provider }, select: { providerAccountId: true } });
  const isAccount = (id: string) => id !== "unknown" && !id.startsWith("act_");
  const have = new Set(rows.map((r) => r.providerAccountId).filter(isAccount));
  // A placeholder id (an account the platform would not describe) is not a new account either.
  const fresh = [...new Set(accountIds)].filter((id) => isAccount(id) && !have.has(id));
  if (!fresh.length) return { ok: true };
  return have.size + fresh.length <= cap ? { ok: true } : { ok: false, cap, have: have.size };
}

/** Accounts connected per counted platform, and the plan's cap per platform (null: no cap). For the chat's plan card; reads only. */
export async function accountUsage(tenantId: string): Promise<{ cap: number | null; have: Record<string, number> } | null> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { kind: true, plan: true } });
  if (!tenant) return null;
  const plans = tenant.kind === "MERCHANT" ? (await db.store.findMany({ where: { tenantId }, select: { plan: true } })).map((s) => s.plan as string) : [tenant.plan as string];
  const rows = await db.oAuthCredential.findMany({ where: { tenantId, provider: { in: COUNTED as OAuthProvider[] } }, select: { provider: true, providerAccountId: true } });
  const have: Record<string, Set<string>> = {};
  for (const r of rows) {
    if (r.providerAccountId === "unknown" || r.providerAccountId.startsWith("act_")) continue;
    (have[r.provider] ??= new Set()).add(r.providerAccountId);
  }
  return { cap: accountCap(tenant.kind, plans, tenant.kind === "MERCHANT" ? await aiPlanOf(tenantId) : null), have: Object.fromEntries(COUNTED.map((p) => [p, have[p]?.size ?? 0])) };
}
