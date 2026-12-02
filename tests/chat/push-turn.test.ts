import { beforeEach, describe, expect, it, vi } from "vitest";

// D7: a turn that ends while no screen listens pushes "finished" or "needs approval"; a listening screen, a failed turn or a failing push change nothing.

const m = vi.hoisted(() => ({
  claimSlot: vi.fn(),
  refundSlot: vi.fn(),
  takeDaily: vi.fn(),
  lockThread: vi.fn(),
  unlockThread: vi.fn(),
  countRunningThreads: vi.fn(),
  runTurn: vi.fn(),
}));

vi.mock("@/lib/ai/chat", () => ({ chatStep: vi.fn() }));
vi.mock("@/lib/ai/for-store", () => ({ aiForTenant: async () => ({ meter: undefined }) }));
vi.mock("@/lib/ai/slots", () => ({ claimSlot: m.claimSlot, refundSlot: m.refundSlot, slotsUsed: async () => ({ day: 0, month: 0 }), takeDaily: m.takeDaily }));
vi.mock("@/lib/ai/meter", () => ({ OPTIONAL_SHARE: 0.5, spentOf: async () => ({ total: 0, opus: 0 }) }));
vi.mock("@/lib/billing/trial", () => ({ newsroomAccess: () => ({ active: true, reason: "paid", daysLeft: 30 }) }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: async () => ({ aiUsd: 5 }) }));
vi.mock("@/lib/coach/enabled", () => ({ coachEnabled: () => false }));
vi.mock("@/lib/chat/snapshot", () => ({ snapshotFor: async () => "" }));
vi.mock("@/lib/chat/registry", () => ({ toolsFor: () => [] }));
vi.mock("@/lib/chat/tools", () => ({ ALL_TOOLS: [] }));
vi.mock("@/lib/chat/title", () => ({ titleFor: async () => null }));
vi.mock("@/lib/chat/loop", () => ({ quickTitle: () => "t", runQuick: vi.fn(), runTurn: m.runTurn }));
vi.mock("@/lib/chat/store", () => ({
  attachmentsOf: () => [],
  countRunningThreads: m.countRunningThreads,
  createThread: async () => ({ id: "th1", title: "x" }),
  getAutonomy: async () => "ask",
  getOwnThread: async (id: string) => ({ id, title: "x" }),
  isOwnAttachment: () => false,
  loadMessages: async () => [],
  lockThread: m.lockThread,
  nextAttachmentId: () => "a1",
  runsOfThread: async () => [],
  setTitle: vi.fn(),
  unlockThread: m.unlockThread,
}));
vi.mock("@/lib/db", () => ({
  db: { tenant: { findUnique: async () => null }, oAuthCredential: { findMany: async () => [] }, store: { findMany: async () => [] } },
}));


import { executeChatRequest, type ServiceDeps } from "@/lib/chat/turn";
import type { ChatEvent } from "@/lib/chat/types";

const actor = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "ckb" } as never;
const body = { workspaceId: "t1", threadId: "th1", text: "hello" };
const notify = vi.fn();
const mk = (attached?: () => boolean): ServiceDeps => ({ step: vi.fn(), now: () => 1_000, tools: [], snapshot: async () => "", attached, notify }) as unknown as ServiceDeps;
const run = async (d: ServiceDeps): Promise<ChatEvent[]> => {
  const ev: ChatEvent[] = [];
  await executeChatRequest(actor, body, (e) => ev.push(e), d);
  return ev;
};

beforeEach(() => {
  vi.resetAllMocks();
  m.claimSlot.mockResolvedValue({ ok: true });
  m.refundSlot.mockResolvedValue(undefined);
  m.takeDaily.mockResolvedValue(1);
  m.lockThread.mockResolvedValue(true);
  m.unlockThread.mockResolvedValue(undefined);
  m.countRunningThreads.mockResolvedValue(1);
  m.runTurn.mockResolvedValue({ answered: true, pending: 0 });
  notify.mockResolvedValue(true);
});

describe("push when a run ends", () => {
  it("sends nothing while the stream is attached (or when the caller does not say)", async () => {
    await run(mk(() => true));
    await run(mk(undefined));
    expect(notify).not.toHaveBeenCalled();
  });

  it("sends 'done' when the screen is gone, for this person, workspace and thread", async () => {
    await run(mk(() => false));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({ userId: "u1", tenantId: "t1", lang: "ckb" }, { id: "th1", title: "x" }, "done");
  });

  it("sends 'approval' when a card still waits", async () => {
    m.runTurn.mockResolvedValue({ answered: true, pending: 2 });
    await run(mk(() => false));
    expect(notify).toHaveBeenCalledWith(expect.anything(), expect.anything(), "approval");
  });

  it("sends nothing for a turn that failed", async () => {
    m.runTurn.mockResolvedValue({ answered: false, error: "unavailable" });
    await run(mk(() => false));
    expect(notify).not.toHaveBeenCalled();
  });

  it("a push that throws or rejects never fails the turn: done is emitted and the lock is released", async () => {
    notify.mockRejectedValue(new Error("push down"));
    const ev = await run(mk(() => false));
    expect(ev.some((e) => e.t === "done")).toBe(true);
    expect(ev.some((e) => e.t === "error")).toBe(false);
    expect(m.unlockThread).toHaveBeenCalledWith("th1");
    notify.mockImplementation(() => {
      throw new Error("sync");
    });
    const ev2 = await run(mk(() => false));
    expect(ev2.some((e) => e.t === "error")).toBe(false);
  });
});
