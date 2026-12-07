import { beforeEach, describe, expect, it, vi } from "vitest";

// D3: a workspace runs at most CHAT_MAX_PARALLEL typed turns at once. The next is refused with busy_workspace, its lock is released and
// its chat place is given back (no double claim); a turn under the cap runs, is saved by the loop and always releases its lock.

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

import { LIMITS, maxParallel } from "@/lib/chat/budget";
import { executeChatRequest, type ServiceDeps } from "@/lib/chat/turn";
import type { ChatEvent } from "@/lib/chat/types";

const actor = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" } as never;
const deps = { step: vi.fn(), now: () => 1_000, tools: [], snapshot: async () => "" } as unknown as ServiceDeps;
const body = { workspaceId: "t1", threadId: "th1", text: "hello" };

async function run(): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  await executeChatRequest(actor, body, (e) => events.push(e), deps);
  return events;
}

beforeEach(() => {
  vi.resetAllMocks();
  m.claimSlot.mockResolvedValue({ ok: true });
  m.refundSlot.mockResolvedValue(undefined);
  m.takeDaily.mockResolvedValue(1);
  m.lockThread.mockResolvedValue(true);
  m.unlockThread.mockResolvedValue(undefined);
  m.runTurn.mockResolvedValue({ answered: true });
});

describe("maxParallel", () => {
  it("defaults to 3 and takes CHAT_MAX_PARALLEL between 1 and 10 only", () => {
    expect(LIMITS.maxParallel).toBe(3);
    expect(maxParallel(undefined)).toBe(3);
    expect(maxParallel("2")).toBe(2);
    expect(maxParallel("0")).toBe(3);
    expect(maxParallel("99")).toBe(3);
    expect(maxParallel("abc")).toBe(3);
  });
});

describe("the workspace's parallel cap", () => {
  it("runs a turn while the workspace is at the cap (this thread counted) and releases the lock after", async () => {
    m.countRunningThreads.mockResolvedValue(3);
    const ev = await run();
    expect(ev.some((e) => e.t === "error")).toBe(false);
    expect(m.runTurn).toHaveBeenCalledTimes(1);
    expect(m.refundSlot).not.toHaveBeenCalled();
    expect(m.unlockThread).toHaveBeenCalledWith("th1");
  });

  it("refuses the next one with busy_workspace, gives the place back once, frees the lock and does no work", async () => {
    m.countRunningThreads.mockResolvedValue(4);
    const ev = await run();
    expect(ev.find((e) => e.t === "error")).toMatchObject({ t: "error", code: "busy_workspace" });
    expect(m.runTurn).not.toHaveBeenCalled();
    expect(m.claimSlot).toHaveBeenCalledTimes(1);
    expect(m.refundSlot).toHaveBeenCalledTimes(1);
    expect(m.takeDaily).not.toHaveBeenCalled(); // a free give-back never spends the daily refund fence
    expect(m.unlockThread).toHaveBeenCalledWith("th1");
  });

  it("two threads started back to back both run and both release their locks", async () => {
    m.countRunningThreads.mockResolvedValue(2);
    await Promise.all([run(), run()]);
    expect(m.runTurn).toHaveBeenCalledTimes(2);
    expect(m.unlockThread).toHaveBeenCalledTimes(2);
  });

  it("a thread whose own lock is taken is refused as busy, not busy_workspace, and its place returns", async () => {
    m.lockThread.mockResolvedValue(false);
    const ev = await run();
    expect(ev.find((e) => e.t === "error")).toMatchObject({ code: "busy" });
    expect(m.countRunningThreads).not.toHaveBeenCalled();
    expect(m.refundSlot).toHaveBeenCalledTimes(1);
  });

  it("gives the place back for free when the danger filter refused the words (no model was called, nothing was paid)", async () => {
    m.countRunningThreads.mockResolvedValue(1);
    m.runTurn.mockResolvedValue({ answered: true, screened: true });
    const ev = await run();
    expect(ev.some((e) => e.t === "error")).toBe(false);
    expect(m.refundSlot).toHaveBeenCalledTimes(1);
    expect(m.takeDaily).not.toHaveBeenCalled();
  });
});
