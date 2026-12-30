import { beforeEach, describe, expect, it, vi } from "vitest";

// Many replies to comments, sent in the background (src/lib/comments/batch.ts): the pure parts (what is left to do, the summary, the closing
// message in three languages, the Meta error reading, the backoff), the paced loop with fake Meta calls (pacing, rate limit, already answered,
// a dead token, resuming), and the clock's pass over stored batches (lease, progress saved, result, places given back).

type Any = Record<string, any>;
const h = vi.hoisted(() => ({
  batches: [] as Any[],
  usage: [] as Any[],
  audits: [] as Any[],
  pushes: [] as unknown[][],
}));
vi.mock("@/lib/push/send", () => ({ sendPush: async (...a: unknown[]) => (h.pushes.push(a), 1) }));

vi.mock("@/lib/db", () => ({
  db: {
    commentBatch: {
      create: async ({ data }: Any) => {
        const row = { id: `b${h.batches.length + 1}`, status: "PENDING", nextRunAt: new Date(0), rateHits: 0, summary: null, ...data };
        h.batches.push(row);
        return { id: row.id };
      },
      findMany: async ({ where, take }: Any) => h.batches.filter((b) => where.status.in.includes(b.status) && b.nextRunAt <= where.nextRunAt.lte).slice(0, take).map((b) => ({ id: b.id })),
      findUnique: async ({ where }: Any) => h.batches.find((b) => b.id === where.id) ?? null,
      updateMany: async ({ where, data }: Any) => {
        const hit = h.batches.filter((b) => b.id === where.id && (!where.status || (where.status.in ? where.status.in.includes(b.status) : b.status === where.status)) && (!where.nextRunAt || b.nextRunAt <= where.nextRunAt.lte));
        for (const b of hit) Object.assign(b, data);
        return { count: hit.length };
      },
    },
    usage: {
      updateMany: async ({ where, data }: Any) => {
        h.usage.push({ where, data });
        return { count: 1 };
      },
    },
    auditLog: { create: async ({ data }: Any) => void h.audits.push(data) },
  },
}));
vi.mock("@/lib/publishers/instagram-engage", () => ({ replyToComment: vi.fn(), privateReplyToComment: vi.fn() }));
vi.mock("@/lib/publishers/facebook-engage", () => ({ replyToPageComment: vi.fn(), privateReplyToPageComment: vi.fn() }));
vi.mock("@/lib/publishers/facebook-manage", () => ({ likePageComment: vi.fn() }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: vi.fn(async () => undefined) }));

import {
  backoffFor,
  bulkMessage,
  classifyError,
  enqueueCommentBatch,
  partsOf,
  refundUnsent,
  runCommentBatches,
  runItems,
  sendsOf,
  summarise,
  type BatchDeps,
  type BatchItem,
} from "@/lib/comments/batch";

const item = (comment: string, over: Partial<BatchItem> = {}): BatchItem => ({ comment, author: `user_${comment}`, publicText: "Sent you the link", privateText: "The link: shop.example", ...over });

/** Fake Meta calls that record what they were asked and answer from a script. */
function fakeDeps(script: Partial<Record<"pub" | "priv" | "like", (comment: string) => { ok: true } | { ok: false; error: string }>> = {}, over: Partial<BatchDeps> = {}) {
  const calls: string[] = [];
  const sleeps: number[] = [];
  let now = 1_000_000;
  const deps: BatchDeps = {
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    publicHandled: async () => false,
    privateHandled: async () => false,
    sendPublic: async ({ comment }) => {
      calls.push(`pub:${comment}`);
      now += 300;
      return (script.pub ?? (() => ({ ok: true as const })))(comment);
    },
    sendPrivate: async ({ comment }) => {
      calls.push(`priv:${comment}`);
      now += 300;
      return (script.priv ?? (() => ({ ok: true as const })))(comment);
    },
    like: async ({ comment }) => {
      calls.push(`like:${comment}`);
      return (script.like ?? (() => ({ ok: true as const })))(comment);
    },
    ...over,
  };
  return { deps, calls, sleeps, advance: (ms: number) => (now += ms), time: () => now };
}

const target = { tenantId: "t1", platform: "IG" as const, accountId: "ig1" };

