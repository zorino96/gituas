import { beforeEach, describe, expect, it, vi } from "vitest";

const ws = { id: "t1", role: "OWNER" as "OWNER" | "MEMBER" };
const db = {
  order: { findFirst: vi.fn(), updateMany: vi.fn() },
};

vi.mock("@/lib/db", () => ({ db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/orders/notice", () => ({ noticeOrderStatusChange: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ws }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const { setCodOutcomeAction } = await import("@/app/app/orders/actions");

beforeEach(() => {
  vi.clearAllMocks();
  ws.role = "OWNER";
  db.order.findFirst.mockResolvedValue({ status: "SENT" });
  db.order.updateMany.mockResolvedValue({ count: 1 });
});

describe("setCodOutcomeAction", () => {
  it("marks a sent order, scoped to the session's workspace", async () => {
    expect(await setCodOutcomeAction("o1", "REFUSED")).toEqual({ ok: true, id: "o1" });
    expect(db.order.findFirst).toHaveBeenCalledWith({ where: { id: "o1", tenantId: "t1" }, select: { status: true } });
    const call = db.order.updateMany.mock.calls[0][0];
    expect(call.where).toMatchObject({ id: "o1", tenantId: "t1", status: { in: ["SENT", "RETURNED", "CANCELLED"] } });
    expect(call.data).toMatchObject({ codOutcome: "REFUSED" });
    expect(call.data.codOutcomeAt).toBeInstanceOf(Date);
  });

  it("refuses an order that is still new, confirmed or delivered", async () => {
    for (const status of ["NEW", "CONFIRMED", "DELIVERED"]) {
      db.order.findFirst.mockResolvedValue({ status });
      expect((await setCodOutcomeAction("o1", "NOT_COLLECTED")).ok).toBe(false);
    }
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it("refuses an unknown outcome, someone else's order and a role that may not engage", async () => {
    expect((await setCodOutcomeAction("o1", "BAD")).ok).toBe(false);
    db.order.findFirst.mockResolvedValue(null);
    expect((await setCodOutcomeAction("o9", "REFUSED")).ok).toBe(false);
    ws.role = "MEMBER";
    expect((await setCodOutcomeAction("o1", "REFUSED")).ok).toBe(false);
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it("clears the mark (undo) inside the workspace, whatever the status", async () => {
    expect(await setCodOutcomeAction("o1", null)).toEqual({ ok: true, id: "o1" });
    expect(db.order.updateMany).toHaveBeenCalledWith({ where: { id: "o1", tenantId: "t1" }, data: { codOutcome: null, codOutcomeAt: null } });
    db.order.updateMany.mockResolvedValue({ count: 0 });
    expect((await setCodOutcomeAction("other", null)).ok).toBe(false);
  });
});
