// Why no AI reply can be written for a shop right now, although its owner switched AI replies on. The same refusals smartTry
// (./smart-glue.ts) makes before it writes, so a message that got no answer can give its true reason, and the owner can be told.

import { creditOf } from "@/lib/ai/credit";
import { aiFor, trialAiFor } from "@/lib/ai/for-store";
import { chooseTier } from "@/lib/ai/meter";
import { db } from "@/lib/db";
import { SHOP_LIMITS, type StoredPlan } from "./plans";
import { smartUsed } from "./quota";
import { smartGate } from "./smart-gate";
import { capsOfStore } from "./tenant-plans";

export type Shortage = "trial_over" | "count" | "allowance";

/**
 * The monthly count of the older rules is used up and nothing lifts it. A top-up balance lifts the count of a plan that costs money.
 * The Free plan's count is lifted only for a workspace that BOUGHT credit: the starter credit and the welcome gift do not lift it.
 */
export async function countUsedUp(store: StoredPlan & { id: string; tenantId: string }): Promise<boolean> {
  const used = await smartUsed(store.id);
  const cap = (await capsOfStore(store)).smartPerMonth;
  if (used < cap) return false;
  if (!((await creditOf(store.tenantId)) > 0)) return true;
  return cap <= SHOP_LIMITS.FREE.smartPerMonth && !(await boughtCredit(store.tenantId));
}

/** A top-up that was paid with real money. A failing read says no: the count stands. */
async function boughtCredit(tenantId: string): Promise<boolean> {
  try {
    return !!(await db.invoice.findFirst({ where: { tenantId, status: "PAID", env: "live", product: "CREDITS" }, select: { id: true } }));
  } catch {
    return false;
  }
}

/**
 * What stops the shop's AI replies now, or null: nothing does, or the owner did not switch them on. It only reads (no trial is
 * claimed: it is also asked when a page is opened), and a failing read gives null, so nobody is told of a shortage on a guess.
 */
export async function smartShortage(store: StoredPlan & { id: string; tenantId: string; aiReplies: boolean }): Promise<Shortage | null> {
  if (!store.aiReplies) return null;
  try {
    const gate = await smartGate(store, { claim: false });
    if (gate.kind === "blocked") return "trial_over";
    if (gate.kind === "old" && (await countUsedUp(store))) return "count";
    const { meter } = gate.kind === "trial" ? trialAiFor(store) : aiFor(store);
    return (await chooseTier(meter, "haiku")) ? null : "allowance";
  } catch {
    return null;
  }
}
