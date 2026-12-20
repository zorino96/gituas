// What one upload may be, shared by /api/app/upload (the browser app) and /api/mcp/upload (personal upload links), so the two
// can never drift: the types and size by plan, the files a day, and the extra rules for AI video reference files.
import { takeDaily, takeMonthly } from "@/lib/ai/slots";
import { DAY_FULL, MONTH_FULL } from "@/lib/upload-words";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { SHOP_LIMITS } from "@/lib/shop/plans";
import { planDef } from "@/lib/billing/catalog";
import { db } from "@/lib/db";
import { REF_LIMITS, refKind, refStoreOf } from "@/lib/advideo/ref-paths";
import { can, type Role } from "@/lib/workspace/roles";

export const UPLOAD_ALLOWED = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime"];
export const DOC_TYPES = ["application/pdf", "text/plain"];
export const DOC_MAX_BYTES = 12 * 1024 * 1024;
const MAX_BYTES = 250 * 1024 * 1024;
/** A paid workspace's file that goes straight from the device to storage (a presigned address, never through the server's memory). */
const DIRECT_MAX_BYTES = 1024 * 1024 * 1024;
/** What a workspace that pays nothing may put on our storage: fewer, smaller files (it only needs them for its own posts). */
const FREE_MAX_BYTES = 40 * 1024 * 1024;
const FILES_PER_DAY = { free: 20, paid: 100, unlimited: 2000 };
/** Gigabytes a month (owner 2026-12-17): nothing deletes a file, so without this one workspace could add about 750 GB a month for good.
 *  Free is also a workspace that pays for MCP alone. A test account (UNLIMITED) has no monthly space limit. */
export const UPLOAD_GB_PER_MONTH = { free: planDef("AI", "FREE").uploadGb ?? 0, paid: planDef("AI", "BASIC").uploadGb ?? 0 } as { readonly free: number; readonly paid: number };


/** Parent-directory steps, percent escapes and empty path segments ("//") are never part of a safe key. */
export const UNSAFE_PATH = /\.\.|%|\/\//;

/**
 * The types and size one upload to this path may have, after the checks of who may upload it. By default it counts the upload
 * against the day; `count: false` only reads the rule (to re-check a file that was already counted when its address was made).
 */
/**
 * Whether the workspace pays for anything: a shop plan above Free, a live Gituas AI plan, or a live MCP plan (owner, 2026-12-18: an MCP
 * subscriber gets the paid upload limits too). Never throws (an unreadable plan counts as Free).
 */
async function paysFor(tenantId: string, shopAi: number): Promise<boolean> {
  if (shopAi > SHOP_LIMITS.FREE.aiUsd) return true;
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { mcpPlan: true, mcpPaidUntil: true, gituasPlan: true, gituasPaidUntil: true } });
    const live = (d: Date | null | undefined) => !!d && d.getTime() > Date.now();
    return (!!t?.mcpPlan && live(t.mcpPaidUntil)) || (!!t?.gituasPlan && live(t.gituasPaidUntil));
  } catch {
    return false;
  }
}

export async function uploadRuleFor(
  ws: { id: string; kind: string; role: Role },
  pathname: string,
  o: { count?: boolean; direct?: boolean } = {},
): Promise<{ types: string[]; max: number }> {
  if (!pathname.startsWith(`merchant/${ws.id}/`) || UNSAFE_PATH.test(pathname)) throw new Error("Invalid path");
  // Every upload needs a role that can at least draft (a role that can only read must not fill the storage).
  if (!can(ws.role, "draft")) throw new Error("Not allowed");
  // Storage is not free and nothing deletes a file: a count a day and a size by plan, for every kind of upload.
  const shopAi = (await limitsOf(ws.id)).aiUsd;
  const paid = await paysFor(ws.id, shopAi);
  // A workspace with a test code (its shops are UNLIMITED) has a far higher number of files a day.
  const cap = shopAi >= SHOP_LIMITS.UNLIMITED.aiUsd ? FILES_PER_DAY.unlimited : paid ? FILES_PER_DAY.paid : FILES_PER_DAY.free;
  if (o.count !== false) {
    const today = await takeDaily(ws.id, "upload_day", 1, cap);
    if (today < 1) throw new Error(DAY_FULL);
  }
  // Reference pictures and clips for AI video ads end up inside ads that may be posted by themselves: only people who
  // can publish may add them, only to a store of this workspace, and each kind has its own types and size.
  if (pathname.startsWith(`merchant/${ws.id}/advideo-ref/`)) {
    const storeId = refStoreOf(pathname, ws.id);
    const kind = refKind(pathname);
    if (!storeId || !kind) throw new Error("Invalid path");
    if (!can(ws.role, "publish")) throw new Error("Not allowed");
    const store = await db.store.findFirst({ where: { id: storeId, tenantId: ws.id }, select: { id: true } });
    if (!store) throw new Error("Invalid path");
    return kind === "image"
      ? { types: ["image/jpeg", "image/png", "image/webp"], max: REF_LIMITS.imageBytes }
      : { types: ["video/mp4", "video/quicktime"], max: REF_LIMITS.videoBytes };
  }
  // Documents the chat reads (PDF, plain text): their own folder, small, never mixed with media a post could use.
  if (pathname.startsWith(`merchant/${ws.id}/chat-doc/`)) return { types: DOC_TYPES, max: DOC_MAX_BYTES };
  if (pathname.startsWith(`merchant/${ws.id}/chat-doc`)) throw new Error("Invalid path");
  // `direct`: the file goes from the device straight to storage (or is already there), so a paid workspace may send up to 1 GB.
  // Every way that holds the file in the server's memory stays at 250 MB.
  return { types: UPLOAD_ALLOWED, max: !paid ? FREE_MAX_BYTES : o.direct ? DIRECT_MAX_BYTES : MAX_BYTES };
}

/**
 * Takes `bytes` out of the workspace's upload space of this month, or throws MONTH_FULL. Called once for every file that is about to be
 * stored, after its type and size were checked. Counted in KB (the counter is a 32-bit number).
 */
export async function takeUploadSpace(tenantId: string, bytes: number): Promise<void> {
  const shopAi = (await limitsOf(tenantId)).aiUsd;
  if (shopAi >= SHOP_LIMITS.UNLIMITED.aiUsd) return;
  const gb = (await paysFor(tenantId, shopAi)) ? UPLOAD_GB_PER_MONTH.paid : UPLOAD_GB_PER_MONTH.free;
  if (!(await takeMonthly(tenantId, "upload_kb_month", gb * 1024 * 1024, Math.max(1, Math.ceil(bytes / 1024))))) throw new Error(MONTH_FULL);
}
