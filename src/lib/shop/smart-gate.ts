// Who may have an AI auto-reply written (ML-4). One decision, in one place: the Free trial (src/lib/billing/free-trial.ts) is
// what a NEW Free workspace gets for its AI replies; after it, only the AI auto-replies rest. Everything else a Free shop does
// (posting, insights, orders, the fixed templates, the rules, the assistant) never asks this question.
//
//   old      the rules as they were: a paid plan or a test account, an existing (legacy) workspace, or the trial cannot be read
//   trial    a new Free workspace whose trial is still running: the reply is counted against it and paid from its own fence
//   credit   the trial is over (or never started) but the workspace has a top-up balance: replies go on, paid from the balance
//   blocked  the trial is over (or never started) and there is no balance: no AI reply (the fixed templates answer)

import { accountsOfStore, claimTrial, trialOf, type TrialState } from "@/lib/billing/free-trial";
import { creditOf } from "@/lib/ai/credit";
import { db } from "@/lib/db";
import { SHOP_LIMITS, type StoredPlan } from "./plans";
import { capsOfStore, workspacePlan } from "./tenant-plans";

export type SmartGateKind = "old" | "trial" | "credit" | "blocked";

export interface SmartGate {
  kind: SmartGateKind;
  state: TrialState;
}

/** A workspace that pays for anything (a shop plan, a Gituas AI plan, the launch week of Pro) or is a test account: the Free trial is not for it. */
export async function workspacePays(tenantId: string): Promise<boolean> {
  return (await workspacePlan(tenantId)).paid;
}

/** `claim: false` only reads: for asking why there is no reply (./smart-room.ts), which a page does too. */
export async function smartGate(store: StoredPlan & { id: string; tenantId: string }, opts: { claim?: boolean } = {}): Promise<SmartGate> {
  const caps = await capsOfStore(store);
  // A paid shop plan, a paid Gituas AI plan (or the launch week of Pro) or a test account has more than the Free plan's replies.
  // A workspace that pays for anything keeps the old rules for all its shops.
  if (caps.smartPerMonth > SHOP_LIMITS.FREE.smartPerMonth || (await workspacePays(store.tenantId))) return { kind: "old", state: { kind: "off" } };

  let state = await trialOf(store.tenantId);
  if (state.kind === "none" && state.reason === "waiting") {
    // A new workspace whose account was connected but whose claim did not go through (a database hiccup): try once more.
    const s = await db.store.findUnique({ where: { id: store.id }, select: { fbPageId: true, igUserId: true, waPhoneNumberId: true, tgBotId: true } }).catch(() => null);
    if (s && accountsOfStore(s).length) {
      // The next reply claims the trial before it decides, so nothing is refused yet.
      if (opts.claim === false) return { kind: "trial", state };
      await claimTrial(store.tenantId, accountsOfStore(s));
      state = await trialOf(store.tenantId);
    }
  }
  if (state.kind === "off" || state.kind === "legacy") return { kind: "old", state };
  if (state.kind === "active") return { kind: "trial", state };
  return { kind: (await creditOf(store.tenantId)) > 0 ? "credit" : "blocked", state };
}
