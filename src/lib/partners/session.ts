// The partner's own sign-in, separate from Auth.js: a partner is not a Gituas user and never gets a User or a Tenant.
// One signed cookie, value "v1.<partnerId>.<expiryUnix>.<hmacHex64>", hmac = HMAC-SHA256(AUTH_SECRET, "partner-session-v1|<partnerId>|<expiry>").
// It lives 30 days. currentPartner() reloads the Partner row on every request, so deactivating a partner cuts the session at once.
import { createHmac, timingSafeEqual } from "node:crypto";

import { cookies } from "next/headers";

import { db } from "@/lib/db";
import { partnersEnabled } from "@/lib/partners/flag";

export const PARTNER_COOKIE = "gituas_partner";
export const PARTNER_SESSION_SEC = 30 * 24 * 60 * 60;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

const mac = (partnerId: string, expiry: number, secret: string) => createHmac("sha256", secret).update(`partner-session-v1|${partnerId}|${expiry}`).digest("hex");

export function partnerCookieOptions(): { httpOnly: boolean; sameSite: "lax"; secure: boolean; path: string; maxAge: number } {
  return { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: PARTNER_SESSION_SEC };
}

/** A cookie value for this partner. Throws when the server secret is missing: nothing can be signed without it. */
export function signPartnerSession(partnerId: string, nowMs = Date.now(), secret = process.env.AUTH_SECRET): string {
  if (!secret) throw new Error("AUTH_SECRET is not set");
  if (!ID.test(partnerId)) throw new Error("bad partner id");
  const expiry = Math.floor(nowMs / 1000) + PARTNER_SESSION_SEC;
  return `v1.${partnerId}.${expiry}.${mac(partnerId, expiry, secret)}`;
}

/** The partner id of an untampered, unexpired cookie value, else null. Fails closed on anything odd; never throws. */
export function readPartnerSession(value: unknown, nowMs = Date.now(), secret = process.env.AUTH_SECRET): string | null {
  try {
    if (!secret || typeof value !== "string") return null;
    const m = /^v1\.([A-Za-z0-9_-]{1,64})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(value);
    if (!m) return null;
    const expiry = Number(m[2]);
    const now = Math.floor(nowMs / 1000);
    if (expiry <= now || expiry - now > PARTNER_SESSION_SEC) return null;
    const given = Buffer.from(m[3], "hex");
    const expected = Buffer.from(mac(m[1], expiry, secret), "hex");
    return given.length === expected.length && timingSafeEqual(given, expected) ? m[1] : null;
  } catch {
    return null;
  }
}

export interface CurrentPartner {
  id: string;
  name: string;
  email: string;
  code: string;
}

/** The signed-in partner of this request: the flag is on, the cookie is good and the Partner still exists and is active. Else null; never throws. */
export async function currentPartner(): Promise<CurrentPartner | null> {
  try {
    if (!partnersEnabled()) return null;
    const id = readPartnerSession((await cookies()).get(PARTNER_COOKIE)?.value);
    if (!id) return null;
    const p = await db.partner.findUnique({ where: { id }, select: { id: true, name: true, email: true, code: true, active: true } });
    return p?.active ? { id: p.id, name: p.name, email: p.email, code: p.code } : null;
  } catch {
    return null;
  }
}
