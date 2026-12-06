// The 24-hour Reel count of a Facebook Page, read from our own publish log (the API has no endpoint for it).
// The rules themselves are in ./reel-rules.ts; this file touches the database, so it is server-only.

import { db } from "@/lib/db";

/** How many Reels went out for this Page in the last 24 hours, counted from our own publish log (the API cannot tell us). */
export async function reelsInLast24h(tenantId: string, pageId: string, now: Date = new Date()): Promise<number> {
  return db.auditLog.count({
    where: {
      tenantId,
      action: "app.publish",
      createdAt: { gte: new Date(now.getTime() - 24 * 3_600_000) },
      metadata: { path: ["reel"], equals: pageId },
    },
  });
}
