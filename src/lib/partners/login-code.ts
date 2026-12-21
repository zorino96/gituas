import { createHash } from "node:crypto";

import { db } from "@/lib/db";
import { MAX_ATTEMPTS, codeMatches, normalizeCode } from "@/lib/email-code";

// Checking a partner's sign-in code. It differs from the shared check (src/lib/email-code-store.ts) on purpose: wrong guesses are
// counted per (address + requester + code), not on the code row, so a stranger who types wrong codes for a partner's address burns
// only his own tries and cannot lock the real partner out. A backstop caps the guesses against one code from everyone together
// (a distributed guess then only retires that one code; a new code, after the cooldown, always works). The counts live in this
// process only and are never stored.

/** Guesses against one code from all requesters together (6 digits: 50 tries is about 1 in 20,000). */
export const MAX_GUESSES_PER_CODE = 50;
const MAX_KEYS = 20_000;

const perRequester = new Map<string, number>();
const perCode = new Map<string, number>();

function trim(map: Map<string, number>): void {
  if (map.size <= MAX_KEYS) return;
  // Oldest entries first (Map keeps insertion order); a dropped count only gives that requester a fresh few tries.
  for (const k of map.keys()) {
    map.delete(k);
    if (map.size <= MAX_KEYS * 0.8) break;
  }
}

function bump(map: Map<string, number>, key: string): number {
  const n = (map.get(key) ?? 0) + 1;
  map.delete(key);
  map.set(key, n);
  trim(map);
  return n;
}

/** Tests only: forget every count. */
export function resetPartnerCodeCounts(): void {
  perRequester.clear();
  perCode.clear();
}

export type PartnerCodeCheck = { ok: true } | { ok: false };

/**
 * True only for the newest, unused, unexpired code of this address, typed correctly by a requester who still has tries left.
 * Every other outcome is the same `{ ok: false }`, so the caller can give one answer for all of them.
 */
export async function checkPartnerCode(email: string, rawCode: string, requester: string): Promise<PartnerCodeCheck> {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false };
  const row = await db.emailCode.findFirst({ where: { email, purpose: "partner" }, orderBy: { createdAt: "desc" } });
  if (!row || row.usedAt || row.expiresAt.getTime() < Date.now()) return { ok: false };

  const who = createHash("sha256").update(`${email}|${requester}|${row.id}`).digest("hex");
  // Take the tries before comparing (synchronously, so parallel guesses cannot all slip in under the limit).
  if (bump(perRequester, who) > MAX_ATTEMPTS) return { ok: false };
  if (bump(perCode, row.id) > MAX_GUESSES_PER_CODE) return { ok: false };

  if (!codeMatches(email, code, row.codeHash)) return { ok: false };
  const claimed = await db.emailCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  return claimed.count === 1 ? { ok: true } : { ok: false };
}
