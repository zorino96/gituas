// MCP calls that were turned back, counted for the watch in the Usage table (no table of their own): tenantId is the workspace, month the
// UTC hour, metric "mcp_refused:<tool>:<refusal>". Names and counts only, kept 14 days.
import { db } from "@/lib/db";

import type { Refusal } from "./signals";

const PREFIX = "mcp_refused:";
const hourOf = (ms: number): string => new Date(ms).toISOString().slice(0, 13);

/** Never rejects: a count that fails must not touch the call it counts. */
export async function countRefusal(tool: string, name: string, tenantId: string, now = Date.now()): Promise<void> {
  try {
    const row = { tenantId, month: hourOf(now), metric: `${PREFIX}${tool}:${name}` };
    await db.usage.upsert({ where: { tenantId_month_metric: row }, create: { ...row, count: 1 }, update: { count: { increment: 1 } } });
  } catch (e) {
    console.error("[watch] a refusal was not counted:", e instanceof Error ? e.name : "unknown error");
  }
}

/** The counts from the hour of `from` up to, not with, the hour of `to`. */
export async function refusalsIn(from: number, to: number): Promise<Refusal[]> {
  const rows = await db.usage.findMany({
    where: { metric: { startsWith: PREFIX }, month: { gte: hourOf(from), lt: hourOf(to) } },
    take: 10_000,
    select: { tenantId: true, month: true, metric: true, count: true },
  });
  return rows.map((r) => {
    const [, tool, name] = r.metric.split(":");
    return { tool, name, tenantId: r.tenantId, hour: r.month, n: r.count };
  });
}

export async function purgeRefusals(before: number): Promise<void> {
  try {
    await db.usage.deleteMany({ where: { metric: { startsWith: PREFIX }, month: { lt: hourOf(before) } } });
  } catch (e) {
    console.error("[watch] old refusal counts were not deleted:", e instanceof Error ? e.name : "unknown error");
  }
}
