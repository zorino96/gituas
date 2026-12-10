// What one upload may be, shared by /api/app/upload (the browser app) and /api/mcp/upload (personal upload links), so the two
// can never drift: the types and size by plan, the files a day, and the extra rules for AI video reference files.
import { takeDaily } from "@/lib/ai/slots";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { SHOP_LIMITS } from "@/lib/shop/plans";
import { db } from "@/lib/db";
import { REF_LIMITS, refKind, refStoreOf } from "@/lib/advideo/ref-paths";
import { can, type Role } from "@/lib/newsroom/roles";

export const UPLOAD_ALLOWED = ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime"];
export const DOC_TYPES = ["application/pdf", "text/plain"];
export const DOC_MAX_BYTES = 12 * 1024 * 1024;
const MAX_BYTES = 250 * 1024 * 1024;
/** What a workspace that pays nothing may put on our storage: fewer, smaller files (it only needs them for its own posts). */
const FREE_MAX_BYTES = 40 * 1024 * 1024;
const FILES_PER_DAY = { free: 20, paid: 100, unlimited: 2000 };

/** A newsroom desk with a plan that is running (not a trial, not frozen). */
async function newsDeskPays(tenantId: string): Promise<boolean> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { planPaidUntil: true } });
  return !!t?.planPaidUntil && t.planPaidUntil.getTime() > Date.now();
}

/** Parent-directory steps, percent escapes and empty path segments ("//") are never part of a safe key. */
export const UNSAFE_PATH = /\.\.|%|\/\//;

/**
 * The types and size one upload to this path may have, after the checks of who may upload it. By default it counts the upload
 * against the day; `count: false` only reads the rule (to re-check a file that was already counted when its address was made).
 */
export async function uploadRuleFor(
  ws: { id: string; kind: string; role: Role },
  pathname: string,
  o: { count?: boolean } = {},
): Promise<{ types: string[]; max: number }> {
  if (!pathname.startsWith(`merchant/${ws.id}/`) || UNSAFE_PATH.test(pathname)) throw new Error("Invalid path");
  // Every upload needs a role that can at least draft (a role that can only read must not fill the storage).
  if (!can(ws.role, "draft")) throw new Error("Not allowed");
  // Storage is not free and nothing deletes a file: a count a day and a size by plan, for every kind of upload.
  const shopAi = ws.kind === "MERCHANT" ? (await limitsOf(ws.id)).aiUsd : 0;
  const paid = ws.kind === "MERCHANT" ? shopAi > SHOP_LIMITS.FREE.aiUsd : await newsDeskPays(ws.id);
  // A workspace with a test code (its shops are UNLIMITED) has a far higher number of files a day.
  const cap = shopAi >= SHOP_LIMITS.UNLIMITED.aiUsd ? FILES_PER_DAY.unlimited : paid ? FILES_PER_DAY.paid : FILES_PER_DAY.free;
  if (o.count !== false) {
    const today = await takeDaily(ws.id, "upload_day", 1, cap);
    if (today < 1) throw new Error("Too many uploads today");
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
  return { types: UPLOAD_ALLOWED, max: paid ? MAX_BYTES : FREE_MAX_BYTES };
}
