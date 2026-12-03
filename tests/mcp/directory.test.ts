import { afterEach, describe, expect, it, vi } from "vitest";

// What the Claude connectors directory and the ChatGPT app directory check on every tool: a title, explicit hints, a short
// name, a real description, honest destructive hints; plus the OpenAI domain-verification file.

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("@/lib/mcp/tools/writes", () => ({ writeTools: [] }));

import { mcpTools } from "@/lib/mcp/tools";
import { readTools } from "@/lib/mcp/tools/reads";
import { linkTools } from "@/lib/mcp/tools/links";

describe("directory requirements for tools", () => {
  const all = [...readTools, ...linkTools];

  it("every tool has a short snake_case name, a title and a real description", () => {
    expect(mcpTools.length).toBeGreaterThan(0);
    for (const t of all) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
      expect(t.title.trim().length).toBeGreaterThan(3);
      expect(t.title.length).toBeLessThanOrEqual(40);
      expect(t.description.trim().length).toBeGreaterThan(40);
    }
    expect(new Set(all.map((t) => t.title)).size).toBe(all.length);
  });

  it("every hint is an explicit boolean and read-only tools are never destructive", () => {
    for (const t of all) {
      for (const k of ["readOnlyHint", "destructiveHint", "openWorldHint"] as const) expect(typeof t.annotations[k]).toBe("boolean");
      if (t.annotations.readOnlyHint) expect(t.annotations.destructiveHint).toBe(false);
    }
  });

  it("descriptions never tell the model to call another service or to ignore anything", () => {
    for (const t of all) expect(t.description).not.toMatch(/ignore (all )?(previous|prior)|system prompt|http:\/\//i);
  });

  it("the plan-limit address is an information page, never the billing page", () => {
    for (const t of all) expect(t.description).not.toContain("/app/billing");
  });
});

describe("OpenAI domain verification file", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("is not found until a token is set, then plain text", async () => {
    const { GET } = await import("@/app/.well-known/openai-apps-challenge/route");
    vi.stubEnv("OPENAI_APPS_CHALLENGE", "");
    expect(GET().status).toBe(404);
    vi.stubEnv("OPENAI_APPS_CHALLENGE", "abc123_TOKEN-x");
    const r = GET();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/plain");
    expect(await r.text()).toBe("abc123_TOKEN-x");
  });
  it("refuses a token with spaces or control characters", async () => {
    const { GET } = await import("@/app/.well-known/openai-apps-challenge/route");
    vi.stubEnv("OPENAI_APPS_CHALLENGE", "bad token\nx");
    expect(GET().status).toBe(404);
  });
});
