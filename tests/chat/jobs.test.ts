import { beforeEach, describe, expect, it, vi } from "vitest";

type Any = Record<string, any>;
const state = { batches: [] as Any[], jobs: [] as Any[], videos: [] as Any[], posts: [] as Any[], threads: [] as Any[], appended: [] as Any[], videoWhere: [] as Any[] };

vi.mock("@/lib/db", () => ({
  db: {
    chatThread: {
      count: async (a: Any) => state.threads.filter((t) => t.id === a.where.id && t.tenantId === a.where.tenantId && t.userId === a.where.userId).length,
      findFirst: async (a: Any) => state.threads.find((t) => t.id === a.where.id && t.tenantId === a.where.tenantId && t.userId === a.where.userId) ?? null,
    },
    chatJob: {
      create: async (a: Any) => {
        if (state.jobs.some((j) => j.kind === a.data.kind && j.jobId === a.data.jobId)) throw new Error("unique");
        state.jobs.push({ id: `cj${state.jobs.length + 1}`, createdAt: new Date(NOW - 60_000), doneAt: null, dueAt: null, ...a.data });
        return {};
      },
      findMany: async () => state.jobs.filter((j) => j.doneAt === null),
      updateMany: async (a: Any) => {
        const hit = state.jobs.filter((j) => j.id === a.where.id && (!("doneAt" in a.where) || j.doneAt === a.where.doneAt));
        for (const j of hit) Object.assign(j, a.data);
        return { count: hit.length };
      },
    },
    adVideo: {
      findFirst: async (a: Any) => {
        state.videoWhere.push(a.where);
        return state.videos.find((v) => v.id === a.where.id && v.tenantId === a.where.tenantId) ?? null;
      },
    },
    commentBatch: { findFirst: async (a: Any) => state.batches.find((v) => v.id === a.where.id && v.tenantId === a.where.tenantId) ?? null },
    scheduledPost: { findFirst: async (a: Any) => state.posts.find((v) => v.id === a.where.id && v.tenantId === a.where.tenantId) ?? null },
  },
}));
vi.mock("@/lib/chat/store", () => ({
  appendMessage: async (threadId: string, m: Any) => {
    state.appended.push({ threadId, ...m });
    return {};
  },
}));

import { bulkMessage } from "@/lib/comments/batch-words";
import { jobMessage, linkChatJob, outcomeOf, settleChatJobs } from "@/lib/chat/jobs";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const notify = vi.fn(async () => true);
const deps = { now: () => NOW, notify };

beforeEach(() => {
  state.jobs = [];
  state.videos = [];
  state.batches = [];
  state.posts = [];
  state.appended = [];
  state.videoWhere = [];
  state.threads = [
    { id: "th1", tenantId: "t1", userId: "u1", title: "My videos" },
    { id: "th2", tenantId: "t2", userId: "u2", title: "Other" },
  ];
  notify.mockClear();
});

const link = (o: Partial<Parameters<typeof linkChatJob>[0]> = {}) => linkChatJob({ tenantId: "t1", userId: "u1", threadId: "th1", kind: "advideo", jobId: "v1", lang: "en", ...o });

describe("outcomeOf", () => {
  it("maps a video's and a post's status", () => {
    expect(outcomeOf("advideo", { status: "QUEUED" })).toBe("wait");
    expect(outcomeOf("advideo", { status: "RENDERING" })).toBe("wait");
    expect(outcomeOf("advideo", { status: "RENDERED" })).toBe("ready");
    expect(outcomeOf("advideo", { status: "FAILED" })).toBe("failed");
    expect(outcomeOf("advideo", null)).toBe("close");
    expect(outcomeOf("scheduled", { status: "PENDING" })).toBe("wait");
    expect(outcomeOf("scheduled", { status: "RUNNING" })).toBe("wait");
    expect(outcomeOf("scheduled", { status: "DONE" })).toBe("ready");
    expect(outcomeOf("scheduled", { status: "FAILED" })).toBe("failed");
    expect(outcomeOf("scheduled", { status: "CANCELLED" })).toBe("close");
  });
});

