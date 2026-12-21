// The result-based Free trial of a shop workspace (ML-4). A new workspace is not given a pile of dollars: it is given
// a trial measured in results, the first TRIAL.orders orders Gituas opens for it or the first TRIAL.replies AI replies it
// writes, whichever comes first. After that only the AI auto-replies rest; posting, insights, orders, the fixed templates,
// the rules and the assistant all keep working (src/lib/shop/smart-gate.ts is the one place that decides).
//
// Who has it: a workspace created after this change, once its first Page / Instagram account / WhatsApp number is connected
// AND no other workspace ever claimed that account (PlatformAccountLedger survives a disconnect). Existing workspaces are
// "legacy": they keep the one-time starter credit and the old Free limits, untouched. Paid plans are never affected.
//
// Every read here fails soft to `off` (for example the two tables are not in the database yet): `off` means "the old rules",
// so a missing table or a database hiccup can never take anything away from anyone.
//
// Orders are not counted in a column: they are read from the Order table (the ones Gituas opened from a comment or a chat,
// not the ones typed by hand), so nothing can count one twice and an owner's edits cannot move the number.

import { db } from "@/lib/db";
import { telegramEnabled } from "@/lib/telegram/flag";
import { TRIAL, TRIAL_AI_CEILING_MICRO } from "./trial-limits";

export { TRIAL, TRIAL_AI_CEILING_MICRO };

export type LedgerPlatform = "FB_PAGE" | "IG_USER" | "WA_NUMBER" | "TG_BOT";
export interface TrialAccount {
  platform: LedgerPlatform;
  externalId: string;
}

export type TrialState =
  /** The trial does not apply or cannot be read: the old rules stand (a test account, or the tables are missing). */
  | { kind: "off" }
  /** A workspace that existed before the trial: keeps the starter credit and the old Free limits. */
  | { kind: "legacy" }
  /** A new workspace with no trial: nothing connected yet ("waiting") or its account was already used ("denied"). */
  | { kind: "none"; reason: "waiting" | "denied" }
  | { kind: "active"; orders: number; replies: number }
  | { kind: "used"; orders: number; replies: number; by: "orders" | "replies" };

export interface TrialRow {
  legacy: boolean;
  startedAt: Date | null;
  deniedAt: Date | null;
  endedAt: Date | null;
  endedBy: string | null;
  replies: number;
}

const OFF: TrialState = { kind: "off" };

/** The state from the stored row and the number of orders opened since the trial began. Pure. */
export function trialPhase(row: TrialRow, ordersSince: number): TrialState {
  if (row.legacy) return { kind: "legacy" };
  if (!row.startedAt) return { kind: "none", reason: row.deniedAt ? "denied" : "waiting" };
  const orders = Math.min(Math.max(0, ordersSince), TRIAL.orders);
  const replies = Math.min(Math.max(0, row.replies), TRIAL.replies);
  if (row.endedAt) return { kind: "used", orders, replies, by: row.endedBy === "replies" ? "replies" : "orders" };
  if (orders >= TRIAL.orders) return { kind: "used", orders, replies, by: "orders" };
  if (replies >= TRIAL.replies) return { kind: "used", orders, replies, by: "replies" };
  return { kind: "active", orders, replies };
}

/** Orders Gituas opened from comments and chats since `since` (typed-in orders are not results of the AI). */
async function ordersSince(tenantId: string, since: Date): Promise<number> {
  return db.order.count({ where: { tenantId, source: { in: ["DM", "COMMENT"] }, createdAt: { gte: since } } });
}

async function markEnded(tenantId: string, by: "orders" | "replies"): Promise<void> {
  await db.tenantTrial.updateMany({ where: { tenantId, endedAt: null }, data: { endedAt: new Date(), endedBy: by } });
}

