// "Newest and best" (نوێترین و گونجاوترین): the 14-day job that scans OpenRouter's model list and feeds the Auto router.
//
//   maybeRunNewestBest()  the self-gating call (the daily billing cron makes it): runs when the last run is 14 days old or older
//   runNewestBest(opts)   one run: fetch, plan (plan.ts), store, audit, tell the owner. { dry } = report only; { force } = ignore the gate
//   approveProposal(id)   the owner says yes to a proposal: it joins the catalog and takes its role
//   rejectProposal(id)    the owner says no
//   rollbackOverlay()     one call: the overlay is cleared, the app is on the static catalog again
//
// Safety: a failed or odd fetch, or a missing table, changes nothing. At most 5 changes are applied per run (plan.ts). Nothing is ever
// removed. Every change goes to AuditLog. Billing needs nothing: a catalog call is billed at OpenRouter's own usage cost, and the overlay
// carries real prices for the fallback (billed.ts reads the merged catalog).

import { AUTO_CHEAP, AUTO_STRONG, AUTO_VIDEO } from "../auto";
import { MODEL_CATALOG } from "../catalog";
import { DEFAULT_PICTURE_MODEL, setOverlay } from "../overlay-state";

import { fetchOpenRouterModels, type OrModel } from "./models";
import { notifyOwner } from "./notice";
import { applyProposal, plan, type RoleState } from "./plan";
import {
  auditNb,
  blockedIds,
  claimRun,
  clearOverlayRow,
  finishRun,
  lastRunAt,
  loadOverlayRow,
  proposalRows,
  releaseRun,
  RUN_EVERY_DAYS,
  saveBlocked,
  saveOverlayRow,
  saveProposal,
  type RunReport,
  type StoredProposal,
} from "./store";

const DAY = 86_400_000;
const GATE_SLACK_MS = 6 * 3_600_000;
/** An open proposal older than this is not approvable any more (its prices are old). */
const PROPOSAL_MAX_AGE_DAYS = 30;

export const staticRoles = (): RoleState => ({ cheap: [...AUTO_CHEAP], strong: AUTO_STRONG, video: AUTO_VIDEO, picture: process.env.OPENROUTER_IMAGE_MODEL?.trim() || DEFAULT_PICTURE_MODEL });

export type RunOutcome =
  | { status: "skipped"; reason: "not-due" | "already-ran"; lastRun: string | null; nextDue: string | null }
  | { status: "failed"; error: string }
  | { status: "dry" | "ran"; report: RunReport; notified?: { chat: boolean; push: boolean; email: boolean } };

export interface RunOptions {
  dry?: boolean;
  force?: boolean;
  now?: number;
  fetcher?: typeof fetch;
  /** Tests: skip telling the owner. */
  quiet?: boolean;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 160);

export async function runNewestBest(opts: RunOptions = {}): Promise<RunOutcome> {
  const now = opts.now ?? Date.now();
  if (!opts.force && !opts.dry) {
    const last = await lastRunAt().catch(() => null);
    // A few hours of slack: the daily call lands at the same clock time, but the last run's row was stamped some seconds into it, so an exact
    // 14 days would always miss by seconds and the job would drift to every 15 days.
    if (last && now - last.getTime() < RUN_EVERY_DAYS * DAY - GATE_SLACK_MS) {
      return { status: "skipped", reason: "not-due", lastRun: last.toISOString(), nextDue: new Date(last.getTime() + RUN_EVERY_DAYS * DAY).toISOString() };
    }
  }
  let list: OrModel[];
  try {
    list = await fetchOpenRouterModels(opts.fetcher);
  } catch (e) {
    console.warn("[newest-best] fetch failed, nothing changed:", msg(e));
    return { status: "failed", error: msg(e) };
  }
  let overlay;
  try {
    overlay = await loadOverlayRow();
  } catch (e) {
    console.warn("[newest-best] overlay not readable (table missing?), nothing changed:", msg(e));
    return { status: "failed", error: `overlay: ${msg(e)}` };
  }
  const known = await proposalRows().catch(() => new Map<string, StoredProposal>());
  // Ids the owner rolled back are never applied by themselves again.
  const blocked = await blockedIds().catch(() => new Set<string>());
  const result = plan({ list: blocked.size ? list.filter((m) => !blocked.has(m.id)) : list, base: MODEL_CATALOG, overlay, roles: staticRoles(), now });
  // A proposal the owner already decided on is not offered again.
  result.proposals = result.proposals.filter((p) => !known.get(p.id) || known.get(p.id)?.status === "open");
  if (process.env.OPENROUTER_IMAGE_MODEL?.trim() && result.applied.some((c) => c.slot === "picture")) result.skipped.push("OPENROUTER_IMAGE_MODEL is set in the environment: it wins over the picture role until removed");

  const at = new Date(now).toISOString();
  const report: RunReport = { at, dry: !!opts.dry, fetched: list.length, applied: result.applied, proposals: result.proposals, skipped: result.skipped, pictures: result.pictures, videos: result.videos };
  if (opts.dry) return { status: "dry", report };

  const key = opts.force ? at : at.slice(0, 10);
  if (!(await claimRun(key, report))) {
    // Forced runs have their own key; a scheduled one that finds today's row has lost a race to another instance.
    return { status: "skipped", reason: "already-ran", lastRun: at, nextDue: null };
  }
  try {
    if (result.applied.length) {
      await saveOverlayRow(result.overlay);
      setOverlay(result.overlay, now);
      // Every change that went live is on record the moment it is stored.
      for (const c of result.applied) await auditNb("newest_best.apply", c.detail, { kind: c.kind, slot: c.slot ?? null, id: c.id ?? null, from: c.from ?? null });
    }
    // A new proposal is stored; an open one is refreshed (fresh prices and date), so it never goes stale while it is still on offer.
    for (const p of result.proposals) {
      if (!known.has(p.id) || known.get(p.id)?.status === "open") await saveProposal({ status: "open", createdAt: at, proposal: p });
    }
    await finishRun(key, report);
  } catch (e) {
    // Nothing was kept: no claim either (the next daily call tries again), no "applied" audit rows, no owner notice of changes that did not happen.
    console.warn("[newest-best] store failed:", msg(e));
    await releaseRun(key);
    await auditNb("newest_best.store_failed", msg(e));
    return { status: "failed", error: `store: ${msg(e)}` };
  }
  await auditNb("newest_best.run", `${result.applied.length} applied, ${result.proposals.length} proposed of ${list.length} models`, { applied: result.applied.length, proposed: result.proposals.length, fetched: list.length });
  const notified = opts.quiet ? undefined : await notifyOwner(report);
  return { status: "ran", report, notified };
}

