// The one-press approval token inside a push notification. The notification's Approve / Decline buttons post it without the session
// cookie, so it must open exactly one door: one run, for one person, in one workspace, for one action, for a short time.
// token = "<expiryUnix>.<hex>", hex = HMAC-SHA256(AUTH_SECRET, "chat-decide.v1|runId|userId|tenantId|action|expiryUnix").
// It is single use because the run it names leaves PROPOSED the first time it is decided (decideRun's claim is atomic); a replay
// finds the final status and nothing runs twice.
import { createHmac, timingSafeEqual } from "node:crypto";

import { LIMITS } from "@/lib/chat/budget";

export type DecideAction = "confirm" | "cancel";

/** What a token is bound to. The userId and tenantId come from the run row on the server, never from the request. */
export interface DecideSubject {
  runId: string;
  userId: string;
  tenantId: string;
  action: DecideAction;
}

/** No token lives longer than a card does. */
export const DECIDE_TOKEN_TTL_MS = LIMITS.runTtlMs;

const mac = (s: DecideSubject, expiry: number, secret: string) =>
  createHmac("sha256", secret).update(`chat-decide.v1|${s.runId}|${s.userId}|${s.tenantId}|${s.action}|${expiry}`).digest("hex");

/**
 * A token for one action on one run. It ends when the card does (never later than 30 minutes from now). Throws when the server
 * secret is missing: no token can be made without it.
 */
export function signDecideToken(s: DecideSubject, runExpiresAtMs: number, nowMs = Date.now(), secret = process.env.AUTH_SECRET): string {
  if (!secret) throw new Error("AUTH_SECRET is not set");
  const expiry = Math.floor(Math.min(runExpiresAtMs, nowMs + DECIDE_TOKEN_TTL_MS) / 1000);
  return `${expiry}.${mac(s, expiry, secret)}`;
}

/** True only for an untampered token of exactly this subject that has not run out. Fails closed. */
export function verifyDecideToken(s: DecideSubject, token: unknown, nowMs = Date.now(), secret = process.env.AUTH_SECRET): boolean {
  if (!secret || !s.runId || !s.userId || !s.tenantId || typeof token !== "string") return false;
  const m = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return false;
  const expiry = Number(m[1]);
  const now = Math.floor(nowMs / 1000);
  if (expiry <= now || expiry - now > DECIDE_TOKEN_TTL_MS / 1000) return false;
  const given = Buffer.from(m[2], "hex");
  const expected = Buffer.from(mac(s, expiry, secret), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