/** Where this workspace stands. Never throws: any failure reads as `off` (the old rules). */
export async function trialOf(tenantId: string): Promise<TrialState> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { kind: true, unlimited: true, aiStarterGrantedAt: true } });
    if (!t || t.kind !== "MERCHANT" || t.unlimited) return OFF;
    const row = await db.tenantTrial.findUnique({ where: { tenantId } });
    // No row: either created after the change and not connected yet, or (a safety net) it already had its starter credit.
    if (!row) return t.aiStarterGrantedAt ? { kind: "legacy" } : { kind: "none", reason: "waiting" };
    // A trial that ended on its orders has nothing left to count; every other running or ended one reads the orders it opened.
    const known = row.endedAt && row.endedBy === "orders" ? TRIAL.orders : null;
    const state = trialPhase(row, known ?? (!row.legacy && row.startedAt ? await ordersSince(tenantId, row.startedAt) : 0));
    if (state.kind === "used" && !row.endedAt) await markEnded(tenantId, state.by).catch(() => {});
    return state;
  } catch {
    return OFF;
  }
}

export type ClaimResult = "claimed" | "kept" | "denied" | "legacy" | "off";

/**
 * Who connected the accounts: the signed-in Gituas user, and the platform person behind the token ("meta:<app-scoped user id>"
 * for a Facebook connect, "waba:<id>" for WhatsApp). Either may be missing; a missing one never blocks anyone.
 */
export interface TrialClaimant {
  userId?: string | null;
  personId?: string | null;
}

/** True when this person (by Gituas user or platform person) already started a Free trial in another workspace. */
async function personHadTrial(tenantId: string, userIds: (string | null | undefined)[], personIds: (string | null | undefined)[]): Promise<boolean> {
  const users = [...new Set(userIds.filter((x): x is string => !!x))];
  const persons = [...new Set(personIds.filter((x): x is string => !!x))];
  const or = [...users.map((claimUserId) => ({ claimUserId })), ...persons.map((claimPersonId) => ({ claimPersonId }))];
  if (!or.length) return false;
  const n = await db.tenantTrial.count({ where: { tenantId: { not: tenantId }, legacy: false, startedAt: { not: null }, OR: or } });
  return n > 0;
}

/**
 * Called when accounts are connected to a shop workspace (and again, as a self-heal, when a shop with no trial answers its
 * first buyer). Writes every account into the ledger and starts the trial when the workspace is new and none of its
 * accounts was already claimed by another workspace AND the person who connects them (`who`) has not started a trial in
 * another workspace. Only the trial is refused: the store still connects and works on the Free plan rules, and paying is never
 * blocked. The claim is a conditional update, so a race still gives it once per workspace. Never throws.
 */
export async function claimTrial(tenantId: string, accounts: TrialAccount[], who: TrialClaimant = {}): Promise<ClaimResult> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { kind: true, unlimited: true, aiStarterGrantedAt: true } });
    if (!t || t.kind !== "MERCHANT" || t.unlimited) return "off";
    await db.tenantTrial.createMany({ data: [{ tenantId, legacy: !!t.aiStarterGrantedAt }], skipDuplicates: true });
    const row = await db.tenantTrial.findUnique({ where: { tenantId } });
    if (!row) return "off";

    // Who connected is written once per workspace (the first known person stays); a later call without it (the self-heal of
    // smart-gate) uses what was written.
    const userId = row.claimUserId ?? who.userId ?? null;
    const personId = row.claimPersonId ?? who.personId ?? null;
    if (!row.legacy && (userId !== (row.claimUserId ?? null) || personId !== (row.claimPersonId ?? null))) {
      await db.tenantTrial.updateMany({ where: { tenantId }, data: { claimUserId: userId, claimPersonId: personId } });
    }

    // The ledger first: each account is written once (never deleted) and given to the first workspace that claims it.
    let foreign = false;
    for (const a of accounts) {
      if (!a.externalId) continue;
      await db.platformAccountLedger.createMany({ data: [{ platform: a.platform, externalId: a.externalId, firstTenantId: tenantId }], skipDuplicates: true });
      const mine = await db.platformAccountLedger.updateMany({
        where: { platform: a.platform, externalId: a.externalId, OR: [{ trialClaimedByTenantId: null }, { trialClaimedByTenantId: tenantId }] },
        data: { trialClaimedByTenantId: tenantId },
      });
      if (mine.count === 0) foreign = true;
    }

    if (row.legacy) return "legacy";
    if (row.startedAt) return "kept";
    if (row.deniedAt) return "denied";
    if (foreign) {
      await db.tenantTrial.updateMany({ where: { tenantId, startedAt: null, legacy: false }, data: { deniedAt: new Date() } });
      return "denied";
    }
    if (!accounts.some((a) => a.externalId)) return "kept";
    // One person, one trial: the same Gituas user or platform person (the one written here, or the one connecting now) already
    // started one in another workspace.
    if (await personHadTrial(tenantId, [userId, who.userId], [personId, who.personId])) {
      await db.tenantTrial.updateMany({ where: { tenantId, startedAt: null, legacy: false }, data: { deniedAt: new Date() } });
      return "denied";
    }
    const started = await db.tenantTrial.updateMany({ where: { tenantId, startedAt: null, deniedAt: null, legacy: false }, data: { startedAt: new Date() } });
    return started.count > 0 ? "claimed" : "kept";
  } catch {
    return "off";
  }
}

