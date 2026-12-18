import { describe, expect, it, vi } from "vitest";

const tenant = vi.hoisted(() => ({ row: null as null | Record<string, unknown> }));
vi.mock("@/lib/db", () => ({ db: { tenant: { findUnique: async () => tenant.row } } }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: async (_s: string, _m: string, w: number) => w }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: async () => ({ aiUsd: 0 }) }));

import { UNSAFE_PATH, uploadRuleFor } from "@/lib/upload-rules";

describe("upload path guard", () => {
  it("rejects double slashes, dot-dot and percent escapes", () => {
    for (const p of ["merchant/w1//x.png", "merchant/w1/../x.png", "merchant/w1/%2e%2e/x.png"]) expect(UNSAFE_PATH.test(p)).toBe(true);
    expect(UNSAFE_PATH.test("merchant/w1/photo.png")).toBe(false);
  });
  it("refuses a double slash at the rule", async () => {
    await expect(uploadRuleFor({ id: "w1", kind: "MERCHANT", role: "OWNER" }, "merchant/w1//x.png")).rejects.toThrow("Invalid path");
  });
  it("allows owner, admin and member (all can draft) and refuses an unknown role", async () => {
    for (const role of ["OWNER", "ADMIN", "MEMBER"] as const) {
      await expect(uploadRuleFor({ id: "w1", kind: "MERCHANT", role }, "merchant/w1/photo.png")).resolves.toBeTruthy();
    }
    await expect(uploadRuleFor({ id: "w1", kind: "MERCHANT", role: "VIEWER" as never }, "merchant/w1/photo.png")).rejects.toThrow("Not allowed");
  });
});

describe("upload size by plan", () => {
  const ws = { id: "w1", kind: "MERCHANT", role: "OWNER" } as const;
  const MB = 1024 * 1024;
  it("Free: 40 MB, straight to storage or not", async () => {
    tenant.row = null;
    expect((await uploadRuleFor(ws, "merchant/w1/v.mp4", { direct: true })).max).toBe(40 * MB);
    expect((await uploadRuleFor(ws, "merchant/w1/v.mp4")).max).toBe(40 * MB);
  });
  it("a live MCP plan is paid: 1 GB straight to storage, 250 MB through the server", async () => {
    tenant.row = { mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() + 86_400_000) };
    expect((await uploadRuleFor(ws, "merchant/w1/v.mp4", { direct: true })).max).toBe(1024 * MB);
    expect((await uploadRuleFor(ws, "merchant/w1/v.mp4")).max).toBe(250 * MB);
  });
  it("a lapsed MCP plan is Free again", async () => {
    tenant.row = { mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() - 1000) };
    expect((await uploadRuleFor(ws, "merchant/w1/v.mp4", { direct: true })).max).toBe(40 * MB);
  });
});
