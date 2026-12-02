// Housekeeping for the MCP tables, run by the daily billing cron: spent or expired one-time codes and links are deleted,
// so a leaked old value has nothing left to match. Grants and keys are kept (the person sees and revokes them in Settings),
// except grants whose refresh token ran out long ago.
import { db } from "@/lib/db";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export async function pruneMcp(now = Date.now()): Promise<{ codes: number; links: number; grants: number }> {
  // An hour of grace after expiry keeps replay detection (a used code revokes what it produced) working for late replays.
  const stale = new Date(now - HOUR);
  const codes = (await db.mcpAuthCode.deleteMany({ where: { expiresAt: { lt: stale } } })).count;
  const links = (await db.mcpLink.deleteMany({ where: { expiresAt: { lt: stale } } })).count;
  // Reuse detection needs a dead refresh token's row for a while; 30 days after it ran out is long enough.
  const grants = (await db.mcpGrant.deleteMany({ where: { refreshExpiresAt: { lt: new Date(now - 30 * DAY) } } })).count;
  return { codes, links, grants };
}