/** The accounts a store holds now, in ledger form. */
export function accountsOfStore(s: { fbPageId?: string | null; igUserId?: string | null; waPhoneNumberId?: string | null; tgBotId?: string | null }): TrialAccount[] {
  const out: TrialAccount[] = [];
  if (s.fbPageId) out.push({ platform: "FB_PAGE", externalId: s.fbPageId });
  if (s.igUserId) out.push({ platform: "IG_USER", externalId: s.igUserId });
  if (s.waPhoneNumberId) out.push({ platform: "WA_NUMBER", externalId: s.waPhoneNumberId });
  // A shop with only a Telegram bot is a connected shop too (the bot id is the account).
  if (s.tgBotId && telegramEnabled()) out.push({ platform: "TG_BOT", externalId: s.tgBotId });
  return out;
}

/** Takes one AI reply off the trial, atomically: true while fewer than TRIAL.replies have been given. Never throws. */
export async function reserveTrialReply(tenantId: string): Promise<boolean> {
  try {
    const r = await db.tenantTrial.updateMany({
      where: { tenantId, legacy: false, startedAt: { not: null }, endedAt: null, replies: { lt: TRIAL.replies } },
      data: { replies: { increment: 1 } },
    });
    return r.count > 0;
  } catch {
    return false;
  }
}

/** Gives a reserved reply back (the model failed or the guard refused the text: nothing was sent). */
export async function releaseTrialReply(tenantId: string): Promise<void> {
  try {
    await db.tenantTrial.updateMany({ where: { tenantId, replies: { gt: 0 } }, data: { replies: { decrement: 1 } } });
    // A trial that had just been closed by its last reply is open again.
    await db.tenantTrial.updateMany({ where: { tenantId, endedBy: "replies" }, data: { endedAt: null, endedBy: null } });
  } catch {
    /* the trial is one reply short at worst */
  }
}

/** What the trial's AI has cost so far, in micro-dollars (0 when it cannot be read: a counting fault must not stop a reply). */
export async function trialSpentMicro(tenantId: string): Promise<number> {
  try {
    const r = await db.tenantTrial.findUnique({ where: { tenantId }, select: { aiMicro: true } });
    return r?.aiMicro ?? 0;
  } catch {
    return 0;
  }
}

/** Adds a call's cost to the trial's own AI spend (not to the monthly allowance). */
export async function addTrialSpend(tenantId: string, micro: number): Promise<void> {
  if (!(micro > 0)) return;
  await db.tenantTrial.updateMany({ where: { tenantId }, data: { aiMicro: { increment: Math.ceil(micro) } } });
}
