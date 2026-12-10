import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ order: { groupBy: vi.fn(), count: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));

import { cityRowsFromGroups, loadOrderStats } from "@/lib/orders/page-stats";
import { ordersByCity, weekReport } from "@/lib/orders/stats";

const DAY = 86_400_000;
const now = Date.parse("2026-10-11T12:00:00Z");

describe("order stats are counted in the database but read the same", () => {
  beforeEach(() => vi.resetAllMocks());

  it("city rows from groups equal ordersByCity over the same orders", () => {
    const orders = [
      { city: "erbil", amountMinor: 100, status: "NEW" },
      { city: "erbil", amountMinor: 50, status: "DELIVERED" },
      { city: null, amountMinor: 70, status: "NEW" },
      { city: "nowhere", amountMinor: 30, status: "SENT" },
      { city: "duhok", amountMinor: 999, status: "CANCELLED" },
    ];
    const groups = [
      { city: "erbil", _count: { _all: 2 }, _sum: { amountMinor: 150 } },
      { city: null, _count: { _all: 1 }, _sum: { amountMinor: 70 } },
      { city: "nowhere", _count: { _all: 1 }, _sum: { amountMinor: 30 } },
    ];
    for (const lang of ["ckb", "ar", "en"] as const) expect(cityRowsFromGroups(groups, lang)).toEqual(ordersByCity(orders, lang));
  });

  it("the week report from groups equals weekReport over the same orders", async () => {
    const o = (daysAgo: number, status = "NEW", productName = "A", amountMinor = 10000, currency = "IQD") => ({ createdAt: new Date(now - daysAgo * DAY), amountMinor, currency, status, productName });
    const all = [o(1), o(2, "DELIVERED", "B"), o(3), o(4, "CANCELLED"), o(5, "RETURNED", "B"), o(8), o(9, "CANCELLED"), o(20), o(2, "NEW", "A", 5, "USD")];
    db.order.groupBy.mockImplementation(async (q: { by: string[] }) =>
      q.by.length === 2
        ? [{ currency: "IQD", city: "erbil", _count: { _all: 3 }, _sum: { amountMinor: 1 } }]
        : [
            { currency: "IQD", productName: "A", status: "NEW", _count: { _all: 2 }, _sum: { amountMinor: 20000 } },
            { currency: "IQD", productName: "B", status: "DELIVERED", _count: { _all: 1 }, _sum: { amountMinor: 10000 } },
            { currency: "USD", productName: "A", status: "NEW", _count: { _all: 1 }, _sum: { amountMinor: 5 } },
            { currency: "IQD", productName: "A", status: "CANCELLED", _count: { _all: 1 }, _sum: { amountMinor: 10000 } },
            { currency: "IQD", productName: "B", status: "RETURNED", _count: { _all: 1 }, _sum: { amountMinor: 10000 } },
          ],
    );
    db.order.count.mockResolvedValue(1);
    const { week, cityCards } = await loadOrderStats("t1", "en", now);
    expect(week).toEqual(weekReport(all, now));
    expect(cityCards).toEqual([{ currency: "IQD", rows: [{ city: "Erbil", count: 3, totalMinor: 1 }] }]);
  });

  it("asks the database for aggregates only, scoped to the workspace, with no row read", async () => {
    db.order.groupBy.mockResolvedValue([]);
    db.order.count.mockResolvedValue(0);
    const r = await loadOrderStats("t1", "ckb", now);
    expect(r).toEqual({ cityCards: [], week: { orders: 0, prevOrders: 0, totals: {}, topProduct: null, cancelled: 0 } });
    for (const c of db.order.groupBy.mock.calls) expect(c[0].where.tenantId).toBe("t1");
    expect(db.order.groupBy.mock.calls[0][0].where.status).toEqual({ notIn: ["CANCELLED", "RETURNED"] });
  });
});
