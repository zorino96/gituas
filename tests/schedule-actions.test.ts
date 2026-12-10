import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(),
  ws: { id: "t1", role: "OWNER" } as { id: string; role: string } | null,
}));

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { scheduledPost: { findMany: m.findMany, updateMany: m.updateMany } } }));
vi.mock("@/lib/billing/limits", () => ({ assertWithin: vi.fn(), LimitReached: class extends Error {}, limitMessage: vi.fn(), newsroomFrozenError: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => m.ws }));

import { dismissScheduledAction, listScheduled } from "@/app/app/publish/schedule-actions";

const row = (id: string, status: string, runAt: string) => ({ id, runAt: new Date(runAt), input: { caption: id, targets: ["FB"] }, status, lastError: null });

beforeEach(() => {
  m.findMany.mockReset();
  m.updateMany.mockReset();
  m.ws = { id: "t1", role: "OWNER" };
});

describe("listScheduled", () => {
  it("returns upcoming posts soonest first (cap 100), then the latest failed ones (cap 20)", async () => {
    m.findMany.mockImplementation(async (a: { where: { status: unknown } }) =>
      a.where.status === "FAILED" ? [row("f1", "FAILED", "2026-01-01T00:00:00Z")] : [row("p1", "PENDING", "2026-02-01T00:00:00Z"), row("p2", "RUNNING", "2026-03-01T00:00:00Z")],
    );
    const rows = await listScheduled();
    expect(rows.map((r) => r.id)).toEqual(["p1", "p2", "f1"]);
    const calls = m.findMany.mock.calls.map((c) => c[0]);
    const up = calls.find((c) => c.where.status.in);
    const fl = calls.find((c) => c.where.status === "FAILED");
    expect(up).toMatchObject({ orderBy: { runAt: "asc" }, take: 100, where: { tenantId: "t1", status: { in: ["PENDING", "RUNNING"] } } });
    expect(fl).toMatchObject({ orderBy: { runAt: "desc" }, take: 20, where: { tenantId: "t1" } });
  });
});

describe("dismissScheduledAction", () => {
  it("marks only this workspace's FAILED row CANCELLED", async () => {
    m.updateMany.mockResolvedValue({ count: 1 });
    expect(await dismissScheduledAction("x")).toEqual({ ok: true });
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: "x", tenantId: "t1", status: "FAILED" }, data: { status: "CANCELLED" } });
  });
  it("fails when the row is not a failed row of this workspace", async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    expect((await dismissScheduledAction("x")).ok).toBe(false);
  });
  it("refuses a role that cannot publish and a signed-out caller, without touching the db", async () => {
    m.ws = { id: "t1", role: "VIEWER" };
    expect((await dismissScheduledAction("x")).ok).toBe(false);
    m.ws = null;
    expect((await dismissScheduledAction("x")).ok).toBe(false);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
});
