// MCP Unlimited for a year (owner 2026-12-16): $110 for everyone (twelve months at $10 less one), 365 days, the same Unlimited plan.
// The launch price ($4, first 100 paying workspaces) is for the first month only; every other month is $10.
import { describe, expect, it, vi } from "vitest";

const groupBy = vi.fn();
vi.mock("@/lib/db", () => ({ db: { invoice: { groupBy: (...a: unknown[]) => groupBy(...a) } } }));

import { mcpMonthUsdLastKnown, mcpUsdFor } from "@/lib/billing/mcp-offer";
import { mcpOfferPhrase, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { mcpPayPath, mcpYearPayLink } from "@/lib/billing/pay-link";
import { extendPaidUntil, MCP_LATER_USD, MCP_USD, MCP_YEAR_DAYS, MCP_YEAR_PLAN, mcpDaysOf, mcpPlanOf, planLabel, usdPriceFor } from "@/lib/billing/prices";

const DAY = 86_400_000;
const seats = (n: number, holder?: string) => Array.from({ length: n }, (_, i) => ({ tenantId: i === 0 && holder ? holder : `t${i}` }));

describe("the yearly MCP plan", () => {
  it("costs $110, one month less than twelve at the later price", () => {
    expect(usdPriceFor("MCP", MCP_YEAR_PLAN)).toBe(110);
    expect(MCP_USD[MCP_YEAR_PLAN]).toBe(MCP_LATER_USD * 11);
    expect(MCP_LATER_USD).toBe(10);
  });

  it("is $110 for everyone, launch seat or not, without counting seats", async () => {
    groupBy.mockClear();
    expect(await mcpUsdFor("anyone", MCP_YEAR_PLAN)).toBe(110);
    expect(groupBy).not.toHaveBeenCalled();
  });

  it("puts the same Unlimited plan on the workspace, for 365 days; a month stays 30", () => {
    expect(mcpPlanOf(MCP_YEAR_PLAN)).toBe("UNLIMITED");
    expect(mcpPlanOf("UNLIMITED")).toBe("UNLIMITED");
    expect(mcpDaysOf(MCP_YEAR_PLAN)).toBe(MCP_YEAR_DAYS);
    expect(MCP_YEAR_DAYS).toBe(365);
    expect(mcpDaysOf("UNLIMITED")).toBe(30);
  });

  it("adds its days after what is still paid, so a running month or year is never cut", () => {
    const now = new Date("2027-01-10T00:00:00Z");
    const paid = new Date(now.getTime() + 20 * DAY);
    expect(extendPaidUntil(paid, now, mcpDaysOf(MCP_YEAR_PLAN)).getTime()).toBe(paid.getTime() + 365 * DAY);
    expect(extendPaidUntil(null, now, mcpDaysOf(MCP_YEAR_PLAN)).getTime()).toBe(now.getTime() + 365 * DAY);
  });

  it("has its own payment link and name", () => {
    expect(mcpPayPath("w1")).toContain("plan=UNLIMITED&");
    expect(mcpYearPayLink("w1")).toContain(`plan=${MCP_YEAR_PLAN}&ws=w1`);
    expect(planLabel(`MCP_${MCP_YEAR_PLAN}`, "en")).toBe("MCP Unlimited (yearly)");
  });

  it("is said in every language with the yearly link", () => {
    const link = mcpYearPayLink("w1");
    for (const l of ["en", "ku", "ar"] as const) {
      expect(mcpYearLine(l)).toContain("110");
      expect(mcpOfferPhrase(l, 4, link)).toContain(link);
      expect(mcpOfferPhrase(l, 10, link)).toContain("10");
    }
  });
});

describe("the monthly MCP price", () => {
  it("is the launch price while fewer than 100 have paid", async () => {
    groupBy.mockResolvedValueOnce(seats(2));
    expect(await mcpUsdFor("new")).toBe(4);
    expect(mcpMonthUsdLastKnown("new")).toBe(4);
    expect(mcpMonthUsdLastKnown("t1")).toBe(10);
  });

  it("is $10 for a newcomer once the 100 seats are gone, and for a seat holder who renews", async () => {
    groupBy.mockResolvedValueOnce(seats(100, "holder"));
    expect(await mcpUsdFor("new")).toBe(10);
    expect(mcpMonthUsdLastKnown("new")).toBe(10);
    groupBy.mockResolvedValueOnce(seats(100, "holder"));
    expect(await mcpUsdFor("holder")).toBe(10);
  });
});
