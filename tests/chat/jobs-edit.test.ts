import { beforeEach, describe, expect, it, vi } from "vitest";

type Any = Record<string, any>;
const state = vi.hoisted(() => ({ jobs: [] as Any[], edits: [] as Any[], runs: [] as Any[], threads: [] as Any[], appended: [] as Any[], runUpdates: [] as Any[] }));

vi.mock("@/lib/db", () => ({
  db: {
    chatThread: { findFirst: async (a: Any) => state.threads.find((t) => t.id === a.where.id && t.tenantId === a.where.tenantId && t.userId === a.where.userId) ?? null },
    chatJob: {
      findMany: async () => state.jobs.filter((j) => j.doneAt === null),
      updateMany: async (a: Any) => {
        const hit = state.jobs.filter((j) => j.id === a.where.id && (!("doneAt" in a.where) || j.doneAt === a.where.doneAt));
        hit.forEach((j) => Object.assign(j, a.data));
        return { count: hit.length };
      },
    },
    videoEdit: { findFirst: async (a: Any) => state.edits.find((e) => e.id === a.where.id && e.tenantId === a.where.tenantId) ?? null },
    chatRun: {
      findFirst: async (a: Any) => state.runs.find((r) => r.tenantId === a.where.tenantId && r.threadId === a.where.threadId && r.tool === a.where.tool && r.result?.jobId === a.where.result.equals) ?? null,
      update: async (a: Any) => {
        state.runUpdates.push(a);
        const r = state.runs.find((x) => x.id === a.where.id)!;
        r.result = a.data.result;
        return r;
      },
    },
  },
}));
vi.mock("@/lib/chat/store", () => ({
  appendMessage: async (threadId: string, m: Any) => {
    state.appended.push({ threadId, ...m });
    return {};
  },
  loadMessages: async () => [],
  runsOfThread: async () => state.runs,
  // The real rule: the next free "aN" among the files the thread already has.
  attachmentsOf: () => [{ id: "a1" }, { id: "a2" }],
  nextAttachmentId: (known: { id: string }[]) => `a${known.length + 1}`,
}));

import { attachEditedVideo, jobMessage, outcomeOf, settleChatJobs } from "@/lib/chat/jobs";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const notify = vi.fn(async () => true);
const deps = { now: () => NOW, notify };
const OUT = "https://media.gituas.com/merchant/t1/chat-edit/e1.mp4";

beforeEach(() => {
  state.threads = [{ id: "th1", tenantId: "t1", userId: "u1", title: "Videos" }];
  state.jobs = [{ id: "cj1", tenantId: "t1", userId: "u1", threadId: "th1", kind: "videoedit", jobId: "e1", lang: "en", createdAt: new Date(NOW - 120_000), doneAt: null }];
  state.edits = [{ id: "e1", tenantId: "t1", status: "RUNNING", outUrl: null, outPath: null, note: null }];
  state.runs = [{ id: "r1", tenantId: "t1", threadId: "th1", tool: "edit_video", status: "DONE", result: { text: "started", jobId: "e1" } }];
  state.appended = [];
  state.runUpdates = [];
  notify.mockClear();
});

describe("a video edit that is still running", () => {
  it("waits and writes nothing", async () => {
    expect(await settleChatJobs(deps)).toEqual({ checked: 1, wrote: 0, closed: 0 });
    expect(state.appended).toEqual([]);
  });
  it("is given up on (closed without a word) after three hours", async () => {
    state.jobs[0].createdAt = new Date(NOW - 4 * 3600_000);
    expect(await settleChatJobs(deps)).toEqual({ checked: 1, wrote: 0, closed: 1 });
    expect(state.appended).toEqual([]);
  });
});

describe("a video edit that is done", () => {
  beforeEach(() => {
    state.edits[0] = { id: "e1", tenantId: "t1", status: "DONE", outUrl: OUT, outPath: "merchant/t1/chat-edit/e1.mp4", note: null };
  });

  it("becomes a file of the thread, then ONE message names it, once", async () => {
    expect(await settleChatJobs(deps)).toEqual({ checked: 1, wrote: 1, closed: 0 });
    expect(state.runUpdates).toHaveLength(1);
    expect(state.runs[0].result).toMatchObject({ jobId: "e1", attachmentId: "a3", media: { url: OUT, pathname: "merchant/t1/chat-edit/e1.mp4", kind: "video" } });
    expect(state.appended).toHaveLength(1);
    expect(state.appended[0].content).toContain("a3");
    expect(state.appended[0].meta.blocks[0].items[0].href).toBe(OUT);
    expect(notify).toHaveBeenCalledTimes(1);
    // A second pass finds nothing left to do.
    expect(await settleChatJobs(deps)).toEqual({ checked: 0, wrote: 0, closed: 0 });
    expect(state.appended).toHaveLength(1);
  });

  it("says in the person's language what was left out", async () => {
    state.edits[0].note = "nospeech";
    state.jobs[0].lang = "ar";
    await settleChatJobs(deps);
    expect(state.appended[0].content).toContain("لم أسمع كلاماً");
    expect(state.appended[0].content).toContain("a3");
  });

  it("does not make the same video a second attachment", async () => {
    await attachEditedVideo({ tenantId: "t1", threadId: "th1", jobId: "e1", url: OUT, pathname: "merchant/t1/chat-edit/e1.mp4" });
    const again = await attachEditedVideo({ tenantId: "t1", threadId: "th1", jobId: "e1", url: OUT, pathname: "merchant/t1/chat-edit/e1.mp4" });
    expect(again).toBe("a3");
    expect(state.runUpdates).toHaveLength(1);
  });

  it("still tells the person when the run is gone, with the link", async () => {
    state.runs = [];
    await settleChatJobs(deps);
    expect(state.appended).toHaveLength(1);
    expect(state.appended[0].content).toBe("Your video is ready.");
    expect(state.appended[0].meta.blocks[0].items[0].href).toBe(OUT);
  });

  it("never attaches a run of another workspace or another thread", async () => {
    expect(await attachEditedVideo({ tenantId: "t2", threadId: "th1", jobId: "e1", url: OUT, pathname: "p" })).toBeNull();
    expect(await attachEditedVideo({ tenantId: "t1", threadId: "th9", jobId: "e1", url: OUT, pathname: "p" })).toBeNull();
    expect(state.runUpdates).toEqual([]);
  });
});

describe("a video edit that failed", () => {
  it("says it in words by the reason code, never the runner's text", async () => {
    state.edits[0] = { id: "e1", tenantId: "t1", status: "FAILED", outUrl: null, outPath: null, note: "toolong" };
    await settleChatJobs(deps);
    expect(state.appended[0].content).toContain("longer than five minutes");
    expect(state.appended[0].meta).toBeUndefined();
    expect(state.runUpdates).toEqual([]);
  });
});

describe("the words", () => {
  it("has a sentence for each outcome in each language", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      expect(jobMessage("videoedit", "ready", lang, { attachmentId: "a4", url: OUT }).text).toContain("a4");
      for (const note of ["toolong", "nofile", "badfile", "failed", null]) expect(jobMessage("videoedit", "failed", lang, { note }).text.length).toBeGreaterThan(10);
    }
  });
  it("counts DONE as ready and FAILED as failed", () => {
    expect(outcomeOf("videoedit", { status: "DONE" })).toBe("ready");
    expect(outcomeOf("videoedit", { status: "FAILED" })).toBe("failed");
    expect(outcomeOf("videoedit", { status: "RUNNING" })).toBe("wait");
    expect(outcomeOf("videoedit", null)).toBe("close");
  });
});
