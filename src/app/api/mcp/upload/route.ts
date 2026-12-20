// POST /api/mcp/upload: the two steps behind a personal upload link (E9's /mcp-link/upload page calls them).
//   { t, step: "presign", contentType, size } -> { uploadUrl, pathname }   one file straight from the browser to storage (R2)
//   { t, step: "complete" }                    -> { mediaId }               the link is used up and the file gets a media id
//   { t, step: "fetch", url }                  -> { mediaId, kind }         ChatGPT's file library: the box hands over the file's temporary address, it is fetched here
// The link (15 min, single use) is the only credential: no cookies are read. The types, size and files a day are the ones of
// /api/app/upload (shared in src/lib/upload-rules.ts). On these two steps the file never passes through here or through the AI app.
// PUT /api/mcp/upload?t=... (the upload box inside an AI app's chat) is the one way the bytes come through here: see PUT below.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { consumeLink, peekLink, setLinkPayload, type LinkInfo } from "@/lib/mcp/links";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { can, type Role } from "@/lib/workspace/roles";
import { del, head, presignPut, publicUrl, put, withRandomSuffix } from "@/lib/storage";
import { bytesOf } from "@/lib/mcp/claude-files";
import { download, FileProblem, MAX_CHAT_FILE_BYTES, plainReason, readyFile } from "@/lib/mcp/tools/chat-files";
import { takeUploadSpace, uploadRuleFor } from "@/lib/upload-rules";
import { DAY_FULL, MONTH_FULL } from "@/lib/upload-words";
import { nodeTransport, WebReadError } from "@/lib/web/read-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KIND_TYPES = { image: ["image/jpeg", "image/png", "image/webp"], video: ["video/mp4", "video/quicktime"] } as const;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov" };

// The upload box inside an AI app's chat (src/lib/mcp/upload-app.ts) runs on the app's own sandbox origin, so these answers may be read
// from any origin. No cookie is ever read here: the link's token is the only credential, as on the upload page.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, PUT, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "600" };
const NO_STORE = { "cache-control": "no-store", ...CORS };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: NO_STORE });
/** The whole fetch of a file from ChatGPT's library, as add_chat_files allows it. */
const FETCH_MS = 50_000;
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
  let body: { t?: unknown; step?: unknown; contentType?: unknown; size?: unknown; url?: unknown };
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
      const rule = await uploadRuleFor(ws, key, { direct: true });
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
      const rule = await uploadRuleFor(ws, pathname, { count: false, direct: true });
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
    if (body.step === "fetch") {
      // The same guarded steps as add_chat_files: the address must be a public https one (checkUrl at every hop), the file is read from its own
      // bytes, the plan's size and day rules apply. The link is used up only once the file is stored, so a failure can be tried again.
      const url = typeof body.url === "string" ? body.url : "";
      if (!url || url.length > 8000) return fail("Invalid request");
      const got = await download(url, { transport: nodeTransport, now: Date.now }, Date.now() + FETCH_MS);
      const ready = await readyFile(got);
      if (ready.kind !== kind) return fail("File type not allowed");
      const key = withRandomSuffix(`merchant/${ws.id}/mcp/${ready.kind}.${ready.ext}`);
      const rule = await uploadRuleFor(ws, key);
      if (ready.body.length > rule.max) return fail("File too large");
      await takeUploadSpace(ws.id, ready.body.length);
      const stored = await put(key, ready.body, { contentType: ready.type });
      const used = await consumeLink(body.t, "upload", { userId: link.userId, tenantId: link.tenantId });
      if (!used.ok) {
        await del(key).catch(() => undefined);
        const [msg, status] = WHY[used.reason];
        return fail(msg, status);
      }
      const media = await db.mcpMedia.create({ data: { tenantId: ws.id, userId: link.userId, url: stored.url, pathname: stored.pathname, kind: ready.kind }, select: { id: true } });
      return NextResponse.json({ mediaId: media.id, kind: ready.kind }, { headers: NO_STORE });
    }
    return fail("Invalid request");
  } catch (err) {
    // The messages of the shared rules are plain sentences; anything else stays inside.
    if (err instanceof FileProblem) return fail(err.message);
    if (err instanceof WebReadError) return fail(plainReason(err));
    const m = err instanceof Error ? err.message : "";
    return fail([DAY_FULL, MONTH_FULL, "File too large", "File type not allowed", "Not allowed"].includes(m) ? m : "Upload refused");
  }
}

/** The browser of the in-chat upload box asks first (CORS preflight) before its PUT. */
export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: NO_STORE });
}

/**
 * PUT /api/mcp/upload?t=...: the in-chat upload box (src/lib/mcp/upload-app.ts) sends the file itself, with its Content-Type and length.
 * The chat's frame may not write to the storage host (its CORS lets only gituas.com in), so the bytes come here and are stored from here,
 * read from their own bytes (readyFile: pictures as JPEG, videos as they are). The link is used up only once the file is stored, so a
 * dropped connection can be tried again with the same box.
 */
export async function PUT(req: Request): Promise<NextResponse> {
  if (!mcpEnabled()) return fail("Not found", 404);
  const t = new URL(req.url).searchParams.get("t");
  try {
    const seen = await peekLink(t, "upload");
    if (!seen.ok) {
      const [msg, status] = WHY[seen.reason];
      return fail(msg, status);
    }
    const link = seen.link;
    if (!mcpTenantAllowed(link.tenantId)) return fail("Not found", 404);
    const ws = await workspaceOf(link);
    if (!ws) return fail("Not allowed", 403);
    const kind = link.payload.kind === "video" ? "video" : "image";
    const contentType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!(KIND_TYPES[kind] as readonly string[]).includes(contentType)) return fail("File type not allowed");
    const size = Number(req.headers.get("content-length") ?? "");
    if (!Number.isInteger(size) || size <= 0) return fail("Invalid request");
    const rule = await uploadRuleFor(ws, `merchant/${ws.id}/mcp/${kind}.${EXT[contentType]}`);
    if (size > rule.max) return fail("File too large");
    if (size > MAX_CHAT_FILE_BYTES) return fail(`This box takes files up to ${Math.round(MAX_CHAT_FILE_BYTES / 1048576)} MB. Use the upload page for a larger one.`, 413);
    await takeUploadSpace(ws.id, size);
    const body = await bytesOf(req, size);
    if (!body) return fail("The file did not arrive. Try again.");
    const ready = await readyFile(body);
    if (ready.kind !== kind) return fail("File type not allowed");
    const key = withRandomSuffix(`merchant/${ws.id}/mcp/${ready.kind}.${ready.ext}`);
    const stored = await put(key, ready.body, { contentType: ready.type });
    const used = await consumeLink(t, "upload", { userId: link.userId, tenantId: link.tenantId });
    if (!used.ok) {
      await del(key).catch(() => undefined);
      const [msg, status] = WHY[used.reason];
      return fail(msg, status);
    }
    const media = await db.mcpMedia.create({ data: { tenantId: ws.id, userId: link.userId, url: stored.url, pathname: stored.pathname, kind: ready.kind }, select: { id: true } });
    return NextResponse.json({ mediaId: media.id, kind: ready.kind }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof FileProblem) return fail(err.message);
    const m = err instanceof Error ? err.message : "";
    return fail([DAY_FULL, MONTH_FULL, "File too large", "File type not allowed", "Not allowed"].includes(m) ? m : "Upload refused");
  }
}
