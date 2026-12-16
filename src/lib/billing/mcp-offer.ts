import { db } from "@/lib/db";
import { MCP_LATER_USD, MCP_LAUNCH_SEATS, MCP_USD, MCP_YEAR_PLAN } from "./prices";

/** How long the last count is trusted by the sentences that cannot wait for the database (monthWarning). */
const SEATS_FRESH_MS = 10 * 60_000;
let last: { payers: ReadonlySet<string>; at: number } | null = null;

const priceOf = (payers: ReadonlySet<string>, tenantId: string): number =>
  payers.size < MCP_LAUNCH_SEATS && !payers.has(tenantId) ? MCP_USD.UNLIMITED : MCP_LATER_USD;

/**
 * What MCP Unlimited costs this workspace, in dollars: the yearly plan is $110 for everyone. Monthly: the launch price ($4) for the first
 * month of a workspace that has never paid for MCP, while fewer than 100 workspaces have; $10 for every other month (owner 2026-12-17).
 * Payers that cannot be read keep the launch price.
 */
export async function mcpUsdFor(tenantId: string, plan = "UNLIMITED"): Promise<number> {
  if (plan === MCP_YEAR_PLAN) return MCP_USD[MCP_YEAR_PLAN];
  try {
    const rows = await db.invoice.groupBy({ by: ["tenantId"], where: { product: "MCP", status: "PAID", env: "live" } });
    last = { payers: new Set(rows.map((r) => r.tenantId)), at: Date.now() };
    return priceOf(last.payers, tenantId);
  } catch {
    return MCP_USD.UNLIMITED;
  }
}

/** This workspace's next month as last counted, for a sentence that cannot wait for the database: the launch price until the payers have been read once. */
export function mcpMonthUsdLastKnown(tenantId: string, now = Date.now()): number {
  if (!last || now - last.at > SEATS_FRESH_MS) void mcpUsdFor(tenantId).catch(() => undefined);
  return last ? priceOf(last.payers, tenantId) : MCP_USD.UNLIMITED;
}
