import { beforeEach, describe, expect, it } from "vitest";
import { MCP_CALLS_PER_DAY, resetRateForTests, takeWorkspaceCall } from "@/lib/mcp/rate";

// One workspace's calls in 24 hours, every token together: a looping AI app must not cost more than the plan pays.
describe("MCP calls of a workspace in 24 hours", () => {
  beforeEach(resetRateForTests);
  it("stops at the limit, says how long to wait, and starts again after 24 hours", () => {
    for (let i = 0; i < MCP_CALLS_PER_DAY; i++) expect(takeWorkspaceCall("t1", 1000)).toBe(0);
    expect(takeWorkspaceCall("t1", 1000 + 3_600_000)).toBe(23 * 3600);
    expect(takeWorkspaceCall("t2", 1000)).toBe(0);
    expect(takeWorkspaceCall("t1", 1000 + 86_400_000)).toBe(0);
  });
});
