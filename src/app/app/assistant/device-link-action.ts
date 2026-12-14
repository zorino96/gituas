"use server";

// "Finish on another device": a personal link (and its QR picture) to the page with every platform's connect button. The link works for the
// person who asked for it only: the other device must be signed in to Gituas as them, so a photographed QR gives nobody else anything.

import qrcode from "qrcode-generator";

import { actorFromSession } from "@/lib/chat/session";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { createLink, linkRoom } from "@/lib/mcp/links";
import { can } from "@/lib/workspace/roles";

/** `qr` is the picture as an SVG path on a square of `size` units (quiet edge included). */
export type DeviceLink = { ok: true; url: string; qr: { path: string; size: number } } | { ok: false; code: "busy" | "failed" };

const EDGE = 4;

export async function deviceLinkAction(): Promise<DeviceLink> {
  try {
    const who = await actorFromSession();
    if (!who.ok || !can(who.actor.role, "configure")) return { ok: false, code: "failed" };
    const { tenantId, userId } = who.actor;
    if (!mcpEnabled() || !mcpTenantAllowed(tenantId)) return { ok: false, code: "failed" };
    if ((await linkRoom(tenantId, "connect")) === 0) return { ok: false, code: "busy" };
    const { url } = await createLink({ purpose: "connect", userId, tenantId, payload: { from: "device" } });
    const code = qrcode(0, "M");
    code.addData(url);
    code.make();
    const n = code.getModuleCount();
    let path = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) path += `M${x + EDGE} ${y + EDGE}h1v1h-1z`;
    return { ok: true, url, qr: { path, size: n + EDGE * 2 } };
  } catch {
    return { ok: false, code: "failed" };
  }
}
