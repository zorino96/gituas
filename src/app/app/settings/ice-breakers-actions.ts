"use server";

// Settings > Instagram quick questions and menu (G-9). Shop owners and admins only, for the workspace on screen.
// The Graph calls are in src/lib/publishers/instagram-profile.ts; the checks in src/lib/shop/ice-breakers.ts.

import { auth } from "@/auth";
import { can } from "@/lib/workspace/roles";
import { loadIceBreakers, loadPersistentMenu, saveIceBreakers, savePersistentMenu } from "@/lib/publishers/instagram-profile";
import { cleanIceBreakers, cleanMenu, type IceBreaker, type MenuItem, type ProfileError } from "@/lib/shop/ice-breakers";
import { currentWorkspace } from "../data";

/** The workspace of the signed-in person, only for a shop whose role may configure it, and only the workspace the screen was opened for. */
async function gate(workspaceId: unknown): Promise<{ tenantId: string } | null> {
  const [session, ws] = await Promise.all([auth(), currentWorkspace()]);
  if (!session?.user?.id || !ws || ws.kind !== "MERCHANT" || !can(ws.role, "configure")) return null;
  if (typeof workspaceId !== "string" || workspaceId !== ws.id) return null;
  return { tenantId: ws.id };
}

export type Refused = { ok: false; code: ProfileError | "platform" | "forbidden"; index?: number };
export type Loaded<T> = { ok: true; items: T[] } | { ok: false };

/** What the account holds now, for both parts. A part that cannot be read is shown as an error on its own. */
export async function loadIgProfileAction(
  workspaceId: string,
): Promise<{ ok: true; ice: Loaded<IceBreaker>; menu: Loaded<MenuItem> } | { ok: false; code: "forbidden" }> {
  const g = await gate(workspaceId);
  if (!g) return { ok: false, code: "forbidden" };
  const [ice, menu] = await Promise.all([loadIceBreakers(g.tenantId), loadPersistentMenu(g.tenantId)]);
  return {
    ok: true,
    ice: ice.ok ? { ok: true, items: ice.data } : { ok: false },
    menu: menu.ok ? { ok: true, items: menu.data } : { ok: false },
  };
}

/** Replaces the quick questions. An empty list removes them from the account. */
export async function saveIceBreakersAction(workspaceId: string, rows: { question?: unknown; payload?: unknown }[]): Promise<{ ok: true; items: IceBreaker[] } | Refused> {
  const g = await gate(workspaceId);
  if (!g) return { ok: false, code: "forbidden" };
  const clean = cleanIceBreakers(Array.isArray(rows) ? rows : []);
  if (!clean.ok) return { ok: false, code: clean.error, index: clean.index };
  const r = await saveIceBreakers(g.tenantId, clean.items);
  return r.ok ? { ok: true, items: r.data } : { ok: false, code: "platform" };
}

/** Replaces the persistent menu. An empty list removes it from the account. */
export async function saveMenuAction(workspaceId: string, rows: { type?: unknown; title?: unknown; payload?: unknown; url?: unknown }[]): Promise<{ ok: true; items: MenuItem[] } | Refused> {
  const g = await gate(workspaceId);
  if (!g) return { ok: false, code: "forbidden" };
  const clean = cleanMenu(Array.isArray(rows) ? rows : []);
  if (!clean.ok) return { ok: false, code: clean.error, index: clean.index };
  const r = await savePersistentMenu(g.tenantId, clean.items);
  return r.ok ? { ok: true, items: r.data } : { ok: false, code: "platform" };
}
