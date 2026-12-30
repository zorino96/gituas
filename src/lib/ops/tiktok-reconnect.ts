// TikTok answered invalid_grant to a refresh: that shop's permission is over and only the shop can give it again, by connecting TikTok once
// more. Nothing of ours is broken, so the platform owner is told exactly that, once per credential per day.
import { createHash } from "node:crypto";

import { db } from "@/lib/db";

import { faultsOn, reportFault } from "./fault";
import { within } from "./within";

/** The line publishers/tiktok-token.ts logs. The credential's id is the only thing read from it. */
const ENDED = /^\[tiktok\] refresh failed \((?:production|sandbox) app\) for credential (\S+): invalid_grant\b/;

export const endedCredential = (line: unknown): string | null => (typeof line === "string" ? (ENDED.exec(line)?.[1] ?? null) : null);

const told = new Set<string>();

export async function tellReconnect(credential: string, now = Date.now()): Promise<void> {
  if (!faultsOn()) return;
  // Letters only: a fault's key has its long ids and numbers masked, and two shops must not share one.
  const who = [...createHash("sha256").update(credential).digest().subarray(0, 10)].map((b) => String.fromCharCode(97 + (b % 26))).join("");
  const claim = `fault-slot:tiktok:${who}:${new Date(now + 3 * 3_600_000).toISOString().slice(0, 10)}`;
  if (told.has(claim)) return;
  told.add(claim);
  try {
    // Another server, or this one before a restart, may have told it today.
    if ((await within(db.modelOverlay.createMany({ data: [{ key: claim, kind: "fault-slot", data: {} }], skipDuplicates: true }))).count !== 1) return;
  } catch {
    // counted in memory only
  }
  const row = await within(db.oAuthCredential.findUnique({ where: { id: credential }, select: { tenantId: true } })).catch(() => null);
  reportFault({ key: `tiktok reconnect ${who}`, text: "یەک فرۆشگا دەبێت سەرلەنوێ تیکتۆک ببەستێتەوە: تیکتۆک مۆڵەتە کۆنەکەی وەرناگرێت. هەڵەی سێرڤەر نییە.", tenantId: row?.tenantId });
}
