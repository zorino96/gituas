import { beforeEach, describe, expect, it, vi } from "vitest";

type Any = Record<string, any>;
const state = { threads: [] as Any[], runs: [] as Any[], messages: [] as Any[], calls: [] as Any[] };

vi.mock("@/lib/db", () => ({
  db: {
    chatThread: {
      findMany: async (args: Any) => {
        state.calls.push({ model: "thread", where: args.where });
        return state.threads.filter((t) => t.tenantId === args.where.tenantId && t.userId === args.where.userId);
      },
      updateMany: async (args: Any) => {
        const hit = state.threads.filter((t) => t.id === args.where.id && t.tenantId === args.where.tenantId && t.userId === args.where.userId);
        for (const t of hit) Object.assign(t, args.data);
        return { count: hit.length };
      },
    },
    // Reads the same where the store sends: PROPOSED needs expiresAt > now, RUNNING needs decidedAt >= the stale limit.
    chatRun: {
      findMany: async (args: Any) => {
        const ids: string[] = args.where.threadId.in;
        const [prop, runn] = args.where.OR;
        return state.runs.filter(
          (r) =>
            ids.includes(r.threadId) &&
            ((r.status === prop.status && r.expiresAt.getTime() > prop.expiresAt.gt.getTime()) || (r.status === runn.status && r.decidedAt && r.decidedAt.getTime() >= runn.decidedAt.gte.getTime())),
        );
      },
    },
    chatMessage: {
      findFirst: async (args: Any) => state.messages.filter((m) => m.threadId === args.where.threadId).sort((a, b) => b.seq - a.seq)[0] ?? null,
    },
  },
}));

import { listThreads, markThreadSeen, threadStatus } from "@/lib/chat/store";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const at = (s: number) => new Date(NOW + s * 1000);
const base = { busyUntil: null, lastMessageAt: at(-60), lastSeenAt: at(-120), running: false, proposed: false, lastRole: "assistant" };

describe("threadStatus", () => {
  it("RUNNING while busyUntil is in the future, IDLE once it passed", () => {
    expect(threadStatus({ ...base, busyUntil: at(30) }, NOW)).toBe("RUNNING");
    expect(threadStatus({ ...base, busyUntil: at(-1), lastSeenAt: at(-30) }, NOW)).toBe("IDLE");
  });
  it("RUNNING while a confirmed card or background job runs", () => {
    expect(threadStatus({ ...base, running: true }, NOW)).toBe("RUNNING");
  });
  it("NEEDS_APPROVAL when a card waits for Confirm", () => {
    expect(threadStatus({ ...base, proposed: true }, NOW)).toBe("NEEDS_APPROVAL");
  });
  it("RUNNING wins over NEEDS_APPROVAL, and both win over DONE_UNSEEN", () => {
    expect(threadStatus({ ...base, busyUntil: at(10), proposed: true }, NOW)).toBe("RUNNING");
    expect(threadStatus({ ...base, proposed: true }, NOW)).toBe("NEEDS_APPROVAL");
  });
  it("DONE_UNSEEN when the assistant spoke last, after the last visit", () => {
    expect(threadStatus(base, NOW)).toBe("DONE_UNSEEN");
  });
  it("IDLE when seen after the last message, when the person spoke last, or when never opened (null)", () => {
    expect(threadStatus({ ...base, lastSeenAt: at(-10) }, NOW)).toBe("IDLE");
    expect(threadStatus({ ...base, lastRole: "user" }, NOW)).toBe("IDLE");
    expect(threadStatus({ ...base, lastSeenAt: null }, NOW)).toBe("IDLE");
  });
});

describe("listThreads", () => {
  const who = { tenantId: "t1", userId: "u1" };
  const thread = (id: string, o: Any = {}) => ({ id, tenantId: "t1", userId: "u1", title: id, pinned: false, lastMessageAt: new Date(), busyUntil: null, lastSeenAt: null, ...o });
  beforeEach(() => {
    state.threads = [];
    state.runs = [];
    state.messages = [];
    state.calls = [];
  });

  it("returns the four states from server data", async () => {
    const now = Date.now();
    const d = (s: number) => new Date(now + s * 1000);
    state.threads = [
      thread("run", { busyUntil: d(40) }),
      thread("appr"),
      thread("done", { lastMessageAt: d(-60), lastSeenAt: d(-600) }),
      thread("idle", { lastMessageAt: d(-600), lastSeenAt: d(-60) }),
    ];
    state.runs = [{ threadId: "appr", status: "PROPOSED", expiresAt: d(600), decidedAt: null }];
    state.messages = [{ threadId: "done", seq: 2, role: "assistant" }, { threadId: "done", seq: 1, role: "user" }];
    const out = await listThreads(who);
    expect(Object.fromEntries(out.map((t) => [t.id, t.status]))).toEqual({ run: "RUNNING", appr: "NEEDS_APPROVAL", done: "DONE_UNSEEN", idle: "IDLE" });
  });

  it("an expired PROPOSED card no longer needs approval", async () => {
    state.threads = [thread("a")];
    state.runs = [{ threadId: "a", status: "PROPOSED", expiresAt: new Date(Date.now() - 1000), decidedAt: null }];
    expect((await listThreads(who))[0].status).toBe("IDLE");
  });

  it("a confirmed card still running keeps the thread RUNNING; a cut-off one (over 3 min) does not", async () => {
    state.threads = [thread("a"), thread("b")];
    state.runs = [
      { threadId: "a", status: "RUNNING", expiresAt: new Date(), decidedAt: new Date(Date.now() - 20_000) },
      { threadId: "b", status: "RUNNING", expiresAt: new Date(), decidedAt: new Date(Date.now() - 10 * 60_000) },
    ];
    const out = await listThreads(who);
    expect(out.find((t) => t.id === "a")?.status).toBe("RUNNING");
    expect(out.find((t) => t.id === "b")?.status).toBe("IDLE");
  });

  it("scopes the query to the person and the workspace; another user's or tenant's thread never appears", async () => {
    state.threads = [thread("mine"), thread("other-user", { userId: "u2" }), thread("other-tenant", { tenantId: "t2" })];
    const out = await listThreads(who);
    expect(out.map((t) => t.id)).toEqual(["mine"]);
    expect(state.calls[0].where).toMatchObject({ tenantId: "t1", userId: "u1" });
  });
});

describe("markThreadSeen", () => {
  it("marks only the person's own thread", async () => {
    state.threads = [{ id: "x", tenantId: "t1", userId: "u1", lastSeenAt: null }];
    expect(await markThreadSeen("x", { tenantId: "t2", userId: "u1" }, NOW)).toBe(false);
    expect(await markThreadSeen("x", { tenantId: "t1", userId: "u1" }, NOW)).toBe(true);
    expect(state.threads[0].lastSeenAt).toEqual(new Date(NOW));
  });
});
