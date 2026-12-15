import { db } from "@/lib/db";
import { MCP_LATER_USD, MCP_LAUNCH_SEATS, MCP_USD, MCP_YEAR_PLAN } from "./prices";

/** How long the last seat count is trusted by the sentences that cannot wait for the database (monthWarning). */
const SEATS_FRESH_MS = 10 * 60_000;
let seats: { open: boolean; at: number } | null = null;

/**
 * What MCP Unlimited costs this workspace, in dollars: the yearly plan is $110 for everyone. Monthly: the launch price while fewer than
 * 100 workspaces have paid for it, and for those first 100 whenever they renew; the later price ($10) for everyone after them. A count
 * that cannot be read keeps the launch price.
 */
export async function mcpUsdFor(tenantId: string, plan = "UNLIMITED"): Promise<number> {
  if (plan === MCP_YEAR_PLAN) return MCP_USD[MCP_YEAR_PLAN];
  try {
    const firsts = await db.invoice.groupBy({
      by: ["tenantId"],
      where: { product: "MCP", status: "PAID", env: "live" },
      _min: { paidAt: true },
      orderBy: { _min: { paidAt: "asc" } },
      take: MCP_LAUNCH_SEATS,
    });
    const open = firsts.length < MCP_LAUNCH_SEATS;
    seats = { open, at: Date.now() };
    return open || firsts.some((f) => f.tenantId === tenantId) ? MCP_USD.UNLIMITED : MCP_LATER_USD;
  } catch {
    return MCP_USD.UNLIMITED;
  }
}

/** The monthly price a new subscriber pays as last counted, for a sentence that cannot wait for the database: the launch price until a count says the seats are gone. */
export function mcpMonthUsdLastKnown(now = Date.now()): number {
  if (seats && now - seats.at > SEATS_FRESH_MS) void mcpUsdFor("").catch(() => undefined);
  return !seats || seats.open ? MCP_USD.UNLIMITED : MCP_LATER_USD;
}