describe("jobMessage", () => {
  it("says it in each language, with a link only where there is something to open", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      expect(jobMessage("advideo", "ready", lang).blocks).toEqual([{ kind: "list", items: [expect.objectContaining({ href: "/app/video" })] }]);
      expect(jobMessage("advideo", "failed", lang).blocks).toEqual([]);
      expect(jobMessage("scheduled", "failed", lang).blocks[0]).toMatchObject({ items: [{ href: "/app/publish" }] });
    }
    expect(jobMessage("advideo", "ready", "en").text).toBe("Your video is ready.");
  });
  it("a failure gives a retry hint and carries no provider text", () => {
    const v = jobMessage("advideo", "failed", "en").text;
    expect(v).toMatch(/ask me again to retry/);
    const p = jobMessage("scheduled", "failed", "en").text;
    expect(p).toMatch(/ask me to schedule it again/);
    expect(`${v}${p}`).not.toMatch(/error|exception|stack|http/i);
  });
});

describe("linkChatJob", () => {
  it("links only the person's own thread of the workspace, and once per job", async () => {
    expect(await link()).toBe(true);
    expect(await link()).toBe(false); // the same job again
    expect(await link({ jobId: "v2", threadId: "th2" })).toBe(false); // another person's thread
    expect(await link({ jobId: "v3", tenantId: "t2" })).toBe(false); // another workspace
    expect(state.jobs).toHaveLength(1);
  });
});

