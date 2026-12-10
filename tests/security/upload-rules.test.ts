import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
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
