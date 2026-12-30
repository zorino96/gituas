"use server";

import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { rememberWorkspace } from "@/app/app/data";
import { db } from "@/lib/db";
import { consumeLink, peekLink } from "@/lib/mcp/links";
import { tiktokConnectSoon } from "@/lib/platform/tiktok-soon";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { can } from "@/lib/workspace/roles";

const PROVIDERS = new Set(["facebook", "instagram", "tiktok", "youtube", "whatsapp"]);

/**
 * WhatsApp is not OAuth: it connects with Meta Embedded Signup in the browser (FB.login popup, then a QR scan or an SMS code on the phone)
 * on the /app/whatsapp page, whose connectWhatsAppAction works on the signed-in person's ACTIVE workspace (the WS_COOKIE that
 * rememberWorkspace sets). So for WhatsApp the link's workspace is made the active one and the person is sent to that page.
 */
const WHATSAPP_PAGE = "/app/whatsapp?from=mcp";

/** The connect start route takes the OAuthProvider name in lower case (META_FACEBOOK -> meta_facebook). */
const START_NAME: Record<string, string> = { facebook: "meta_facebook", instagram: "meta_instagram", tiktok: "tiktok", youtube: "youtube" };

/**
 * Hands over to the normal connect start for the link's workspace. The platform comes back to the link's own page, so a try that
 * failed can be made again with the same link; the page uses the link up once the account is connected. WhatsApp has a page of its
 * own, so its link is used up here. Returns only on failure.
 */
export async function continueConnectAction(token: string, hubPlatform?: string): Promise<{ ok: false; soon?: true }> {
  const userId = (await auth())?.user?.id;
  if (!userId) return { ok: false };
  if (hubPlatform === "telegram") return telegramHub(token, userId);
  if (hubPlatform !== undefined) return hubConnect(token, hubPlatform, userId);
  const seen = await peekLink(token, "connect", { userId });
  if (!seen.ok) return { ok: false };
  const { tenantId, payload } = seen.link;
  const provider = typeof payload.platform === "string" ? payload.platform : "";
  // A still-coming-soon TikTok starts nothing.
  if (provider === "tiktok" && (await tiktokConnectSoon(tenantId).catch(() => true))) return { ok: false, soon: true };
  const m = await db.membership.findFirst({ where: { userId, tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
  if (!PROVIDERS.has(provider) || !m || m.tenant.kind !== "MERCHANT" || !can(m.role, "configure")) return { ok: false };
  if (provider === "whatsapp" && !(await consumeLink(token, "connect", { userId })).ok) return { ok: false };
  await rememberWorkspace(tenantId);
  if (provider === "whatsapp") redirect(WHATSAPP_PAGE);
  redirect(`/api/oauth/${START_NAME[provider]}/start?next=${encodeURIComponent(`/mcp-link/connect?t=${token}`)}`);
}

/**
 * Hub link (no platform in the link): the person may connect several platforms from one page, so the link is looked at, not used up.
 * It stays bound to this person and workspace and still ends 15 minutes after it was made.
 */
async function hubConnect(token: string, provider: string, userId: string): Promise<{ ok: false; soon?: true }> {
  const seen = await peekLink(token, "connect", { userId });
  if (!seen.ok || typeof seen.link.payload.platform === "string" || !PROVIDERS.has(provider)) return { ok: false };
  const { tenantId } = seen.link;
  const m = await db.membership.findFirst({ where: { userId, tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
  if (!m || m.tenant.kind !== "MERCHANT" || !can(m.role, "configure")) return { ok: false };
  if (provider === "tiktok" && (await tiktokConnectSoon(tenantId).catch(() => true))) return { ok: false, soon: true };
  await rememberWorkspace(tenantId);
  const hub = `/mcp-link/connect?t=${token}`;
  // WhatsApp connects on its own page, so hand it the way back to this list (the page shows it only for a hub address).
  if (provider === "whatsapp") redirect(`${WHATSAPP_PAGE}&back=${encodeURIComponent(hub)}`);
  redirect(`/api/oauth/${START_NAME[provider]}/start?next=${encodeURIComponent(hub)}`);
}

/**
 * Telegram is no OAuth either: the bot token is pasted on the /app/telegram page, never through the MCP flow. This only makes the link's workspace the
 * active one and hands over to that page, and only for a hub link of a workspace that has Telegram on (flag off: refused like any unknown platform).
 */
async function telegramHub(token: string, userId: string): Promise<{ ok: false }> {
  const seen = await peekLink(token, "connect", { userId });
  if (!seen.ok || typeof seen.link.payload.platform === "string" || !telegramEnabledFor(seen.link.tenantId)) return { ok: false };
  const { tenantId } = seen.link;
  const m = await db.membership.findFirst({ where: { userId, tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
  if (!m || m.tenant.kind !== "MERCHANT" || !can(m.role, "configure")) return { ok: false };
  await rememberWorkspace(tenantId);
  redirect("/app/telegram");
}
