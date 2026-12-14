import { beforeEach, describe, expect, it, vi } from "vitest";

type Any = Record<string, any>;
const state = { messages: [] as Any[], batches: [] as Any[], jobs: [] as Any[], videos: [] as Any[], posts: [] as Any[], threads: [] as Any[], appended: [] as Any[], videoWhere: [] as Any[] };

vi.mock("@/lib/db", () => ({
  db: {
    chatMessage: { findMany: async () => state.messages },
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
      findFirst: async (a: Any) => state.jobs.find((j) => j.tenantId === a.where.tenantId && (a.where.jobId ? j.kind === a.where.kind && j.jobId === a.where.jobId : j.userId === a.where.userId)) ?? null,
      updateMany: async (a: Any) => {
        const hit = state.jobs.filter((j) => (a.where.jobId ? j.jobId === a.where.jobId && j.tenantId === a.where.tenantId && j.kind === a.where.kind : j.id === a.where.id) && (!("doneAt" in a.where) || j.doneAt === a.where.doneAt));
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

const push = vi.fn(async (..._a: any[]) => 1);
vi.mock("@/lib/push/send", () => ({ sendPush: (...a: any[]) => push(...a) }));

import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { bulkMessage } from "@/lib/comments/batch-words";
import { jobMessage, linkChatJob, moveChatJob, outcomeOf, settleChatJobs, tellPostEnded, warnAboutPost } from "@/lib/chat/jobs";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const notify = vi.fn(async () => true);
const deps = { now: () => NOW, notify };

beforeEach(() => {
  state.jobs = [];
  state.videos = [];
  state.messages = [];
  state.batches = [];
  state.posts = [];
  state.appended = [];
  state.videoWhere = [];
  state.threads = [
    { id: "th1", tenantId: "t1", userId: "u1", title: "My videos" },
    { id: "th2", tenantId: "t2", userId: "u2", title: "Other" },
  ];
  notify.mockClear();
  push.mockClear();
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

describe("a scheduled post that did not go out", () => {
  const text = (lastError: string | null, input: unknown = { caption: "Weekend offer", targets: ["IG"] }, lang: "ckb" | "ar" | "en" = "en") => jobMessage("scheduled", "failed", lang, {}, { input, lastError }).text;

  it("names the post by the start of its caption, or a YouTube video by its title", () => {
    expect(text(null)).toBe("The scheduled post “Weekend offer” could not be published and will not be tried again by itself. Check the page, then ask me to schedule it again.");
    expect(text(null, { caption: "a".repeat(80), targets: ["FB"] })).toContain(`“${"a".repeat(50)}…”`);
    expect(text(null, { caption: "", targets: ["YT"], youtube: { title: "My clip" } })).toContain("“My clip”");
    expect(text(null, { caption: "", targets: ["IG"] })).toMatch(/^The scheduled post could not/);
  });

  it("gives the plain reason of the known failures, in three languages, and never the provider's words", () => {
    const known: [string, keyof typeof en.chat.jobs.postReason][] = [
      ['IG: Instagram container 400: {"message":"The aspect ratio is not supported.","type":"OAuthException","code":36003,"error_subcode":2207009,"fbtrace_id":"Abc"}', "shape"],
      ['IG: Instagram publish 400: {"message":"Media ID is not available","type":"OAuthException","code":9007,"error_subcode":2207027}', "busy"],
      ["IG: Instagram did not answer while preparing the post — retry shortly", "busy"],
      ["IG: Instagram not connected (or token expired — reconnect)", "access"],
      ['IG: Instagram container 400: {"message":"Error validating access token: Session has expired","code":190}', "access"],
      ["IG: Instagram publish quota reached (100/100 per 24h)", "limit"],
      ['IG: Instagram container 400: {"message":"Only photo or video can be accepted as media type.","code":9004,"error_subcode":2207052}', "file"],
      ["IG: Instagram did not answer the publish call — check the account before posting again", "maybe"],
    ];
    for (const [raw, why] of known) {
      for (const [lang, d] of [["ckb", ckb], ["ar", ar], ["en", en]] as const) {
        const said = text(raw, undefined, lang);
        expect(said, `${why} ${lang}`).toContain(d.chat.jobs.postReason[why](d.platform.IG));
        expect(said).toContain("Weekend offer");
        expect(said).not.toMatch(/OAuth|fbtrace|container|\{|190|2207/);
      }
    }
  });

  it("keeps a neutral sentence for a reason it does not know", () => {
    expect(text("IG: something new { secret }")).toBe(text(null));
    expect(text("boom")).toBe(text(null));
  });

  it("reads each platform's part, and a note about the whole post names its platforms", () => {
    const both = text("FB: Facebook Page not connected (or token expired — reconnect) | IG: Instagram publish quota reached (1/1 per 24h)", { caption: "x", targets: ["FB", "IG"] });
    expect(both).toContain(en.chat.jobs.postReason.access("Facebook"));
    expect(both).toContain(en.chat.jobs.postReason.limit("Instagram"));
    // The clock's own note on a post that was cut off: it may be out.
    expect(text("کاتی تەواو بوو — پێش دووبارە بڵاوکردنەوە سەیری پلاتفۆرمەکە بکە.", { caption: "x", targets: ["FB", "IG"] })).toContain(en.chat.jobs.postReason.maybe("Facebook + Instagram"));
  });

  it("is written into the thread with the post's own row", async () => {
    await link({ kind: "scheduled", jobId: "p1" });
    state.posts = [{ id: "p1", tenantId: "t1", status: "FAILED", input: { caption: "Weekend offer", targets: ["IG"] }, lastError: "IG: Instagram not connected (or token expired — reconnect)" }];
    await settleChatJobs(deps);
    expect(state.appended[0].content).toBe(text("IG: Instagram not connected (or token expired — reconnect)"));
  });
});

describe("a post that went out on one platform and not on the other", () => {
  const input = { caption: "Weekend offer", targets: ["FB", "IG"] };
  const fb = { target: "FB", ok: true };
  const said = (outcome: "ready" | "failed", result: Any[], lang: "ckb" | "ar" | "en" = "en", more: Any = {}) => jobMessage("scheduled", outcome, lang, {}, { input: { ...input, ...more }, result, lastError: "x" }).text;

  it("is reported as exactly that, in three languages", () => {
    const lost = { target: "IG", ok: false, error: "Instagram publish quota reached (1/1 per 24h)" };
    for (const [lang, d] of [["ckb", ckb], ["ar", ar], ["en", en]] as const) {
      const j = d.chat.jobs;
      expect(said("ready", [fb, lost], lang)).toBe([j.postOutOn("Weekend offer", d.platform.FB), j.postNotOutOn(d.platform.IG), j.postReason.limit(d.platform.IG)].join(" "));
    }
  });

  it("a platform that may have taken it is not called missing", () => {
    const doubt = { target: "IG", ok: false, error: "Instagram did not answer the publish call — check the account before posting again" };
    expect(said("ready", [fb, doubt])).toBe(`The scheduled post “Weekend offer” went out on Facebook. ${en.chat.jobs.postReason.maybe("Instagram")}`);
    expect(said("failed", [doubt])).toBe(`${en.chat.jobs.postUnsure("Weekend offer")} ${en.chat.jobs.postReason.maybe("Instagram")}`);
  });

  it("says that it was tried several times only when it was", () => {
    const busy = { target: "IG", ok: false, error: "Instagram did not answer while preparing the post — retry shortly" };
    expect(said("failed", [busy], "en", { clock: { tries: 4 } })).toContain("I tried several times.");
    expect(said("failed", [busy])).not.toContain("several times");
  });

  it("names the account when there are several, and a post that is out everywhere is simply done", () => {
    expect(said("ready", [{ target: "IG", ok: true, accountName: "shop" }, { target: "IG", ok: false, accountName: "outlet", error: "This account is not connected any more — reconnect." }])).toContain(en.chat.jobs.postNotOutOn("Instagram (outlet)"));
    expect(said("ready", [fb, { target: "IG", ok: true }])).toBe(en.chat.jobs.postDone);
  });
});

describe("the word to the owner outside of a finished job", () => {
  const row = { id: "p1", tenantId: "t1", createdById: "u1", input: { caption: "Weekend offer", targets: ["IG"] } };
  const broken = [{ target: "IG", kind: "reconnect" as const }];
  const ended = { ...row, status: "FAILED" as const, lastError: "IG: Instagram publish quota reached (1/1 per 24h)" };

  it("a warning goes into the chat the post was scheduled in, with a push, and leaves the job open", async () => {
    await link({ kind: "scheduled", jobId: "p1" });
    expect(await warnAboutPost(row, broken)).toBe(true);
    const text = `${en.chat.jobs.postAhead("Weekend offer")} ${en.chat.jobs.postAheadFix.reconnect("Instagram")}`;
    expect(state.appended).toEqual([{ threadId: "th1", role: "assistant", content: text }]);
    expect(push).toHaveBeenCalledWith("u1", { title: "Scheduled post", body: text, url: "/app/assistant/th1", tag: "post-p1" }, { tenantId: "t1" });
    expect(state.jobs[0].doneAt).toBeNull();
  });

  it("a post from the Publish screen has only the push, in the person's last language", async () => {
    await link({ lang: "ar", jobId: "v7" });
    await warnAboutPost(row, broken);
    expect(state.appended).toHaveLength(0);
    expect(push.mock.calls[0][1]).toMatchObject({ title: ar.chat.jobs.postTitle, url: "/app/publish" });
    await tellPostEnded(ended);
    expect(push.mock.calls[1][1].body).toContain(ar.chat.jobs.postReason.limit(ar.platform.IG));
  });

  it("the end of a post that has a chat is left to its job, and trouble never throws", async () => {
    await link({ kind: "scheduled", jobId: "p1" });
    expect(await tellPostEnded(ended)).toBe(false);
    expect(push).not.toHaveBeenCalled();
    push.mockRejectedValueOnce(new Error("down"));
    expect(await tellPostEnded({ ...ended, id: "p2" })).toBe(false);
  });
});

describe("the language of a job's message", () => {
  it("is the one the person writes to this chat in, not the screen's; the push keeps the screen's", async () => {
    await link({ lang: "en" });
    state.messages = [{ seq: 5, role: "user", content: "ڤیدیۆیەکم بۆ دروست بکە دەربارەی ئەڵقەکان" }];
    state.videos = [{ id: "v1", tenantId: "t1", status: "RENDERED" }];
    await settleChatJobs(deps);
    expect(state.appended[0].content).toBe(ckb.chat.jobs.videoReady);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ lang: "en" }), expect.anything(), "job");
  });
});

describe("moveChatJob", () => {
  it("gives the open job of this workspace its new time", async () => {
    await link({ kind: "scheduled", jobId: "p1", dueAt: new Date(NOW) });
    const dueAt = new Date(NOW + 3_600_000);
    await moveChatJob({ tenantId: "t2", kind: "scheduled", jobId: "p1", dueAt });
    expect(state.jobs[0].dueAt).toEqual(new Date(NOW));
    await moveChatJob({ tenantId: "t1", kind: "scheduled", jobId: "p1", dueAt });
    expect(state.jobs[0].dueAt).toEqual(dueAt);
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