describe("settleChatJobs", () => {
  it("a finished video gives one message and one push, and a second call does nothing", async () => {
    await link();
    state.videos = [{ id: "v1", tenantId: "t1", status: "RENDERED" }];
    const first = await settleChatJobs(deps);
    expect(first).toMatchObject({ checked: 1, wrote: 1 });
    expect(state.appended).toHaveLength(1);
    expect(state.appended[0]).toMatchObject({ threadId: "th1", role: "assistant", content: "Your video is ready." });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({ userId: "u1", tenantId: "t1", lang: "en" }, { id: "th1", title: "My videos" }, "job");
    const second = await settleChatJobs(deps);
    expect(second.checked).toBe(0);
    expect(state.appended).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("two calls at once write one message (the row is claimed by one of them)", async () => {
    await link();
    state.videos = [{ id: "v1", tenantId: "t1", status: "RENDERED" }];
    await Promise.all([settleChatJobs(deps), settleChatJobs(deps)]);
    expect(state.appended).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("a job still going writes nothing and stays open", async () => {
    await link();
    state.videos = [{ id: "v1", tenantId: "t1", status: "RENDERING" }];
    expect(await settleChatJobs(deps)).toMatchObject({ checked: 1, wrote: 0 });
    expect(state.jobs[0].doneAt).toBeNull();
    expect(state.appended).toHaveLength(0);
  });

  it("a failed video gives a failure message with a retry hint", async () => {
    await link({ lang: "ar" });
    state.videos = [{ id: "v1", tenantId: "t1", status: "FAILED", error: "provider said: 500 secret body" }];
    await settleChatJobs(deps);
    expect(state.appended).toHaveLength(1);
    expect(state.appended[0].content).toBe(jobMessage("advideo", "failed", "ar").text);
    expect(JSON.stringify(state.appended[0])).not.toMatch(/provider said|secret body/);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("a scheduled post: done and failed write, cancelled closes in silence", async () => {
    await link({ kind: "scheduled", jobId: "p1" });
    await link({ kind: "scheduled", jobId: "p2" });
    await link({ kind: "scheduled", jobId: "p3" });
    await link({ kind: "scheduled", jobId: "p4" });
    state.posts = [
      { id: "p1", tenantId: "t1", status: "DONE" },
      { id: "p2", tenantId: "t1", status: "FAILED", lastError: "boom" },
      { id: "p3", tenantId: "t1", status: "CANCELLED" },
      { id: "p4", tenantId: "t1", status: "PENDING" },
    ];
    const r = await settleChatJobs(deps);
    expect(r).toMatchObject({ wrote: 2, closed: 1 });
    expect(state.appended.map((m) => m.content)).toEqual([jobMessage("scheduled", "ready", "en").text, jobMessage("scheduled", "failed", "en").text]);
    expect(state.jobs.find((j) => j.jobId === "p4")!.doneAt).toBeNull();
  });

  it("a video given up on (older than the limit) is closed without a word", async () => {
    await link();
    state.jobs[0].createdAt = new Date(NOW - 4 * 60 * 60_000);
    state.videos = [{ id: "v1", tenantId: "t1", status: "RENDERING" }];
    expect(await settleChatJobs(deps)).toMatchObject({ closed: 1, wrote: 0 });
    expect(state.appended).toHaveLength(0);
  });

  it("tenant isolation: the job is read in its own workspace and the message goes to that person's thread only", async () => {
    await link();
    // The same video id exists in another workspace as RENDERED: it must not finish this job.
    state.videos = [{ id: "v1", tenantId: "t2", status: "RENDERED" }];
    const r = await settleChatJobs(deps);
    expect(state.videoWhere[0]).toMatchObject({ id: "v1", tenantId: "t1" });
    expect(r.closed).toBe(1); // no such video in t1: closed in silence
    expect(state.appended).toHaveLength(0);
    // A thread that is no longer this person's (or is gone) gets no message.
    state.jobs.push({ id: "cjx", tenantId: "t1", userId: "u1", threadId: "gone", kind: "advideo", jobId: "v9", lang: "en", createdAt: new Date(NOW), doneAt: null, dueAt: null });
    state.videos.push({ id: "v9", tenantId: "t1", status: "RENDERED" });
    await settleChatJobs(deps);
    expect(state.appended).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("comment batches", () => {
  const summary = { total: 4, answered: 3, publicSent: 3, privateSent: 2, liked: 0, problems: { window: 1 } };

  it("maps a batch status like a post: PENDING and RUNNING wait, DONE is ready, CANCELLED closes", () => {
    expect(outcomeOf("comments", { status: "PENDING" })).toBe("wait");
    expect(outcomeOf("comments", { status: "RUNNING" })).toBe("wait");
    expect(outcomeOf("comments", { status: "DONE" })).toBe("ready");
    expect(outcomeOf("comments", { status: "CANCELLED" })).toBe("close");
  });

  it("writes ONE closing message with the counts when the batch is done, and pushes once", async () => {
    await link({ kind: "comments", jobId: "b1" });
    state.batches = [{ id: "b1", tenantId: "t1", status: "DONE", summary }];
    expect(await settleChatJobs(deps)).toMatchObject({ wrote: 1 });
    expect(state.appended).toHaveLength(1);
    expect(state.appended[0]).toMatchObject({ threadId: "th1", role: "assistant", content: bulkMessage(summary, "en").text });
    expect(notify).toHaveBeenCalledTimes(1);
    // A second call finds nothing left.
    expect(await settleChatJobs(deps)).toMatchObject({ checked: 0 });
    expect(state.appended).toHaveLength(1);
  });

  it("waits while the batch runs, and gives up on one older than the limit", async () => {
    await link({ kind: "comments", jobId: "b1" });
    state.batches = [{ id: "b1", tenantId: "t1", status: "RUNNING", summary: null }];
    expect(await settleChatJobs(deps)).toMatchObject({ wrote: 0, closed: 0 });
    state.jobs[0].createdAt = new Date(NOW - 13 * 60 * 60_000);
    expect(await settleChatJobs(deps)).toMatchObject({ closed: 1, wrote: 0 });
    expect(state.appended).toHaveLength(0);
  });

  it("closes in silence when the batch has no summary, and never reads another workspace batch", async () => {
    await link({ kind: "comments", jobId: "b1" });
    state.batches = [{ id: "b1", tenantId: "t2", status: "DONE", summary }];
    expect(await settleChatJobs(deps)).toMatchObject({ closed: 1, wrote: 0 });
    await link({ kind: "comments", jobId: "b2" });
    state.batches = [{ id: "b2", tenantId: "t1", status: "DONE", summary: null }];
    expect(await settleChatJobs(deps)).toMatchObject({ closed: 1, wrote: 0 });
    expect(state.appended).toHaveLength(0);
  });
});
