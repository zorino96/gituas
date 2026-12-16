import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing deletes an uploaded file, so the month's gigabytes are the only bound on storage (owner 2026-12-17: 10 GB free, 50 GB paid).
const h = vi.hoisted(() => ({ ai: 0, used: new Map<string, number>() }));
vi.mock("@/lib/db", () => ({
  db: {
    usage: {
      upsert: async (q: { where: { tenantId_month_metric: Record<string, string> }; update: { count: { increment: number } } }) => {
        const k = Object.values(q.where.tenantId_month_metric).join("|");
        h.used.set(k, (h.used.get(k) ?? 0) + q.update.count.increment);
        return { count: h.used.get(k)! };
      },
    },
  },
}));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: async () => ({ aiUsd: h.ai }) }));

import { SHOP_LIMITS } from "@/lib/shop/plans";
import { takeUploadSpace } from "@/lib/upload-rules";
import { DAY_FULL, MONTH_FULL, uploadRefusal } from "@/lib/upload-words";

const GB = 1024 ** 3;
beforeEach(() => {
  h.ai = SHOP_LIMITS.FREE.aiUsd;
  h.used.clear();
});

describe("the month's upload space", () => {
  it("is 10 GB free: a file that does not fit is refused and not counted, a smaller one still goes", async () => {
    await takeUploadSpace("t1", 9.9 * GB);
    await expect(takeUploadSpace("t1", 0.2 * GB)).rejects.toThrow(MONTH_FULL);
    await expect(takeUploadSpace("t1", 0.05 * GB)).resolves.toBeUndefined();
    await expect(takeUploadSpace("t2", GB)).resolves.toBeUndefined();
  });
  it("is 50 GB on a paid AI plan, and has no limit on a test account", async () => {
    h.ai = SHOP_LIMITS.FREE.aiUsd + 1;
    await takeUploadSpace("t1", 50 * GB);
    await expect(takeUploadSpace("t1", 1)).rejects.toThrow(MONTH_FULL);
    h.ai = SHOP_LIMITS.UNLIMITED.aiUsd;
    await expect(takeUploadSpace("t1", 900 * GB)).resolves.toBeUndefined();
  });
  it("is said in the person's language", () => {
    for (const m of [DAY_FULL, MONTH_FULL]) for (const l of ["ckb", "ar", "en"] as const) expect(uploadRefusal(m, l)).not.toBe(m);
    expect(uploadRefusal("File too large", "ckb")).toBe("File too large");
  });
});