describe("what is left of an item, and the summary", () => {
  it("lists the parts in the order they are done and drops the ones that have a result", () => {
    expect(partsOf(item("c1", { like: true }))).toEqual(["pub", "priv", "like"]);
    expect(partsOf(item("c1", { result: { pub: "sent" } }))).toEqual(["priv"]);
    expect(partsOf(item("c1", { publicText: undefined }))).toEqual(["priv"]);
    expect(partsOf(item("c1", { result: { pub: "already_replied", priv: "window" } }))).toEqual([]);
  });

  it("counts the public replies and private messages a batch holds (the unit of the fences)", () => {
    expect(sendsOf([item("a"), item("b", { privateText: undefined }), item("c", { publicText: undefined })])).toEqual({ pub: 2, priv: 2 });
  });

  it("summarises sent parts and the reasons the others did not go", () => {
    const s = summarise([
      item("a", { result: { pub: "sent", priv: "sent" } }),
      item("b", { result: { pub: "already_replied", priv: "duplicate" } }),
      item("c", { result: { pub: "sent", priv: "window" } }),
      item("d", { like: true, result: { pub: "sent", priv: "sent", like: "sent" } }),
    ]);
    expect(s).toEqual({ total: 4, answered: 3, publicSent: 3, privateSent: 2, liked: 1, problems: { already_replied: 1, duplicate: 1, window: 1 } });
  });
});

describe("the closing message", () => {
  const summary = { total: 82, answered: 74, publicSent: 74, privateSent: 70, liked: 0, problems: { window: 5, already_replied: 3 } };

  it("says the counts and the reasons in each language", () => {
    const en = bulkMessage(summary, "en").text;
    expect(en).toContain("The comment replies are done.");
    expect(en).toContain("Of 82 comments, 74 were answered; public replies: 74, private messages: 70.");
    expect(en).toContain("5 (outside Meta's 7-day window)");
    expect(en).toContain("3 (already answered)");
    const ckb = bulkMessage(summary, "ckb").text;
    expect(ckb).toContain("٧ ڕۆژ");
    expect(ckb).toContain("74");
    const ar = bulkMessage(summary, "ar").text;
    expect(ar).toContain("لم تُرسل");
    // Arabic never uses Kurdish-only letters.
    expect(ar).not.toMatch(/[ڕۆێڵگ]/);
  });

  it("says plainly when nothing could be sent", () => {
    expect(bulkMessage({ total: 3, answered: 0, publicSent: 0, privateSent: 0, liked: 0, problems: { token: 3 } }, "en").text).toContain("None of them could be sent.");
  });
});

describe("reading Meta's errors and backing off", () => {
  it("finds the class of a publisher's error text", () => {
    expect(classifyError('IG comment reply 400: {"message":"(#4) Application request limit reached","code":4}')).toBe("rate");
    expect(classifyError('FB private reply 400: {"message":"x","code":190}')).toBe("token");
    expect(classifyError('IG private reply 400: {"message":"outside of allowed window","code":100,"error_subcode":2534022}')).toBe("window");
    expect(classifyError('FB comment reply 400: {"message":"Object does not exist","code":100,"error_subcode":33}')).toBe("gone");
    expect(classifyError("something odd")).toBe("other");
  });

  it("doubles from one minute up to fifteen", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffFor)).toEqual([60_000, 120_000, 240_000, 480_000, 900_000, 900_000]);
  });
});

