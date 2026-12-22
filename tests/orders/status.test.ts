import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; tenantId: string; storeId: string; status: string; note: string | null };
let rows: Row[] = [];

/** Just enough of Prisma's where: equality, null, and `{ in: [...] }`. */
const matches = (row: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([key, want]) => {
    const have = row[key as keyof Row];
    return want && typeof want === "object" ? (want as { in: unknown[] }).in.includes(have) : have === want;
  });

const db = {
  order: {
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const row = rows.find((r) => matches(r, where));
      return row ? { ...row } : null;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
  },
};

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/orders/notice", () => ({ noticeOrderStatusChange: vi.fn() }));

const { changeOrderStatus, markOrderForReview } = await import("@/lib/orders/status");
const { noticeOrderStatusChange } = await import("@/lib/orders/notice");

const base = { tenantId: "t1", orderId: "o1" };

beforeEach(() => {
  vi.clearAllMocks();
  rows = [{ id: "o1", tenantId: "t1", storeId: "s1", status: "NEW", note: null }];
});

describe("changeOrderStatus", () => {
  it("changes the status and sends one notice", async () => {
    expect(await changeOrderStatus({ ...base, status: "CONFIRMED", from: ["NEW"] })).toEqual({ ok: true, changed: true, previous: "NEW", status: "CONFIRMED" });
    expect(rows[0].status).toBe("CONFIRMED");
    expect(noticeOrderStatusChange).toHaveBeenCalledExactlyOnceWith("t1", "o1", "NEW", "CONFIRMED");
  });

  it("without from, queries by id and tenant only", async () => {
    await changeOrderStatus({ ...base, status: "SENT" });
    expect(db.order.updateMany).toHaveBeenCalledWith({ where: { id: "o1", tenantId: "t1" }, data: { status: "SENT" } });
  });

  it("sends no notice on a second identical call, with or without from", async () => {
    await changeOrderStatus({ ...base, status: "CONFIRMED", from: ["NEW"] });
    vi.mocked(noticeOrderStatusChange).mockClear();
    expect(await changeOrderStatus({ ...base, status: "CONFIRMED", from: ["NEW"] })).toEqual({ ok: true, changed: false, previous: "CONFIRMED", status: "CONFIRMED" });
    expect(await changeOrderStatus({ ...base, status: "CONFIRMED" })).toMatchObject({ ok: true, changed: false });
    expect(noticeOrderStatusChange).not.toHaveBeenCalled();
  });

  it("refuses a wrong from and leaves the order alone", async () => {
    rows[0].status = "CANCELLED";
    expect(await changeOrderStatus({ ...base, status: "DELIVERED", from: ["CONFIRMED", "SENT"] })).toEqual({ ok: false, reason: "wrong_state", status: "CANCELLED" });
    expect(rows[0].status).toBe("CANCELLED");
    expect(noticeOrderStatusChange).not.toHaveBeenCalled();
  });

  it("does not see another tenant's or another store's order", async () => {
    expect(await changeOrderStatus({ ...base, tenantId: "t2", status: "SENT" })).toEqual({ ok: false, reason: "not_found" });
    expect(await changeOrderStatus({ ...base, tenantId: "t2", status: "SENT", from: ["NEW"] })).toEqual({ ok: false, reason: "not_found" });
    expect(await changeOrderStatus({ ...base, storeId: "s2", status: "SENT", from: ["NEW"] })).toEqual({ ok: false, reason: "not_found" });
    expect(rows[0].status).toBe("NEW");
    expect(noticeOrderStatusChange).not.toHaveBeenCalled();
  });
});

describe("markOrderForReview", () => {
  const review = { ...base, storeId: "s1", line: "[review] 12:00", marks: ["[review]", "[check]"] };

  it("puts the line above the old note and changes nothing else", async () => {
    rows[0].note = "call first";
    expect(await markOrderForReview(review)).toEqual({ ok: true, changed: true });
    expect(rows[0]).toMatchObject({ note: "[review] 12:00\ncall first", status: "NEW" });
    expect(noticeOrderStatusChange).not.toHaveBeenCalled();
  });

  it("writes only once, whichever of the marks is already there", async () => {
    await markOrderForReview(review);
    expect(await markOrderForReview(review)).toEqual({ ok: true, changed: false });
    expect(rows[0].note).toBe("[review] 12:00");
    rows[0].note = "[check] old";
    expect(await markOrderForReview(review)).toEqual({ ok: true, changed: false });
    expect(db.order.updateMany).toHaveBeenCalledTimes(1);
  });

  it("clips to 500 code points and keeps the marker", async () => {
    rows[0].note = "😀".repeat(500);
    await markOrderForReview(review);
    expect(Array.from(rows[0].note!)).toHaveLength(500);
    expect(rows[0].note!.startsWith("[review] 12:00\n😀")).toBe(true);
  });

  it("guards the write with the old note, so a note edited meanwhile is not lost", async () => {
    db.order.findFirst.mockImplementationOnce(async () => {
      const stale = { ...rows[0] };
      rows[0].note = "typed in the app";
      return stale;
    });
    expect(await markOrderForReview(review)).toEqual({ ok: true, changed: true });
    expect(rows[0].note).toBe("[review] 12:00\ntyped in the app");
  });

  it("does not mark another tenant's order", async () => {
    expect(await markOrderForReview({ ...review, tenantId: "t2" })).toEqual({ ok: false, reason: "not_found" });
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });
});
