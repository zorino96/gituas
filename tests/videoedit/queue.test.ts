import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const state = vi.hoisted(() => ({ rows: [] as Row[], refunds: [] as unknown[][], seq: 0 }));

const match = (r: Row, w: Row): boolean =>
  Object.entries(w).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return (v as { in: unknown[] }).in.includes(r[k]);
      if ("lt" in v) return r[k] !== null && r[k] !== undefined && r[k] < (v as { lt: any }).lt;
      return true;
    }
    return r[k] === v;
  });
const apply = (r: Row, d: Row) => {
  for (const [k, v] of Object.entries(d)) r[k] = v && typeof v === "object" && "increment" in v ? (r[k] ?? 0) + (v as { increment: number }).increment : v;
  r.updatedAt = new Date(Date.now() + ++state.seq);
};

vi.mock("@/lib/db", () => ({
  db: {
    brandKit: { findUnique: async () => ({ logoPath: "merchant/t1/brand/logo.png" }) },
    videoEdit: {
      count: async (a: Row) => state.rows.filter((r) => match(r, a.where)).length,
      create: async (a: Row) => {
        const row = { id: `e${state.rows.length + 1}`, status: "QUEUED", tries: 0, aiChunks: 0, createdAt: new Date(1000), updatedAt: new Date(1000), claimedAt: null, ...a.data };
        state.rows.push(row);
        return { id: row.id };
      },
      findMany: async (a: Row) => state.rows.filter((r) => match(r, a.where ?? {})).slice(0, a.take ?? 99),
      findUnique: async (a: Row) => state.rows.find((r) => r.id === a.where.id) ?? null,
      updateMany: async (a: Row) => {
        const hit = state.rows.filter((r) => match(r, a.where) && (a.where.updatedAt === undefined || r.updatedAt === a.where.updatedAt));
        hit.forEach((r) => apply(r, a.data));
        return { count: hit.length };
      },
    },
  },
}));
vi.mock("@/lib/ai/render-spend", () => ({ refundAllowance: async (...a: unknown[]) => void state.refunds.push(a) }));
vi.mock("@/lib/ai/slots", () => ({ takeMonthly: async () => true }));
vi.mock("@/lib/storage", () => ({ presignPut: async (p: string) => `https://r2.example/${p}?sig=1`, publicUrl: (p: string) => `https://media.gituas.com/${p}` }));
vi.mock("@/lib/hosts", () => ({ SHOP_ORIGIN: "https://gituas.com" }));

import { claimEdits, EDIT_MAX_TRIES, EDIT_STALE_MS, reportEdit, SPEECH_PIECE_USD, startVideoEdit, waitingEdits } from "@/lib/videoedit/queue";

const spec = { clips: [{ url: "https://media.gituas.com/merchant/t1/chat/1.mp4" }], text: [] };
const start = (tenantId = "t1") => startVideoEdit({ tenantId, userId: "u1", threadId: "th1", lang: "ckb", spec });

beforeEach(() => {
  state.rows = [];
  state.refunds = [];
  state.seq = 0;
});

describe("starting an edit", () => {
  it("queues it, and a workspace has two open at a time", async () => {
    expect(await start()).toEqual({ ok: true, id: "e1" });
    expect(await start()).toEqual({ ok: true, id: "e2" });
    expect(await start()).toEqual({ ok: false, busy: true });
    expect(await start("t2")).toMatchObject({ ok: true });
  });
});

describe("the claim", () => {
  it("hands out one edit per workspace, with a one-file address on its own path", async () => {
    await start("t1");
    await start("t1");
    await start("t2");
    const jobs = await claimEdits();
    expect(jobs.map((j) => j.id)).toEqual(["e1", "e3"]);
    expect(jobs[0].pathname).toBe("merchant/t1/chat-edit/e1.mp4");
    expect(jobs[0].uploadUrl).toContain("merchant/t1/chat-edit/e1.mp4");
    expect(jobs[0].url).toBe("https://media.gituas.com/merchant/t1/chat-edit/e1.mp4");
    expect(state.rows.find((r) => r.id === "e1")).toMatchObject({ status: "RUNNING", tries: 1 });
    // A workspace whose edit is running gets no second one until it ends.
    expect((await claimEdits()).map((j) => j.id)).toEqual([]);
  });

  it("takes back an edit whose run is gone, once, and fails it on the last try with the speech reading given back", async () => {
    await start();
    const [job] = await claimEdits();
    const row = state.rows.find((r) => r.id === job.id)!;
    row.claimedAt = new Date(Date.now() - EDIT_STALE_MS - 1000);
    row.aiChunks = 3;
    expect(await waitingEdits()).toBe(1);
    const again = await claimEdits();
    expect(again.map((j) => j.id)).toEqual([job.id]);
    expect(state.refunds).toHaveLength(1);
    expect(state.refunds[0][0]).toBe("t1");
    expect(state.refunds[0][1]).toBeCloseTo(3 * SPEECH_PIECE_USD, 9);
    row.claimedAt = new Date(Date.now() - EDIT_STALE_MS - 1000);
    expect(await claimEdits()).toEqual([]);
    expect(row.status).toBe("FAILED");
  });
});

describe("the runner's report", () => {
  const good = (id: string) => `https://media.gituas.com/merchant/t1/chat-edit/${id}.mp4`;

  it("marks it done only for the exact file its address could write, keeping a short note", async () => {
    await start();
    await claimEdits();
    expect(await reportEdit("e1", { url: "https://media.gituas.com/merchant/t2/chat-edit/e1.mp4", code: "failed" })).toEqual({ ok: true });
    // A wrong address is a failure report, not a success.
    expect(state.rows[0].status).toBe("QUEUED");
    await claimEdits();
    expect(await reportEdit("e1", { url: good("e1"), note: "nospeech" })).toEqual({ ok: true });
    expect(state.rows[0]).toMatchObject({ status: "DONE", outUrl: good("e1"), outPath: "merchant/t1/chat-edit/e1.mp4", note: "nospeech" });
  });

  it("ignores a note that is not a short code and a report for an edit that is not running", async () => {
    await start();
    await claimEdits();
    await reportEdit("e1", { url: good("e1"), note: "<script>" });
    expect(state.rows[0].note).toBeNull();
    expect(await reportEdit("e1", { url: good("e1") })).toEqual({ ok: false, status: 409 });
    expect(await reportEdit("nope", {})).toEqual({ ok: false, status: 409 });
  });

  it("does not try a too-long or unreadable file again, and tries a plain failure once more", async () => {
    await start();
    await claimEdits();
    await reportEdit("e1", { code: "toolong" });
    expect(state.rows[0]).toMatchObject({ status: "FAILED", note: "toolong" });

    state.rows = [];
    await start();
    await claimEdits();
    await reportEdit("e1", { code: "failed" });
    expect(state.rows[0].status).toBe("QUEUED");
    for (let i = 1; i < EDIT_MAX_TRIES; i++) await claimEdits();
    await reportEdit("e1", { code: "failed" });
    expect(state.rows[0]).toMatchObject({ status: "FAILED", note: "failed" });
  });

  it("gives the speech reading back when the edit fails or is tried again", async () => {
    await start();
    await claimEdits();
    state.rows[0].aiChunks = 5;
    await reportEdit("e1", { code: "failed" });
    expect(state.refunds).toHaveLength(1);
    expect(state.refunds[0][1]).toBeCloseTo(5 * SPEECH_PIECE_USD, 9);
    expect(state.rows[0].aiChunks).toBe(0);
  });
});
