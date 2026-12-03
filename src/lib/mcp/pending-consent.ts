// One click = sign in + allow. The consent page's sign-in step, once the visitor presses "Continue ... and allow <app>", leaves a
// signed, short-lived cookie that names this exact authorize request (a hash of every parameter that decides what is granted and
// where it goes). When they come back signed in, the page recognises the cookie and finishes the grant without a second click.
// The cookie is the user's own recorded click for this one request: any change to the request, an expiry, a forged value, or a
// second use means it is ignored and the normal Allow page is shown.
//
// value = "v1.<expiryUnix>.<nonceHex32>.<hmacHex64>", hmac = HMAC-SHA256(AUTH_SECRET, "mcp-consent-v1|<requestHash>|<expiry>|<nonce>").
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { sha256hex } from "@/lib/mcp/tokens";

export const PENDING_COOKIE = "gituas_mcp_consent";
/** Only the consent page ever reads it, so the cookie is not sent anywhere else on the site. */
export const PENDING_COOKIE_PATH = "/mcp-oauth/authorize";
/** The time between pressing the button and coming back signed in. */
export const PENDING_TTL_SEC = 10 * 60;

type Raw = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? "" : v ?? "");

/**
 * A hash of the exact request as the grant would use it (same trimming as parseAuthorize). Key order, unknown parameters and
 * a trailing slash on resource do not change it; changing client_id, redirect_uri, code_challenge, scope, state or resource does.
 */
export function consentRequestHash(p: Raw): string {
  const parts = [
    one(p.client_id).slice(0, 200),
    one(p.redirect_uri).slice(0, 2000),
    one(p.code_challenge),
    one(p.scope).slice(0, 200).trim().split(/\s+/).filter(Boolean).join(" "),
    one(p.state).slice(0, 2000),
    one(p.resource).replace(/\/$/, ""),
    one(p.response_type),
    one(p.code_challenge_method),
  ];
  return sha256hex(JSON.stringify(parts));
}

const mac = (hash: string, expiry: number, nonce: string, secret: string) =>
  createHmac("sha256", secret).update(`mcp-consent-v1|${hash}|${expiry}|${nonce}`).digest("hex");

/** A new cookie value for this request hash. Throws when the server secret is missing: nothing can be signed without it. */
export function signPending(requestHash: string, nowMs = Date.now(), secret = process.env.AUTH_SECRET): string {
  if (!secret) throw new Error("AUTH_SECRET is not set");
  const expiry = Math.floor(nowMs / 1000) + PENDING_TTL_SEC;
  const nonce = randomBytes(16).toString("hex");
  return `v1.${expiry}.${nonce}.${mac(requestHash, expiry, nonce, secret)}`;
}

/**
 * The nonce and expiry of an untampered, unexpired cookie value made for exactly this request, else null. Fails closed: no
 * secret, a malformed value, an expiry in the past or further away than one can be issued for, another request's value.
 */
export function readPending(value: unknown, requestHash: string, nowMs = Date.now(), secret = process.env.AUTH_SECRET): { nonce: string; expiry: number } | null {
  if (!secret || !requestHash || typeof value !== "string") return null;
  const m = /^v1\.(\d{1,12})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(value);
  if (!m) return null;
  const expiry = Number(m[1]);
  const now = Math.floor(nowMs / 1000);
  if (expiry <= now || expiry - now > PENDING_TTL_SEC) return null;
  const given = Buffer.from(m[3], "hex");
  const expected = Buffer.from(mac(requestHash, expiry, m[2], secret), "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { nonce: m[2], expiry };
}

// Nonces already spent, until their own expiry. Process-local: it stops a copied cookie value being replayed against this
// server instance after use; the browser's copy is also deleted on use, and the value dies after ten minutes anyway.
const spent = new Map<string, number>();

function prune(nowSec: number) {
  for (const [n, exp] of spent) if (exp <= nowSec) spent.delete(n);
}

/** True when the value is valid for this request and has not been used. Marks it used, so a second call is false. */
export function consumePending(value: unknown, requestHash: string, nowMs = Date.now(), secret = process.env.AUTH_SECRET): boolean {
  const p = readPending(value, requestHash, nowMs, secret);
  if (!p) return false;
  prune(Math.floor(nowMs / 1000));
  if (spent.has(p.nonce)) return false;
  spent.set(p.nonce, p.expiry);
  return true;
}

/** True when the value would be accepted now (valid, for this request, not yet used). Does not use it up. */
export function pendingIsValid(value: unknown, requestHash: string, nowMs = Date.now(), secret = process.env.AUTH_SECRET): boolean {
  const p = readPending(value, requestHash, nowMs, secret);
  return !!p && !spent.has(p.nonce);
}

/** Test hook: forget spent nonces. */
export function resetSpentPending() {
  spent.clear();
}
