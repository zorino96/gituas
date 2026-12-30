"use server";

// "My links" (/app/links): the owner's own links, phone numbers and @handles that an AI app may send. Owners and admins of the shop on
// screen only. Adding is always a person's press of the button: nothing here runs from an address or a link.

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { OWN_LINKS_MAX, parseOwnEntry } from "@/lib/shop/own-links";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type OwnLinksResult = { ok: true; items: string[] } | { ok: false; code: "invalid" | "full" | "forbidden" | "failed" };

/** The workspace of the signed-in person, only for a shop whose role may configure it, and only the workspace the screen was opened for. */
async function gate(workspaceId: unknown): Promise<string | null> {
  const [session, ws] = await Promise.all([auth(), currentWorkspace()]);
  if (!session?.user?.id || !ws || ws.kind !== "MERCHANT" || !can(ws.role, "configure")) return null;
  return typeof workspaceId === "string" && workspaceId === ws.id ? ws.id : null;
}

const saved = async (tenantId: string): Promise<string[]> => (await db.tenant.findUnique({ where: { id: tenantId }, select: { ownLinks: true } }))?.ownLinks ?? [];

export async function addOwnLinkAction(workspaceId: string, raw: string): Promise<OwnLinksResult> {
  const tenantId = await gate(workspaceId);
  if (!tenantId) return { ok: false, code: "forbidden" };
  const entry = parseOwnEntry(raw);
  if (!entry) return { ok: false, code: "invalid" };
  try {
    const items = await saved(tenantId);
    if (items.includes(entry.value)) return { ok: true, items };
    if (items.length >= OWN_LINKS_MAX) return { ok: false, code: "full" };
    await db.tenant.update({ where: { id: tenantId }, data: { ownLinks: { push: entry.value } }, select: { id: true } });
    revalidatePath("/app/links");
    return { ok: true, items: [...items, entry.value] };
  } catch {
    return { ok: false, code: "failed" };
  }
}

export async function removeOwnLinkAction(workspaceId: string, value: string): Promise<OwnLinksResult> {
  const tenantId = await gate(workspaceId);
  if (!tenantId) return { ok: false, code: "forbidden" };
  try {
    const items = (await saved(tenantId)).filter((x) => x !== value);
    await db.tenant.update({ where: { id: tenantId }, data: { ownLinks: items }, select: { id: true } });
    revalidatePath("/app/links");
    return { ok: true, items };
  } catch {
    return { ok: false, code: "failed" };
  }
}
