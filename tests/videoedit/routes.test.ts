import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  job: { id: "e1", tenantId: "t1", userId: "u1", status: "RUNNING" } as Record<string, unknown> | null,
  update: vi.fn(async () => ({})),
  piece: vi.fn(),
  translate: vi.fn(),
  claim: vi.fn(async () => [{ id: "e1" }]),
  waiting: vi.fn(async () => 2),
  report: vi.fn(async () => ({ ok: true }) as { ok: true } | { ok: false; status: number }),
}));

vi.mock("@/lib/db", () => ({ db: { videoEdit: { findUnique: async () => h.job, update: h.update } } }));
vi.mock("@/lib/videoedit/transcribe", () => ({
  readSpeechPiece: h.piece,
  translateLines: h.translate,
  TRANSLATE_LINES_MAX: 300,
  TRANSLATE_LINE_CHARS: 300,
}));
vi.mock("@/lib/videoedit/queue", () => ({ claimEdits: h.claim, waitingEdits: h.waiting, reportEdit: h.report }));

import { GET as queueGet } from "@/app/api/cron/edit-jobs/route";
import { POST as reportPost } from "@/app/api/cron/edit-jobs/[id]/route";
import { POST as speechPost } from "@/app/api/cron/edit-jobs/[id]/transcribe/route";

const auth = { authorization: "Bearer s3cret" };
const ctx = { params: Promise.resolve({ id: "e1" }) };
const post = (body: unknown, headers: Record<string, string> = auth) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const audio = Buffer.from("fake audio").toString("base64");

beforeEach(() => {
  process.env.CRON_SECRET = "s3cret";
  process.env.R2_SECRET_ACCESS_KEY = "k";
  h.job = { id: "e1", tenantId: "t1", userId: "u1", status: "RUNNING" };
  h.update.mockClear();
  h.piece.mockReset();
  h.translate.mockReset();
  h.report.mockReset();
  h.report.mockResolvedValue({ ok: true });
});

describe("the queue route", () => {
  it("answers 401 without the secret", async () => {
    expect((await queueGet(new Request("http://x/api"))).status).toBe(401);
    expect((await queueGet(new Request("http://x/api", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
  });
  it("says how many wait on a peek and hands out jobs otherwise", async () => {
    expect(await (await queueGet(new Request("http://x/api?peek=1", { headers: auth }))).json()).toEqual({ waiting: 2 });
    expect(await (await queueGet(new Request("http://x/api", { headers: auth }))).json()).toEqual({ jobs: [{ id: "e1" }] });
  });
  it("hands out nothing (not an error) when the table is not there yet", async () => {
    h.claim.mockRejectedValueOnce(new Error("relation does not exist"));
    expect(await (await queueGet(new Request("http://x/api", { headers: auth }))).json()).toEqual({ jobs: [] });
  });
});

describe("the report route", () => {
  it("needs the secret and passes the body on", async () => {
    expect((await reportPost(post({ code: "failed" }, {}), ctx)).status).toBe(401);
    expect((await reportPost(post({ url: "u", note: "nospeech" }), ctx)).status).toBe(200);
    expect(h.report).toHaveBeenCalledWith("e1", { url: "u", note: "nospeech" });
  });
  it("answers 409 for an edit that is not running", async () => {
    h.report.mockResolvedValueOnce({ ok: false, status: 409 });
    expect((await reportPost(post({}), ctx)).status).toBe(409);
  });
});

describe("the speech route", () => {
  it("needs the secret and a running job", async () => {
    expect((await speechPost(post({ kind: "chunk", data: audio }, {}), ctx)).status).toBe(401);
    h.job = { ...h.job, status: "DONE" };
    expect((await speechPost(post({ kind: "chunk", data: audio }), ctx)).status).toBe(409);
    h.job = null;
    expect((await speechPost(post({ kind: "chunk", data: audio }), ctx)).status).toBe(409);
  });

  it("returns the words of a piece and counts a billed reading on the job", async () => {
    h.piece.mockResolvedValue({ ok: true, text: "سڵاو", counted: true });
    const r = await speechPost(post({ kind: "chunk", mime: "audio/mp4", data: audio }), ctx);
    expect(await r.json()).toEqual({ text: "سڵاو" });
    expect(h.update).toHaveBeenCalledWith({ where: { id: "e1" }, data: { aiChunks: { increment: 1 } } });
    expect(h.piece.mock.calls[0][0]).toEqual({ tenantId: "t1", userId: "u1" });
  });

  it("returns no words (not an error) for silence, and counts nothing when nothing was billed", async () => {
    h.piece.mockResolvedValue({ ok: false, code: "empty", counted: false });
    expect(await (await speechPost(post({ kind: "chunk", data: audio }), ctx)).json()).toEqual({ text: "" });
    expect(h.update).not.toHaveBeenCalled();
  });

  it("answers 402 when the allowance is used up, so the edit goes on without subtitles", async () => {
    h.piece.mockResolvedValue({ ok: false, code: "allowance", counted: false });
    const r = await speechPost(post({ kind: "chunk", data: audio }), ctx);
    expect(r.status).toBe(402);
    expect(await r.json()).toEqual({ code: "allowance" });
  });

  it("refuses a piece that is empty or far too big", async () => {
    expect((await speechPost(post({ kind: "chunk", data: "" }), ctx)).status).toBe(400);
    expect((await speechPost(post({ kind: "chunk", data: "A".repeat(2_000_000) }), ctx)).status).toBe(400);
    expect(h.piece).not.toHaveBeenCalled();
  });

  it("translates lines, and refuses a bad language or a bad list", async () => {
    h.translate.mockResolvedValue(["a", "b"]);
    expect(await (await speechPost(post({ kind: "translate", to: "ar", lines: ["x", "y"] }), ctx)).json()).toEqual({ lines: ["a", "b"] });
    expect(h.translate).toHaveBeenCalledWith("t1", ["x", "y"], "ar");
    expect((await speechPost(post({ kind: "translate", to: "fr", lines: ["x"] }), ctx)).status).toBe(400);
    expect((await speechPost(post({ kind: "translate", to: "en", lines: [] }), ctx)).status).toBe(400);
    expect((await speechPost(post({ kind: "translate", to: "en", lines: ["x", 5] }), ctx)).status).toBe(400);
    h.translate.mockResolvedValue(null);
    expect((await speechPost(post({ kind: "translate", to: "en", lines: ["x"] }), ctx)).status).toBe(502);
  });

  it("refuses anything else", async () => {
    expect((await speechPost(post({ kind: "other" }), ctx)).status).toBe(400);
  });
});
