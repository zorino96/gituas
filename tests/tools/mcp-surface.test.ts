import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

// What an AI app sees of /mcp must not change when the tool layer is reorganised: every tool's name, title, description, scope, hints and input
// schema is pinned to the list that was live before the chat and /mcp were joined into one registry. Change this fixture ON PURPOSE, with the tool.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

import { mcpTools } from "@/lib/mcp/tools";

interface Pinned {
  name: string;
  title: string;
  description: string;
  scope: string;
  annotations: unknown;
  input: unknown;
}
const pinned = JSON.parse(readFileSync("tests/tools/fixtures/mcp-surface.json", "utf8")) as Pinned[];

describe("the /mcp surface", () => {
  it("lists the same tools in the same order", () => {
    // The pinned tools come first and unchanged; tools added after the pin (the Batch 2 lanes) follow them and are checked by their own tests.
    expect(mcpTools.slice(0, pinned.length).map((t) => t.name)).toEqual(pinned.map((t) => t.name));
  });

  it("gives every tool the same title, description, scope, hints and arguments as before", () => {
    for (const p of pinned) {
      const t = mcpTools.find((x) => x.name === p.name)!;
      expect(t.title, `${p.name} title`).toBe(p.title);
      expect(t.description, `${p.name} description`).toBe(p.description);
      expect(t.scope, `${p.name} scope`).toBe(p.scope);
      expect(t.annotations, `${p.name} hints`).toEqual(p.annotations);
      expect(JSON.parse(JSON.stringify(zodToJsonSchema(z.object(t.inputSchema), { $refStrategy: "none" }))), `${p.name} arguments`).toEqual(p.input);
    }
  });
});