/** The gate: called by the daily billing cron. Runs at most once per 14 days, never throws. */
export async function maybeRunNewestBest(opts: RunOptions = {}): Promise<RunOutcome | null> {
  try {
    return await runNewestBest(opts);
  } catch (e) {
    console.warn("[newest-best] run failed:", msg(e));
    return null;
  }
}

export type DecideResult = { ok: true; applied: string } | { ok: false; error: "unknown" | "not-open" | "stale" | "store" };

/** The owner approves a proposal: its entry joins the catalog (minPlan of the model it replaces, never free) and the role moves. */
export async function approveProposal(id: string, now = Date.now()): Promise<DecideResult> {
  try {
    const rows = await proposalRows();
    const sp = rows.get(id);
    if (!sp) return { ok: false, error: "unknown" };
    if (sp.status !== "open") return { ok: false, error: "not-open" };
    if (now - Date.parse(sp.createdAt) > PROPOSAL_MAX_AGE_DAYS * DAY) return { ok: false, error: "stale" };
    const next = applyProposal(await loadOverlayRow(), sp.proposal, MODEL_CATALOG, staticRoles(), now);
    await saveOverlayRow(next);
    setOverlay(next, now);
    await saveProposal({ ...sp, status: "applied", decidedAt: new Date(now).toISOString() });
    await auditNb("newest_best.approve", `${sp.proposal.slot}: ${sp.proposal.modelId} (replaces ${sp.proposal.replaces})`, { id, slot: sp.proposal.slot, model: sp.proposal.modelId });
    return { ok: true, applied: `${sp.proposal.slot}:${sp.proposal.modelId}` };
  } catch (e) {
    console.warn("[newest-best] approve failed:", msg(e));
    return { ok: false, error: "store" };
  }
}

export async function rejectProposal(id: string, now = Date.now()): Promise<DecideResult> {
  try {
    const sp = (await proposalRows()).get(id);
    if (!sp) return { ok: false, error: "unknown" };
    if (sp.status !== "open") return { ok: false, error: "not-open" };
    await saveProposal({ ...sp, status: "rejected", decidedAt: new Date(now).toISOString() });
    await auditNb("newest_best.reject", `${sp.proposal.slot}: ${sp.proposal.modelId}`, { id });
    return { ok: true, applied: "rejected" };
  } catch {
    return { ok: false, error: "store" };
  }
}

/** One call back to the static catalog and the code's own roles. Returns whether it worked. */
export async function rollbackOverlay(now = Date.now()): Promise<boolean> {
  try {
    // What was live is remembered, so the next scheduled run does not simply put the same upgrades back.
    const blocked = await blockedIds().catch(() => new Set<string>());
    const o = await loadOverlayRow().catch(() => null);
    if (o) {
      for (const m of o.models) blocked.add(m.id);
      for (const v of [o.roles.strong, o.roles.video, o.roles.picture, ...(o.roles.cheap ?? [])]) if (v) blocked.add(v);
      if (blocked.size) await saveBlocked(blocked);
    }
    await clearOverlayRow();
    setOverlay(null, now);
    await auditNb("newest_best.rollback", "overlay cleared: static catalog and default roles again");
    return true;
  } catch (e) {
    console.warn("[newest-best] rollback failed:", msg(e));
    return false;
  }
}
