import { describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

import { ALL_TOOLS } from "@/lib/chat/tools";
import { to2020, toolSpecs } from "@/lib/chat/registry";

// Anthropic validates tool schemas against JSON Schema 2020-12: a boolean exclusiveMinimum/Maximum (draft 4) fails EVERY chat call.
describe("tool schemas are valid 2020-12", () => {
  it("no tool carries a boolean exclusiveMinimum or exclusiveMaximum", () => {
    const text = JSON.stringify(toolSpecs(ALL_TOOLS));
    expect(text).not.toMatch(/"exclusive(Minimum|Maximum)":(true|false)/);
  });
  it("turns the draft-4 form into the 2020-12 form", () => {
    expect(to2020({ type: "number", exclusiveMinimum: true, minimum: 0, maximum: 5 })).toEqual({ type: "number", exclusiveMinimum: 0, maximum: 5 });
    expect(to2020({ properties: { a: { exclusiveMaximum: true, maximum: 9 } } })).toEqual({ properties: { a: { exclusiveMaximum: 9 } } });
    expect(to2020({ exclusiveMinimum: false, minimum: 1 })).toEqual({ minimum: 1 });
  });
});
