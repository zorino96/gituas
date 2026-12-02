"use server";

import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { rememberWorkspace } from "@/app/app/data";
import { db } from "@/lib/db";
import { consumeLink } from "@/lib/mcp/links";
import { can } from "@/lib/newsroom/roles";

const PROVIDERS = new Set(["facebook", "instagram", "tiktok", "youtube"]);

/** Uses the link up (it works once), then hands over to the normal connect start for that workspace. Returns only on failure. */
export async function continueConnectAction(token: string): Promise<{ ok: false }> {
  const userId = (await auth())?.user?.id;
  if (!userId) return { ok: false };
  const used = await consumeLink(token, "connect", { userId });
  if (!used.ok) return { ok: false };
  const { tenantId, payload } = used.link;
  const provider = typeof payload.platform === "string" ? payload.platform : "";
  const m = await db.membership.findFirst({ where: { userId, tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
  if (!PROVIDERS.has(provider) || !m || m.tenant.kind !== "MERCHANT" || !can(m.role, "configure")) return { ok: false };
  await rememberWorkspace(tenantId);
  redirect(`/api/oauth/${provider}/start?next=${encodeURIComponent("/app/mcp-done")}`);
}