describe("the paced loop", () => {
  it("sends every part, one Meta call every two seconds, and saves after each", async () => {
    const f = fakeDeps();
    const items = [item("c1"), item("c2")];
    const saved: number[] = [];
    const out = await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps, save: async () => void saved.push(items.filter((i) => partsOf(i).length === 0).length) });
    expect(out).toEqual({ finished: true, rate: 0 });
    expect(f.calls).toEqual(["pub:c1", "priv:c1", "pub:c2", "priv:c2"]);
    // Between calls, never before the first one.
    expect(f.sleeps).toEqual([2_000, 2_000, 2_000]);
    expect(saved).toHaveLength(4);
    expect(items.map((i) => i.result)).toEqual([
      { pub: "sent", priv: "sent" },
      { pub: "sent", priv: "sent" },
    ]);
  });

  it("answers each comment once: a part that has a result is not sent again when the batch resumes", async () => {
    const f = fakeDeps();
    const items = [item("c1", { result: { pub: "sent" } }), item("c2")];
    await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps });
    expect(f.calls).toEqual(["priv:c1", "pub:c2", "priv:c2"]);
  });

  it("skips a comment that was already answered and one already sent a private message, without calling Meta", async () => {
    const f = fakeDeps({}, { publicHandled: async (_t, _p, c) => c === "c1", privateHandled: async (_t, c) => c === "c2" });
    const items = [item("c1"), item("c2")];
    await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps });
    expect(f.calls).toEqual(["priv:c1", "pub:c2"]);
    expect(items[0].result).toEqual({ pub: "already_replied", priv: "sent" });
    expect(items[1].result).toEqual({ pub: "sent", priv: "already_private" });
  });

  it("stops at a rate limit without marking the part (it is tried again after the backoff)", async () => {
    const f = fakeDeps({ pub: (c) => (c === "c2" ? { ok: false, error: 'IG comment reply 400: {"message":"limit","code":4}' } : { ok: true }) });
    const items = [item("c1"), item("c2"), item("c3")];
    const out = await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps });
    expect(out).toEqual({ finished: false, rate: 1 });
    expect(items[1].result).toBeUndefined();
    expect(items[2].result).toBeUndefined();
    expect(f.calls).toEqual(["pub:c1", "priv:c1", "pub:c2"]);
  });

  it("records the reason of a refusal and goes on with the next comment", async () => {
    const f = fakeDeps({ priv: (c) => (c === "c1" ? { ok: false, error: 'IG private reply 400: {"message":"outside of allowed window","error_subcode":2534022}' } : c === "c2" ? { ok: false, error: "IG private reply 400: only one message allowed" } : { ok: true }) });
    const items = [item("c1"), item("c2"), item("c3")];
    const out = await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps });
    expect(out.finished).toBe(true);
    expect(items.map((i) => i.result?.priv)).toEqual(["window", "duplicate", "sent"]);
    expect(items.map((i) => i.result?.pub)).toEqual(["sent", "sent", "sent"]);
  });

  it("gives every waiting part the reason 'token' at once when the connection is dead", async () => {
    const f = fakeDeps({ pub: () => ({ ok: false, error: 'FB comment reply 400: {"message":"expired","code":190}' }) });
    const items = [item("c1"), item("c2"), item("c3")];
    const out = await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps });
    expect(out.finished).toBe(true);
    expect(f.calls).toEqual(["pub:c1"]);
    expect(items.every((i) => i.result?.pub === "token" && i.result?.priv === "token")).toBe(true);
  });

  it("does not start a call it cannot finish in the clock call's time, and the next call resumes", async () => {
    const f = fakeDeps();
    const items = [item("c1"), item("c2"), item("c3")];
    // Room for about two calls (a call needs 11 s of room, the pace is 2 s).
    const out = await runItems(items, target, { deadline: f.time() + 11_000 + 2_300 + 100, deps: f.deps });
    expect(out.finished).toBe(false);
    const done = f.calls.length;
    expect(done).toBeGreaterThan(0);
    expect(done).toBeLessThan(6);
    const again = await runItems(items, target, { deadline: f.time() + 600_000, deps: f.deps });
    expect(again.finished).toBe(true);
    expect(f.calls).toHaveLength(6);
    expect(new Set(f.calls).size).toBe(6);
  });

  it("does not wait for a call that never answers: the part is reported as unanswered and never sent again", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeDeps({}, { sendPublic: () => new Promise(() => undefined), now: () => Date.now(), sleep: async () => undefined });
      const items = [item("c1", { privateText: undefined })];
      const p = runItems(items, target, { deadline: Date.now() + 600_000, deps: f.deps });
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await p).finished).toBe(true);
      expect(items[0].result?.pub).toBe("timeout");
    } finally {
      vi.useRealTimers();
    }
  });

  it("likes on Facebook only", async () => {
    const fb = fakeDeps();
    const items = [item("c1", { like: true, privateText: undefined })];
    await runItems(items, { tenantId: "t1", platform: "FB" }, { deadline: fb.time() + 120_000, deps: fb.deps });
    expect(fb.calls).toEqual(["pub:c1", "like:c1"]);
    const ig = fakeDeps();
    const igItems = [item("c1", { like: true, privateText: undefined })];
    await runItems(igItems, target, { deadline: ig.time() + 120_000, deps: ig.deps });
    expect(ig.calls).toEqual(["pub:c1"]);
    expect(igItems[0].result?.like).toBe("no_like");
  });

  it("refuses a text over the platform's length without calling Meta", async () => {
    const f = fakeDeps();
    const items = [item("c1", { publicText: "x".repeat(2_300), privateText: "y".repeat(1_200) })];
    await runItems(items, target, { deadline: f.time() + 120_000, deps: f.deps });
    expect(f.calls).toEqual([]);
    expect(items[0].result).toEqual({ pub: "too_long", priv: "too_long" });
  });
});

