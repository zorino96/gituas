// POST /api/mcp/upload: the two steps behind a personal upload link (E9's /mcp-link/upload page calls them).
//   { t, step: "presign", contentType, size } -> { uploadUrl, pathname }   one file straight from the browser to storage (R2)
//   { t, step: "complete" }                    -> { mediaId }               the link is used up and the file gets a media id
// The link (15 min, single use) is the only credential: no cookies are read. The types, size and files a day are the ones of
// /api/app/upload (shared in src/lib/upload-rules.ts). The file never passes through here or through the AI app.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { consumeLink, peekLink, setLinkPayload, type LinkInfo } from "@/lib/mcp/links";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { can, type Role } from "@/lib/workspace/roles";
import { head, presignPut, publicUrl, withRandomSuffix } from "@/lib/storage";
import { takeUploadSpace, uploadRuleFor } from "@/lib/upload-rules";
import { DAY_FULL, MONTH_FULL } from "@/lib/upload-words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KIND_TYPES = { image: ["image/jpeg", "image/png", "image/webp"], video: ["video/mp4", "video/quicktime"] } as const;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov" };
const NO_STORE = { "cache-control": "no-store" };

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: NO_STORE });
const WHY: Record<string, [string, number]> = {
  invalid: ["This link is not valid.", 400],
  expired: ["This link has expired. Ask your AI app for a new one.", 410],
  used: ["This link was already used. Ask your AI app for a new one.", 410],
  wrong_user: ["This link is not valid.", 400],
};

/** The person's workspace and role, only for a shop where they may publish. */
async function workspaceOf(link: LinkInfo): Promise<{ id: string; kind: string; role: Role } | null> {
  const m = await db.membership.findFirst({ where: { userId: link.userId, tenantId: link.tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
  return m && m.tenant.kind === "MERCHANT" && can(m.role, "publish") ? { id: link.tenantId, kind: "MERCHANT", role: m.role } : null;
}

export async function POST(req: Request): Promise<NextResponse> {
  if (!mcpEnabled()) return fail("Not found", 404);
  let body: { t?: unknown; step?: unknown; contentType?: unknown; size?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return fail("Invalid request");
  }
  try {
    const seen = await peekLink(body.t, "upload");
    if (!seen.ok) {
      const [msg, status] = WHY[seen.reason];
      return fail(msg, status);
    }
    const link = seen.link;
    if (!mcpTenantAllowed(link.tenantId)) return fail("Not found", 404);
    const ws = await workspaceOf(link);
    if (!ws) return fail("Not allowed", 403);
    const kind = link.payload.kind === "video" ? "video" : "image";

    if (body.step === "presign") {
      const contentType = typeof body.contentType === "string" ? body.contentType : "";
      const size = typeof body.size === "number" && Number.isInteger(body.size) && body.size > 0 ? body.size : 0;
      if (!size) return fail("Invalid request");
      if (!(KIND_TYPES[kind] as readonly string[]).includes(contentType)) return fail("File type not allowed");
      const key = withRandomSuffix(`merchant/${ws.id}/mcp/${kind}.${EXT[contentType]}`);
      const rule = await uploadRuleFor(ws, key);
      if (!rule.types.includes(contentType)) return fail("File type not allowed");
      if (size > rule.max) return fail("File too large");
      await takeUploadSpace(ws.id, size);
      const uploadUrl = await presignPut(key, contentType, { size, expiresSec: 900 });
      // The link now remembers the one file it may turn into a media id.
      await setLinkPayload(link.id, { kind, pathname: key, contentType, size });
      return NextResponse.json({ uploadUrl, pathname: key }, { headers: NO_STORE });
    }

    if (body.step === "complete") {
      const pathname = typeof link.payload.pathname === "string" ? link.payload.pathname : "";
      if (!pathname || !pathname.startsWith(`merchant/${ws.id}/mcp/`)) return fail("Choose a file first.");
      // The file must really be there, with the type and size that were checked, before the link is used up.
      const stored = await head(pathname).catch(() => null);
      const rule = await uploadRuleFor(ws, pathname, { count: false });
      if (!stored || stored.size !== link.payload.size || stored.contentType !== link.payload.contentType || stored.size > rule.max) {
        return fail("The file did not arrive. Try again.");
      }
      const used = await consumeLink(body.t, "upload", { userId: link.userId, tenantId: link.tenantId });
      if (!used.ok) {
        const [msg, status] = WHY[used.reason];
        return fail(msg, status);
      }
      const media = await db.mcpMedia.create({
        data: { tenantId: ws.id, userId: link.userId, url: publicUrl(pathname), pathname, kind },
        select: { id: true },
      });
      return NextResponse.json({ mediaId: media.id, kind }, { headers: NO_STORE });
    }
    return fail("Invalid request");
  } catch (err) {
    // The messages of the shared rules are plain sentences; anything else stays inside.
    const m = err instanceof Error ? err.message : "";
    return fail([DAY_FULL, MONTH_FULL, "File too large", "File type not allowed", "Not allowed"].includes(m) ? m : "Upload refused");
  }
}
