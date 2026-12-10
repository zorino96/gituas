import { takeDaily } from "@/lib/ai/slots";
import { invalidateIfPending } from "@/lib/billing/wayl";
import { db } from "@/lib/db";
import { codeProblem, DESK_COMP_UNTIL, hashCode, looksLikeCode } from "./redeem-code";

export type RedeemResult = { ok: true; stores: number; already: boolean } | { ok: false; error: "invalid" | "rate" | "failed" };

/** Tries a person (and a workspace) may make a day: a code is long and random, but nobody should be able to guess at it. */
const TRIES_PER_DAY = 10;

/**
 * Redeems a code for a workspace: every store of a shop workspace goes to UNLIMITED (and stores connected later are born
 * UNLIMITED), a news desk goes to Enterprise paid up to 2099. A code that is revoked, expired, used up or unknown gives the
 * same answer, so a guess learns nothing. Redeeming the same code twice in one workspace changes nothing.
 */
export async function redeemCode(opts: { tenantId: string; userId: string; kind: string; raw: string }): Promise<RedeemResult> {
  const { tenantId, userId, kind, raw } = opts;
  let tries: number[];
  try {
    tries = await Promise.all([takeDaily(tenantId, "redeem_try", 1, TRIES_PER_DAY), takeDaily(userId, "redeem_try", 1, TRIES_PER_DAY)]);
  } catch (e) {
    // A database fault is "try again", not "wait until tomorrow".
    console.error("redeem counter failed", e instanceof Error ? e.name : e);
    return { ok: false, error: "failed" };
  }
  if (tries.some((n) => n < 1)) return { ok: false, error: "rate" };
  if (!looksLikeCode(raw)) return { ok: false, error: "invalid" };

  const codeHash = hashCode(raw);
  // Payment links cancelled by this redemption: stopped at Wayl too once the redemption is saved, so nobody can still pay them.
  let cancelled: string[] = [];
  try {
    const result = await db.$transaction(async (tx) => {
      const now = new Date();
      // One redemption at a time for a workspace: a second request at the same moment then sees the first one's row and answers "already".
      await tx.$queryRaw`SELECT 1 FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const code = await tx.redeemCode.findUnique({ where: { codeHash } });
      const again = code ? await tx.redemption.findUnique({ where: { codeId_tenantId: { codeId: code.id, tenantId } }, select: { id: true } }) : null;
      // A code that has since expired or been revoked gives nothing again (the daily sweep, endLapsedCodes, takes its plan away).
      if (code && again && !code.revokedAt && !(code.expiresAt && code.expiresAt.getTime() <= now.getTime())) {
        // Already redeemed here: say so, and make sure the plan is still in place.
        const stores = await grant(tx, tenantId, kind);
        return { ok: true as const, stores, already: true };
      }
      if (!code || codeProblem(code, now)) return { ok: false as const, error: "invalid" as const };
      // Take the place first, so two people redeeming the last use at the same moment cannot both get it.
      const taken = await tx.redeemCode.updateMany({ where: { id: code.id, revokedAt: null, uses: { lt: code.maxUses } }, data: { uses: { increment: 1 } } });
      if (taken.count !== 1) return { ok: false as const, error: "invalid" as const };
      await tx.redemption.create({ data: { codeId: code.id, tenantId, userId } });
      const stores = await grant(tx, tenantId, kind);
      // A payment link made before the code is no longer payable: it could not change the plan any more.
      if (kind !== "NEWS") {
        const open = await tx.invoice.findMany({ where: { tenantId, product: "SHOP", status: "PENDING" }, select: { id: true } });
        cancelled = open.map((r) => r.id);
        if (cancelled.length) await tx.invoice.updateMany({ where: { id: { in: cancelled }, status: "PENDING" }, data: { status: "CANCELLED" } });
      }
      await tx.auditLog.create({
        data: { tenantId, actor: "USER", action: "billing.test_code", reasoning: "Redeemed a test code: no limits on this workspace.", metadata: { codeId: code.id, stores } },
      });
      return { ok: true as const, stores, already: false };
    });
    // Best effort: a link Wayl cannot stop now is still caught if paid (confirmInvoice records it for a refund).
    for (const id of cancelled) await invalidateIfPending(id).catch(() => false);
    return result;
  } catch (e) {
    console.error("redeem failed", e instanceof Error ? e.message : e);
    return { ok: false, error: "failed" };
  }
}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

async function grant(tx: Tx, tenantId: string, kind: string): Promise<number> {
  if (kind === "NEWS") {
    await tx.tenant.update({ where: { id: tenantId }, data: { unlimited: true, plan: "ENTERPRISE", planPaidUntil: DESK_COMP_UNTIL } });
    return 0;
  }
  await tx.tenant.update({ where: { id: tenantId }, data: { unlimited: true } });
  const r = await tx.store.updateMany({ where: { tenantId }, data: { plan: "UNLIMITED", planPaidUntil: null } });
  return r.count;
}

/** Whether a workspace has redeemed a code (false when the column is not there yet, so Settings still opens). */
export async function isUnlimited(tenantId: string): Promise<boolean> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { unlimited: true } }).catch(() => null);
  return !!t?.unlimited;
}

/**
 * A code that still gives its plan: not revoked. A code's expiresAt is only the last day it can be REDEEMED (codeProblem): what it
 * granted stays (the owner's test workspaces keep UNLIMITED after the redeem window closed). Only revoking a code takes its plan back.
 */
const liveCode = () => ({ revokedAt: null });

/**
 * Daily: a shop workspace that got UNLIMITED from test codes, all of which have since been REVOKED, drops back the way a lapsed
 * plan does (its UNLIMITED stores go to FREE, and new shops are no longer born UNLIMITED). An expired code is not a revoked one:
 * its workspaces keep what it gave. A workspace still holding one unrevoked code keeps it; a workspace set to unlimited with no
 * redemption at all (by hand) is never touched. News desks are left alone here. Returns how many workspaces were downgraded.
 * One failing workspace does not stop the others.
 */
export async function endLapsedCodes(): Promise<number> {
  const ended = await db.redemption.findMany({
    where: { code: { revokedAt: { not: null } } },
    select: { tenantId: true },
  });
  const ids = [...new Set(ended.map((r) => r.tenantId))];
  if (!ids.length) return 0;
  const held = await db.tenant.findMany({ where: { id: { in: ids }, unlimited: true, kind: "MERCHANT" }, select: { id: true } });
  let n = 0;
  for (const { id } of held) {
    const done = await db
      .$transaction(async (tx) => {
        // The same lock redeemCode takes, so a code redeemed at this moment is seen.
        await tx.$queryRaw`SELECT 1 FROM "Tenant" WHERE "id" = ${id} FOR UPDATE`;
        if ((await tx.redemption.count({ where: { tenantId: id, code: liveCode() } })) > 0) return false;
        const t = await tx.tenant.updateMany({ where: { id, unlimited: true, kind: "MERCHANT" }, data: { unlimited: false } });
        if (t.count !== 1) return false;
        const stores = await tx.store.updateMany({ where: { tenantId: id, plan: "UNLIMITED" }, data: { plan: "FREE", planPaidUntil: null } });
        await tx.auditLog.create({
          data: { tenantId: id, actor: "SYSTEM", action: "billing.test_code_ended", reasoning: "Every test code of this workspace was revoked: back to the Free plan.", metadata: { stores: stores.count } },
        });
        return true;
      })
      .catch((e: unknown) => {
        console.error("[redeem] could not end a lapsed code:", e instanceof Error ? e.message.slice(0, 160) : "unknown error");
        return false;
      });
    if (done) n++;
  }
  return n;
}
