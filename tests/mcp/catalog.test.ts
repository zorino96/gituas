import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));

import { NAME_TO_PLATFORM, publicTools, toolCount, toolsFor } from "@/lib/mcp/catalog";
import { mcpTools } from "@/lib/mcp/tools";
import { MCP_PLATFORMS } from "@/lib/site/langs";

describe("public MCP tool catalog", () => {
  it("has a platform entry for every tool the server registers, and no entry for a tool that does not exist", () => {
    const names = mcpTools.map((t) => t.name);
    for (const n of names) expect(NAME_TO_PLATFORM[n], n).toBeTruthy();
    for (const n of Object.keys(NAME_TO_PLATFORM)) expect(names, `stale map entry ${n}`).toContain(n);
  });

  it("lists exactly what the server registers", () => {
    expect(publicTools()).toHaveLength(mcpTools.length);
    expect(toolCount()).toBe(mcpTools.length);
    expect(new Set(publicTools().map((t) => t.name)).size).toBe(mcpTools.length);
  });

  it("keeps each tool's hints and gives every platform at least one tool", () => {
    for (const t of publicTools()) {
      const src = mcpTools.find((x) => x.name === t.name)!;
      expect(t.readOnly).toBe(src.annotations.readOnlyHint);
      expect(t.destructive).toBe(src.annotations.destructiveHint);
      expect(t.openWorld).toBe(src.annotations.openWorldHint);
      expect(t.title.length).toBeGreaterThan(3);
    }
    for (const p of MCP_PLATFORMS) expect(toolsFor(p).length, p).toBeGreaterThan(0);
    expect(toolsFor("general").length).toBeGreaterThan(0);
  });
});