describe("the clock's pass over stored batches", () => {
  beforeEach(() => {
    h.batches = [];
    h.usage = [];
    h.audits = [];
  });

  const queue = async (items: BatchItem[], over: Partial<Parameters<typeof enqueueCommentBatch>[0]> = {}) =>
    enqueueCommentBatch({ tenantId: "t1", userId: "u1", threadId: "th1", source: "chat", platform: "IG", lang: "en", accountId: "ig1", items, meter: { day: "2026-12-07", actions: 2 }, ...over });

  it("tells the owner when replies queued by an AI app did not go (W3), and says nothing when all went", async () => {
    const f = fakeDeps({ priv: () => ({ ok: false, error: 'IG private reply 400: {"message":"outside of allowed window","error_subcode":2534022}' }) });
    await queue([item("c1")], { source: "mcp", threadId: null });
    h.pushes = [];
    await runCommentBatches({ deadline: f.time() + 120_000, deps: f.deps });
    expect(h.pushes).toHaveLength(1);
    expect(h.pushes[0][0]).toBe("u1");
    h.batches = [];
    h.pushes = [];
    await queue([item("c2")], { source: "mcp", threadId: null });
    const ok = fakeDeps();
    await runCommentBatches({ deadline: ok.time() + 120_000, deps: ok.deps });
    expect(h.pushes).toEqual([]);
  });

  it("stores the whole batch as one row", async () => {
    const q = await queue([item("c1"), item("c2")]);
    expect(q).toEqual({ id: "b1" });
    expect(h.batches).toHaveLength(1);
    expect(h.batches[0]).toMatchObject({ total: 2, source: "chat", threadId: "th1", platform: "IG", status: "PENDING" });
  });

  it("finishes a batch: every part has a result, status DONE, a summary for the closing message, an audit row, and the unsent places given back", async () => {
    await queue([item("c1"), item("c2")], { meter: { day: "2026-12-07", actions: 3 } });
    const f = fakeDeps({ priv: (c) => (c === "c2" ? { ok: false, error: 'IG private reply 400: {"message":"outside of allowed window","error_subcode":2534022}' } : { ok: true }) });
    const rep = await runCommentBatches({ deadline: f.time() + 120_000, deps: f.deps });
    expect(rep).toMatchObject({ checked: 1, finished: 1, parts: 4 });
    const b = h.batches[0];
    expect(b.status).toBe("DONE");
    expect(b.summary).toEqual({ total: 2, answered: 2, publicSent: 2, privateSent: 1, liked: 0, problems: { window: 1 } });
    expect(b.items.map((i: BatchItem) => i.result)).toEqual([
      { pub: "sent", priv: "sent" },
      { pub: "sent", priv: "window" },
    ]);
    expect(h.audits[0]).toMatchObject({ action: "app.comment_batch", tenantId: "t1" });
    // One part did not go: one place of the day's actions goes back (to the day it was counted on).
    expect(h.usage).toHaveLength(1);
    expect(h.usage[0].where).toMatchObject({ tenantId: "t1", month: "2026-12-07", metric: "chat_action_day" });
  });

  it("leaves the batch for the next minute when the time ran out, and a second call continues from the saved results", async () => {
    await queue([item("c1"), item("c2"), item("c3")]);
    const f = fakeDeps();
    const first = await runCommentBatches({ deadline: f.time() + 11_000 + 2_300 + 100, deps: f.deps });
    expect(first.finished).toBe(0);
    expect(h.batches[0].status).toBe("PENDING");
    const doneBefore = f.calls.length;
    f.advance(2_000);
    const second = await runCommentBatches({ deadline: f.time() + 600_000, deps: f.deps });
    expect(second.finished).toBe(1);
    expect(f.calls.length).toBe(6);
    expect(new Set(f.calls).size).toBe(6);
    expect(doneBefore).toBeLessThan(6);
  });

  it("takes a batch only once: a leased batch is not worked on by a second call", async () => {
    await queue([item("c1")]);
    h.batches[0].status = "RUNNING";
    h.batches[0].nextRunAt = new Date(Date.now() + 60_000);
    const f = fakeDeps({}, { now: () => Date.now() });
    const rep = await runCommentBatches({ deadline: Date.now() + 120_000, deps: f.deps });
    expect(rep.checked).toBe(0);
    expect(f.calls).toEqual([]);
  });

  it("backs off after a rate limit and gives up on the rest after many", async () => {
    await queue([item("c1")]);
    const limited = { pub: () => ({ ok: false as const, error: 'IG comment reply 400: {"message":"limit","code":4}' }) };
    const f = fakeDeps(limited, { now: () => Date.now() });
    await runCommentBatches({ deadline: Date.now() + 120_000, deps: f.deps });
    expect(h.batches[0]).toMatchObject({ status: "PENDING", rateHits: 1 });
    expect(h.batches[0].nextRunAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
    // Twelve rate limits later the rest is reported, not retried for ever.
    h.batches[0].rateHits = 12;
    h.batches[0].nextRunAt = new Date(0);
    await runCommentBatches({ deadline: Date.now() + 120_000, deps: f.deps });
    expect(h.batches[0].status).toBe("DONE");
    expect(h.batches[0].summary.problems).toEqual({ rate_limit: 2 });
  });

  it("does nothing, and does not throw, when the table is not there", async () => {
    const mod = await import("@/lib/db");
    const spy = vi.spyOn(mod.db.commentBatch, "findMany").mockRejectedValueOnce(new Error('relation "CommentBatch" does not exist'));
    expect(await runCommentBatches({ deadline: Date.now() + 60_000 })).toEqual({ checked: 0, finished: 0, parts: 0 });
    spy.mockRestore();
  });

  it("enqueue answers null (so the caller sends what fits itself) when the row cannot be written", async () => {
    const mod = await import("@/lib/db");
    const spy = vi.spyOn(mod.db.commentBatch, "create").mockRejectedValueOnce(new Error("no table"));
    expect(await queue([item("c1")])).toBeNull();
    spy.mockRestore();
  });
});

describe("giving back the places of what was not sent", () => {
  beforeEach(() => {
    h.usage = [];
  });

  it("gives back the places of the sends that did not go out (the Confirm's own place stays taken)", async () => {
    // 4 sends: the Confirm took 1, the batch 3.
    await refundUnsent("t1", { day: "2026-12-07", actions: 3 }, [item("a", { result: { pub: "already_replied", priv: "window" } }), item("b", { result: { pub: "sent", priv: "sent" } })]);
    expect(h.usage.map((u) => [u.where.metric, u.where.month, u.data.count.decrement])).toEqual([["chat_action_day", "2026-12-07", 2]]);
  });

  it("never gives back a place the day's fence did not grant (parts cut off as daily_limit)", async () => {
    // 4 sends, the fence granted the Confirm's 1 and 1 more: b went out, a was cut off and never took a place.
    await refundUnsent("t1", { day: "2026-12-07", actions: 1 }, [item("b", { result: { pub: "sent", priv: "sent" } }), item("a", { result: { pub: "daily_limit", priv: "daily_limit" } })]);
    expect(h.usage).toEqual([]);
  });

  it("gives back every place but the Confirm's when nothing went out", async () => {
    await refundUnsent("t1", { day: "2026-12-07", actions: 3 }, [item("a", { result: { pub: "failed", priv: "window" } }), item("b", { result: { pub: "token", priv: "token" } })]);
    expect(h.usage.map((u) => u.data.count.decrement)).toEqual([3]);
  });

  it("over /mcp also gives back the outbound day fence and the Free month's reply and message buckets", async () => {
    await refundUnsent("t1", { day: "2026-12-07", actions: 6, mcp: true, month: "2026-12" }, [item("a", { result: { pub: "already_replied", priv: "window" } }), item("b", { result: { pub: "failed", priv: "sent" } }), item("c", { result: { pub: "sent", priv: "sent" } })]);
    const back = Object.fromEntries(h.usage.map((u) => [u.where.metric, [u.where.month, u.data.count.decrement]]));
    expect(back).toEqual({
      chat_action_day: ["2026-12-07", 3],
      mcp_outbound_day: ["2026-12-07", 3],
      mcp_reply_month: ["2026-12", 2],
      mcp_message_month: ["2026-12", 1],
    });
  });

  it("gives back nothing when every part went out", async () => {
    await refundUnsent("t1", { day: "2026-12-07", actions: 1 }, [item("a", { result: { pub: "sent", priv: "sent" } })]);
    expect(h.usage).toEqual([]);
  });
});
