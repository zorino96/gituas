import { describe, expect, it, vi } from "vitest";

type Any = Record<string, any>;
const NOW = Date.parse("2026-12-03T12:00:00Z");
const jobs: Any[] = [];

vi.mock("@/lib/db", () => ({
  db: {
    chatThread: {
      findMany: async () => [
        { id: "a", title: "A", pinned: false, lastMessageAt: new Date(NOW - 5000), busyUntil: null, lastSeenAt: null },
        { id: "b", title: "B", pinned: false, lastMessageAt: new Date(NOW - 5000), busyUntil: null, lastSeenAt: null },
      ],
    },
    chatRun: { findMany: async () => [] },
    chatMessage: { findFirst: async () => null },
    // Applies the same where the store sends: not done, and (started within 3 h) or (a post due about now).
    chatJob: {
      findMany: async (args: Any) => {
        const w = args.where;
        const [video, post] = w.OR;
        return jobs.filter(
          (j) =>
            w.threadId.in.includes(j.threadId) &&
            j.doneAt === null &&
            ((video.dueAt === null && j.dueAt === null && j.createdAt > video.createdAt.gt) || (j.dueAt && j.dueAt <= post.dueAt.lte && j.dueAt > post.dueAt.gt)),
        );
      },
    },
  },
}));

import { listThreads } from "@/lib/chat/store";

const who = { tenantId: "t1", userId: "u1" };
const job = (o: Any) => ({ doneAt: null, dueAt: null, createdAt: new Date(NOW - 60_000), ...o });

describe("a thread with a long job", () => {
  it("is RUNNING while a video is pending, and IDLE when nothing is", async () => {
    jobs.length = 0;
    jobs.push(job({ threadId: "a" }));
    const real = Date.now;
    Date.now = () => NOW;
    try {
      const list = await listThreads(who);
      expect(list.find((t) => t.id === "a")?.status).toBe("RUNNING");
      expect(list.find((t) => t.id === "b")?.status).toBe("IDLE");
    } finally {
      Date.now = real;
    }
  });

  it("a post due in two days does not make its thread running, one due now does, a finished job never", async () => {
    const real = Date.now;
    Date.now = () => NOW;
    try {
      jobs.length = 0;
      jobs.push(job({ threadId: "a", dueAt: new Date(NOW + 2 * 24 * 3600_000) }), job({ threadId: "b", dueAt: new Date(NOW + 60_000) }));
      let list = await listThreads(who);
      expect(list.find((t) => t.id === "a")?.status).toBe("IDLE");
      expect(list.find((t) => t.id === "b")?.status).toBe("RUNNING");
      jobs.length = 0;
      jobs.push(job({ threadId: "a", doneAt: new Date(NOW) }));
      list = await listThreads(who);
      expect(list.find((t) => t.id === "a")?.status).toBe("IDLE");
    } finally {
      Date.now = real;
    }
  });
});
