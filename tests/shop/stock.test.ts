import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ product: { findFirst: vi.fn() }, productVariant: { updateMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));

import { setProductStock } from "@/lib/shop/stock";

beforeEach(() => {
  vi.resetAllMocks();
  db.product.findFirst.mockResolvedValue({ id: "p1" });
  db.productVariant.updateMany.mockResolvedValue({ count: 1 });
});

describe("setProductStock", () => {
  it("marks one size sold out", async () => {
    expect(await setProductStock({ tenantId: "t1", storeId: "s1", productId: "p1", label: "XL", inStock: false })).toEqual({ ok: true, changed: 1 });
    expect(db.product.findFirst).toHaveBeenCalledWith({ where: { id: "p1", store: { tenantId: "t1", id: "s1" } }, select: { id: true } });
    expect(db.productVariant.updateMany).toHaveBeenCalledWith({ where: { productId: "p1", label: "XL", inStock: true }, data: { inStock: false } });
  });

  it("takes the whole product when there is no size", async () => {
    for (const label of [undefined, null, ""]) await setProductStock({ tenantId: "t1", productId: "p1", label, inStock: true });
    for (const [args] of db.productVariant.updateMany.mock.calls) expect(args).toEqual({ where: { productId: "p1", inStock: false }, data: { inStock: true } });
    expect(db.productVariant.updateMany).toHaveBeenCalledTimes(3);
  });

  it("reports zero when nothing needed changing", async () => {
    db.productVariant.updateMany.mockResolvedValue({ count: 0 });
    expect(await setProductStock({ tenantId: "t1", productId: "p1", inStock: false })).toEqual({ ok: true, changed: 0 });
  });

  it("writes nothing for another tenant's product", async () => {
    db.product.findFirst.mockResolvedValue(null);
    expect(await setProductStock({ tenantId: "t2", productId: "p1", inStock: false })).toEqual({ ok: false, reason: "not_found" });
    expect(db.productVariant.updateMany).not.toHaveBeenCalled();
  });
});
