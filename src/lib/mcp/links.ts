// Personal one-time links for the MCP tools: "connect a platform" and "upload a file". A link is for ONE person in ONE workspace and
// ONE purpose, lasts 15 minutes and works once. The token is random plus an HMAC (key derived from AUTH_SECRET with a purpose label),
// so a made-up token is refused without a database read; only its SHA-256 digest is stored. The token is shown to the person once
// (in the link) and is never logged or put in an audit row.
import { createHmac } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { SITE_ORIGIN } from "@/lib/site/langs";
import { randomToken, safeEqual, sha256hex } from "@/lib/mcp/tokens";

export type McpLinkPurpose = "connect" | "upload" | "tiktok" | "chatfile" | "chatcall";
export const LINK_TTL_MS = 15 * 60 * 1000;
/** Links one workspace may ask for in an hour, per purpose (a brake on a runaway AI app). */
export const LINKS_PER_HOUR = 10;

const PATHS: Record<McpLinkPurpose, string> = { connect: "/mcp-link/connect", upload: "/mcp-link/upload", tiktok: "/mcp-link/tiktok", chatfile: "/api/mcp/file", chatcall: "" };

function mac(purpose: McpLinkPurpose, rand: string, secret: string): string {
  const key = createHmac("sha256", secret).update("gituas-mcp-link-key").digest();
  return createHmac("sha256", key).update(`${purpose}.${rand}`).digest("base64url").slice(0, 32);
}

function secretOrThrow(): string {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
}

/** True only for a token this server made for this purpose (no database read). */
export function linkTokenWellFormed(token: unknown, purpose: McpLinkPurpose, secret = process.env.AUTH_SECRET): boolean {
  if (!secret || typeof token !== "string" || token.length > 200) return false;
  const m = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{32})$/.exec(token);
  return !!m && safeEqual(m[2], mac(purpose, m[1], secret));
}

/** How many more links this workspace may ask for this hour (0 = none). */
export async function linkRoom(tenantId: string, purpose: McpLinkPurpose, now = new Date()): Promise<number> {
  const n = await db.mcpLink.count({ where: { tenantId, purpose, createdAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) } } });
  return Math.max(0, LINKS_PER_HOUR - n);
}

/** Makes a link for this person and workspace. Returns the address to hand over (the only time the token exists in the clear). */
export async function createLink(
  o: { purpose: McpLinkPurpose; userId: string; tenantId: string; payload?: Prisma.InputJsonObject; ttlMs?: number },
  now = new Date(),
): Promise<{ id: string; url: string; expiresAt: Date }> {
  const secret = secretOrThrow();
  const rand = randomToken();
  const token = `${rand}.${mac(o.purpose, rand, secret)}`;
  const expiresAt = new Date(now.getTime() + (o.ttlMs ?? LINK_TTL_MS));
  const row = await db.mcpLink.create({
    select: { id: true },
    data: { tokenHash: sha256hex(token), purpose: o.purpose, userId: o.userId, tenantId: o.tenantId, payload: o.payload ?? {}, expiresAt },
  });
  return { id: row?.id, url: `${SITE_ORIGIN}${PATHS[o.purpose]}?t=${token}`, expiresAt };
}

/** The token inside a link made above. */
export const tokenIn = (url: string): string => url.slice(url.indexOf("?t=") + 3);

export interface LinkInfo {
  id: string;
  userId: string;
  tenantId: string;
  purpose: McpLinkPurpose;
  payload: Record<string, unknown>;
}
export type LinkCheck = { ok: true; link: LinkInfo } | { ok: false; reason: "invalid" | "expired" | "used" | "wrong_user" };
/** Who may use the link: when given, the link must have been made for exactly this person / workspace. */
export interface LinkWho {
  userId?: string;
  tenantId?: string;
}

/** Looks at a link without using it up (for a page to show what it is for, or a step before the last one). */
export async function peekLink(token: unknown, purpose: McpLinkPurpose, who: LinkWho = {}, now = new Date()): Promise<LinkCheck> {
  if (!linkTokenWellFormed(token, purpose)) return { ok: false, reason: "invalid" };
  const row = await db.mcpLink.findUnique({ where: { tokenHash: sha256hex(token as string) } });
  if (!row || row.purpose !== purpose) return { ok: false, reason: "invalid" };
  if (who.userId && who.userId !== row.userId) return { ok: false, reason: "wrong_user" };
  if (who.tenantId && who.tenantId !== row.tenantId) return { ok: false, reason: "wrong_user" };
  if (row.usedAt) return { ok: false, reason: "used" };
  if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };
  const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? (row.payload as Record<string, unknown>) : {};
  return { ok: true, link: { id: row.id, userId: row.userId, tenantId: row.tenantId, purpose, payload } };
}

/** Uses the link up. Only one caller can win it, however many ask at once. */
export async function consumeLink(token: unknown, purpose: McpLinkPurpose, who: LinkWho = {}, now = new Date()): Promise<LinkCheck> {
  const peek = await peekLink(token, purpose, who, now);
  if (!peek.ok) return peek;
  const won = await db.mcpLink.updateMany({ where: { id: peek.link.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
  return won.count === 1 ? peek : { ok: false, reason: "used" };
}

/** Keeps what the link remembers (for the upload: the one path it may write). The token is not touched. */
export async function setLinkPayload(id: string, payload: Prisma.InputJsonObject): Promise<void> {
  await db.mcpLink.updateMany({ where: { id, usedAt: null }, data: { payload } });
}
