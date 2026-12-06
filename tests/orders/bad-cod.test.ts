import { beforeEach, describe, expect, it, vi } from "vitest";

const db = {
  order: { findMany: vi.fn() },
  store: { count: vi.fn() },
};
vi.mock("@/lib/db", () => ({ db }));

const { canMarkCod, isCodOutcome, loadBadCod, openOrdersWithBadCod, priorBadCodCount } = await import("@/lib/orders/bad-cod");
const { normalizePhone } = await import("@/lib/merchant/phone");

const P = "9647501234567";
const flag = (id: string, storeId: string | null, phone: string | null = P) => ({ id, storeId, phone });

beforeEach(() => vi.clearAllMocks());

describe("priorBadCodCount: per shop only", () => {
  it("counts earlier marked orders of the same number in the same store", () => {
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: P }, [flag("a", "s1"), flag("b", "s1")], 2)).toBe(2);
  });

  it("never matches another store of the same workspace", () => {
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: P }, [flag("a", "s2")], 2)).toBe(0);
    expect(priorBadCodCount({ id: "new", storeId: "s2", phone: P }, [flag("a", "s1")], 2)).toBe(0);
  });

  it("ignores other numbers and an order without a phone", () => {
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: P }, [flag("a", "s1", "9647709999999")], 1)).toBe(0);
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: null }, [flag("a", "s1", null)], 1)).toBe(0);
  });

  it("does not count the order itself", () => {
    expect(priorBadCodCount({ id: "a", storeId: "s1", phone: P }, [flag("a", "s1")], 1)).toBe(0);
  });

  it("lets an order or a mark without a store belong to the shop only when the workspace has exactly one store", () => {
    expect(priorBadCodCount({ id: "new", storeId: null, phone: P }, [flag("a", "s1")], 1)).toBe(1);
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: P }, [flag("a", null)], 1)).toBe(1);
    expect(priorBadCodCount({ id: "new", storeId: null, phone: P }, [flag("a", "s1")], 2)).toBe(0);
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: P }, [flag("a", null)], 2)).toBe(0);
    expect(priorBadCodCount({ id: "new", storeId: null, phone: P }, [flag("a", null)], 2)).toBe(0);
  });
});

describe("phone matching", () => {
  it("every way of writing one Iraqi mobile lands on the same stored digits", () => {
    const forms = ["0750 123 4567", "+964 750 123 4567", "00964-750-123-4567", "٠٧٥٠١٢٣٤٥٦٧", "750 123 4567"];
    const digits = forms.map((f) => {
      const r = normalizePhone(f);
      return r.ok ? r.digits : null;
    });
    expect(new Set(digits)).toEqual(new Set([P]));
    expect(priorBadCodCount({ id: "new", storeId: "s1", phone: digits[0] }, [flag("a", "s1", digits[3])], 1)).toBe(1);
  });
});

describe("the rules for the mark", () => {
  it("accepts only the two outcomes", () => {
    expect(isCodOutcome("REFUSED")).toBe(true);
    expect(isCodOutcome("NOT_COLLECTED")).toBe(true);
    expect(isCodOutcome("BAD")).toBe(false);
    expect(isCodOutcome(null)).toBe(false);
  });

  it("allows marking only for sent, returned and canceled orders", () => {
    expect(["NEW", "CONFIRMED", "SENT", "DELIVERED", "RETURNED", "CANCELLED"].filter(canMarkCod)).toEqual(["SENT", "RETURNED", "CANCELLED"]);
  });
});

describe("the reads stay inside one workspace", () => {
  it("loadBadCod asks for this tenant's marked orders and stores only", async () => {
    db.order.findMany.mockResolvedValue([flag("a", "s1")]);
    db.store.count.mockResolvedValue(2);
    expect(await loadBadCod("t1")).toEqual({ flagged: [flag("a", "s1")], storeCount: 2 });
    expect(db.order.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", codOutcome: { not: null } });
    expect(db.store.count).toHaveBeenCalledWith({ where: { tenantId: "t1" } });
  });

  it("openOrdersWithBadCod counts open orders of a marked number in the same shop and reads nothing when nothing is marked", async () => {
    db.order.findMany.mockResolvedValueOnce([]);
    db.store.count.mockResolvedValue(2);
    expect(await openOrdersWithBadCod("t1")).toBe(0);
    expect(db.order.findMany).toHaveBeenCalledTimes(1);

    db.order.findMany
      .mockResolvedValueOnce([flag("a", "s1")])
      .mockResolvedValueOnce([flag("o1", "s1"), flag("o2", "s2"), flag("o3", "s1", P)]);
    expect(await openOrdersWithBadCod("t1")).toBe(2);
    const where = db.order.findMany.mock.calls[2][0].where;
    expect(where).toMatchObject({ tenantId: "t1", status: { in: ["NEW", "CONFIRMED"] }, phone: { in: [P] } });
  });
});
