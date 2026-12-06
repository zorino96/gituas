// The top-up balance of a workspace (Tenant.aiCreditUsd, USD): bought in packs, never expires, spent only
// after the monthly allowance (src/lib/ai/meter.ts). Never negative. Every failure (for example the columns
// are not in the database yet) reads as an empty balance, so the AI never breaks because of it.

import { db } from "@/lib/db";
import { STARTER_CREDIT_USD, TOPUP_MARGIN } from "@/lib/billing/prices";
import { trialOf } from "@/lib/billing/free-trial";

/** One-time Free starter credit. The conditional update makes "once" true even when two calls race. */
export async function grantStarterCredit(tenantId: string): Promise<boolean> {
  try {
    const n = await db.$executeRaw`UPDATE "Tenant" SET "aiCreditUsd" = COALESCE("aiCreditUsd", 0) + ${STARTER_CREDIT_USD}::double precision, "aiStarterGrantedAt" = now() WHERE "id" = ${tenantId} AND "aiStarterGrantedAt" IS NULL`;
    return n > 0;
  } catch {
    return false;
  }
}

/** Adds a bought pack (USD) to the balance. */
export async function addCredit(tenantId: string, usd: number): Promise<void> {
  if (!(usd > 0)) return;
  await db.$executeRaw`UPDATE "Tenant" SET "aiCreditUsd" = COALESCE("aiCreditUsd", 0) + ${usd}::double precision WHERE "id" = ${tenantId}`;
}

/**
 * The balance in USD. A shop workspace that has not had its starter credit gets it now (once); the
 * newsroom has its own budget and is left alone. A workspace created after the Free trial (ML-4) is not given the starter:
 * it has the trial instead (src/lib/billing/free-trial.ts); an existing one keeps it, and when the trial cannot be read
 * (`off`) the old rule stands.
 */
export async function creditOf(tenantId: string): Promise<number> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { kind: true, aiCreditUsd: true, aiStarterGrantedAt: true } });
    if (!t || t.kind !== "MERCHANT") return 0;
    let balance = Math.max(0, t.aiCreditUsd ?? 0);
    if (!t.aiStarterGrantedAt && (await startsWithCredit(tenantId)) && (await grantStarterCredit(tenantId))) balance += STARTER_CREDIT_USD;
    return balance;
  } catch {
    return 0;
  }
}

/** Whether a workspace without a starter yet is still given one: only the old kind (existing, or the trial cannot be read). */
async function startsWithCredit(tenantId: string): Promise<boolean> {
  const state = await trialOf(tenantId);
  return state.kind === "off" || state.kind === "legacy";
}

/** What `costUsd` of AI is charged to the balance: cost plus the top-up margin. */
export const creditCharge = (costUsd: number): number => costUsd * (1 + TOPUP_MARGIN);

/** Takes `usd` off the balance, stopping at zero (never negative). */
export async function spendCredit(tenantId: string, usd: number): Promise<void> {
  if (!(usd > 0)) return;
  try {
    await db.$executeRaw`UPDATE "Tenant" SET "aiCreditUsd" = GREATEST(0, COALESCE("aiCreditUsd", 0) - ${usd}::double precision) WHERE "id" = ${tenantId} AND COALESCE("aiCreditUsd", 0) > 0`;
  } catch {
    /* the call is already made; the allowance counter still has it */
  }
}
