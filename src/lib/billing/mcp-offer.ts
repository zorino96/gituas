import { db } from "@/lib/db";
import { MCP_LATER_USD, MCP_LAUNCH_SEATS, MCP_USD } from "./prices";

/**
 * What MCP Unlimited costs this workspace, in dollars a month: the launch price while fewer than 100 workspaces have paid for it, and
 * for those first 100 whenever they renew; the later price for everyone after them. A count that cannot be read keeps the launch price.
 */
export async function mcpUsdFor(tenantId: string): Promise<number> {
  try {
    const firsts = await db.invoice.groupBy({
      by: ["tenantId"],
      where: { product: "MCP", status: "PAID", env: "live" },
      _min: { paidAt: true },
      orderBy: { _min: { paidAt: "asc" } },
      take: MCP_LAUNCH_SEATS,
    });
    return firsts.length < MCP_LAUNCH_SEATS || firsts.some((f) => f.tenantId === tenantId) ? MCP_USD.UNLIMITED : MCP_LATER_USD;
  } catch {
    return MCP_USD.UNLIMITED;
  }
}
