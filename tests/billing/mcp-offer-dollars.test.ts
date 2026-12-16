// The English price sentences keep their dollar signs (a text replace once turned "$4" into "4" on the live pricing page).
import { describe, expect, it } from "vitest";
import { mcpOfferLine, mcpOfferPhrase, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { MCP_YEAR_PRICE_LABEL, mcpPriceLabel } from "@/lib/billing/pay-link";

describe("MCP price sentences in English", () => {
  it("say every price with its dollar sign", () => {
    expect(mcpOfferLine("en")).toBe("Launch price: the first 100 paying customers pay $4 for their first month. After that it is $10 a month.");
    expect(mcpYearLine("en")).toBe("Yearly: $110 a year, one month free.");
    expect(mcpOfferPhrase("en", 10, "L")).toBe("$10 a month, or $110 a year with one month free (yearly payment: L)");
    expect(mcpOfferPhrase("en", 4, "L")).toBe("$4 for the first month, then $10 a month, or $110 a year with one month free (yearly payment: L)");
    expect(mcpPriceLabel(4)).toBe("$4 for the first month, then $10/month");
    expect(mcpPriceLabel(10)).toBe("$10/month");
    expect(MCP_YEAR_PRICE_LABEL).toBe("$110/year (one month free)");
  });
});
