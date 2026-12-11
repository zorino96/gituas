// The database side of "Newest and best": the ModelOverlay table (one overlay row, one row per run, one per proposal) and the
// owner's tenant (the OLDEST tenant, the same convention as src/lib/ops-log.ts) that AuditLog rows and the report thread hang on.

import { db } from "@/lib/db";
import { emptyOverlay, sanitizeOverlay, sanitizePictureMakers, type Overlay, type PictureMaker } from "../overlay-state";

import type { Change, Option, Proposal } from "./plan";

/** The job runs when the last run is at least this old. */
export const RUN_EVERY_DAYS = 14;
export const OVERLAY_KEY = "overlay";

export interface RunReport {
  at: string;
  dry?: boolean;
  /** How many models OpenRouter listed. */
  fetched: number;
  applied: Change[];
  proposals: Proposal[];
  skipped: string[];
  pictures: Option[];
  videos: Option[];
  note?: string;
}

export type ProposalStatus = "open" | "applied" | "rejected";
export interface StoredProposal {
  status: ProposalStatus;
  createdAt: string;
  decidedAt?: string;
  proposal: Proposal;
}

export async function loadOverlayRow(): Promise<Overlay> {
  const row = await db.modelOverlay.findUnique({ where: { key: OVERLAY_KEY } });
  return row ? sanitizeOverlay(row.data) : emptyOverlay();
}

export async function saveOverlayRow(o: Overlay): Promise<void> {
  const data = o as unknown as object;
  await db.modelOverlay.upsert({ where: { key: OVERLAY_KEY }, create: { key: OVERLAY_KEY, kind: "overlay", data }, update: { data } });
}

/** The picture makers (with their price per picture) of the last real scan report: what the chat offers when a picture is asked for. Empty when there is none. */
export async function loadLastPictureMakers(): Promise<PictureMaker[]> {
  const row = await db.modelOverlay.findFirst({ where: { kind: "run" }, orderBy: { createdAt: "desc" }, select: { data: true } });
  return sanitizePictureMakers((row?.data as { pictures?: unknown } | null)?.pictures);
}

/** One call back to the static catalog: the overlay row goes away (runs and proposals stay as history). */
export async function clearOverlayRow(): Promise<void> {
  await db.modelOverlay.deleteMany({ where: { key: OVERLAY_KEY } });
}

/** When the last real run happened (dry runs leave no row), or null. */
export async function lastRunAt(): Promise<Date | null> {
  const row = await db.modelOverlay.findFirst({ where: { kind: "run" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return row?.createdAt ?? null;
}

/** Claims a run by creating its row; false when that key exists (another instance, or the same day, ran first). */
export async function claimRun(key: string, report: RunReport): Promise<boolean> {
  try {
    await db.modelOverlay.create({ data: { key: `run:${key}`, kind: "run", data: report as unknown as object } });
    return true;
  } catch {
    return false;
  }
}

/** A run whose results could not be stored gives its claim back, so the next daily call tries again instead of waiting 14 days. */
export async function releaseRun(key: string): Promise<void> {
  await db.modelOverlay.deleteMany({ where: { key: `run:${key}` } }).catch(() => undefined);
}

const BLOCKED_KEY = "rollback";
/** Model ids an owner rolled back: the job never auto-applies them again (a proposal the owner approves by hand still works). */
export async function blockedIds(): Promise<Set<string>> {
  const row = await db.modelOverlay.findUnique({ where: { key: BLOCKED_KEY } });
  const ids = (row?.data as { ids?: unknown } | null)?.ids;
  return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
}
export async function saveBlocked(ids: Set<string>): Promise<void> {
  const data = { ids: [...ids].slice(0, 500) } as object;
  await db.modelOverlay.upsert({ where: { key: BLOCKED_KEY }, create: { key: BLOCKED_KEY, kind: "rollback", data }, update: { data } });
}

export async function finishRun(key: string, report: RunReport): Promise<void> {
  await db.modelOverlay.update({ where: { key: `run:${key}` }, data: { data: report as unknown as object } });
}

export async function proposalRows(): Promise<Map<string, StoredProposal>> {
  const rows = await db.modelOverlay.findMany({ where: { kind: "proposal" }, orderBy: { createdAt: "desc" }, take: 200 });
  const out = new Map<string, StoredProposal>();
  for (const r of rows) {
    const d = r.data as unknown as StoredProposal | null;
    if (d?.proposal?.id) out.set(d.proposal.id, d);
  }
  return out;
}

export async function saveProposal(sp: StoredProposal): Promise<void> {
  const key = `proposal:${sp.proposal.id}`;
  const data = sp as unknown as object;
  await db.modelOverlay.upsert({ where: { key }, create: { key, kind: "proposal", data }, update: { data } });
}

/** The owner's workspace: the oldest tenant. null when there is none (the job then writes no audit rows and tells nobody). */
export async function ownerTenantId(): Promise<string | null> {
  const t = await db.tenant.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
  return t?.id ?? null;
}

/** An AuditLog row on the owner's tenant. Never throws. */
export async function auditNb(action: string, reasoning: string, metadata?: Record<string, unknown>): Promise<void> {
  try {
    const tenantId = await ownerTenantId();
    if (!tenantId) return;
    await db.auditLog.create({ data: { tenantId, actor: "SYSTEM", action, reasoning: reasoning.slice(0, 500), metadata: metadata as object | undefined } });
  } catch {
    /* an audit row must never break the job */
  }
}
