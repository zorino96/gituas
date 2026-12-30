import { NextResponse } from "next/server";

import { currentWorkspace } from "@/app/app/data";
import { getLang } from "@/lib/i18n";
import { tooLargeWords } from "@/lib/i18n/screens-fix-words";
import { takeUploadSpace, UPLOAD_ALLOWED, uploadRuleFor } from "@/lib/upload-rules";
import { uploadRefusal } from "@/lib/upload-words";
import { presignPut, publicUrl, withRandomSuffix } from "@/lib/storage";

export const runtime = "nodejs";

/** The types and size one upload to this path may have, after the checks of who may upload it (counted against the day). */
async function ruleFor(pathname: string): Promise<{ types: string[]; max: number; tenantId: string }> {
  const ws = await currentWorkspace();
  if (!ws) throw new Error("Not signed in");
  return { ...(await uploadRuleFor(ws, pathname, { direct: true })), tenantId: ws.id };
}

/**
 * Answers with a short-lived address that uploads one file straight from the browser to our storage (R2).
 * Media never passes through this function — Vercel caps function request bodies at 4.5 MB, far below a
 * product video. The address writes one new path (a random suffix is added) under this workspace's own
 * folder, with the type and the exact size checked here.
 */
export async function POST(req: Request): Promise<NextResponse> {
  let body: { pathname?: unknown; contentType?: unknown; size?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    const pathname = typeof body.pathname === "string" ? body.pathname : "";
    const contentType = typeof body.contentType === "string" ? body.contentType : "";
    const size = typeof body.size === "number" && Number.isInteger(body.size) && body.size > 0 ? body.size : 0;
    if (!pathname || !size) throw new Error("Invalid request");
    const rule = await ruleFor(pathname);
    if (!rule.types.includes(contentType)) throw new Error("File type not allowed");
    if (size > rule.max) {
      // Post media goes straight to storage, up to 1 GB for a paid workspace: anything less there is the free limit.
      const free = rule.types === UPLOAD_ALLOWED && rule.max < 1024 * 1024 * 1024;
      return NextResponse.json({ error: tooLargeWords(await getLang(), rule.max, free) }, { status: 400 });
    }
    await takeUploadSpace(rule.tenantId, size);
    const key = withRandomSuffix(pathname);
    const uploadUrl = await presignPut(key, contentType, { size, expiresSec: 3600 });
    return NextResponse.json({ uploadUrl, url: publicUrl(key), pathname: key });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? uploadRefusal(err.message, await getLang()) : "Upload refused" }, { status: 400 });
  }
}
