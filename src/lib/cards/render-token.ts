// The render page (/studio-render/[id]) has no session: the headless
// browser that screenshots it carries this short-lived token instead.
// token = "<expiryUnix>.<hex>", hex = HMAC-SHA256(AUTH_SECRET, "<id>.<expiryUnix>").
import { createHmac, timingSafeEqual } from "node:crypto";

/** A token opens its one page for at most this long. */
export const RENDER_TOKEN_TTL_SEC = 5 * 60;

const mac = (id: string, expiry: number, secret: string) => createHmac("sha256", secret).update(`${id}.${expiry}`).digest("hex");

/** A fresh token for one page. Throws when the server secret is missing: nothing can be rendered without it. */
export function signRenderToken(id: string, nowMs = Date.now(), secret = process.env.AUTH_SECRET): string {
  if (!secret) throw new Error("AUTH_SECRET is not set");
  const expiry = Math.floor(nowMs / 1000) + RENDER_TOKEN_TTL_SEC;
  return `${expiry}.${mac(id, expiry, secret)}`;
}

/**
 * True only for an untampered token of this very draft that has not run out. Fails closed:
 * no secret, a malformed token, an expiry in the past or further away than a token can
 * be issued for are all refused.
 */
export function verifyRenderToken(id: string, token: unknown, nowMs = Date.now(), secret = process.env.AUTH_SECRET): boolean {
  if (!secret || !id || typeof token !== "string") return false;
  const m = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return false;
  const expiry = Number(m[1]);
  const now = Math.floor(nowMs / 1000);
  if (expiry <= now || expiry - now > RENDER_TOKEN_TTL_SEC) return false;
  const given = Buffer.from(m[2], "hex");
  const expected = Buffer.from(mac(id, expiry, secret), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
