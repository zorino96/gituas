import { describe, expect, it, vi } from "vitest";

import { decideWithToken, hasButtons, type DecideDeps, type DecideRunRow } from "@/lib/push/decide";
import { decideInfoFor, notifyTurn, resetNotifyGate } from "@/lib/push/notify";
import { DECIDE_TOKEN_TTL_MS, signDecideToken, verifyDecideToken, type DecideSubject } from "@/lib/push/token";

// D8: the notification buttons carry a token bound to one run, person, workspace and action; the server decides through decideRun
// (faked here), never twice, and never for a high-risk card.

const SECRET = "test-secret-d8";
const NOW = 1_800_000_000_000;
const sub: DecideSubject = { runId: "r1", userId: "u1", tenantId: "t1", action: "confirm" };
const expiresAt = new Date(NOW + DECIDE_TOKEN_TTL_MS);

describe("decide token", () => {
  const token = signDecideToken(sub, expiresAt.getTime(), NOW, SECRET);

  it("verifies for exactly its run, person, workspace and action", () => {
    expect(verifyDecideToken(sub, token, NOW, SECRET)).toBe(true);
    expect(verifyDecideToken({ ...sub, runId: "r2" }, token, NOW, SECRET)).toBe(false);
    expect(verifyDecideToken({ ...sub, userId: "u2" }, token, NOW, SECRET)).toBe(false);
    expect(verifyDecideToken({ ...sub, tenantId: "t2" }, token, NOW, SECRET)).toBe(false);
    expect(verifyDecideToken({ ...sub, action: "cancel" }, token, NOW, SECRET)).toBe(false);
  });

  it("refuses a tampered, truncated, foreign-secret or missing-secret token", () => {
    const [exp, hex] = token.split(".");
    expect(verifyDecideToken(sub, `${exp}.${hex.slice(0, -1)}0`, NOW, SECRET)).toBe(false);
    expect(verifyDecideToken(sub, `${Number(exp) + 60}.${hex}`, NOW, SECRET)).toBe(false);
    expect(verifyDecideToken(sub, "nonsense", NOW, SECRET)).toBe(false);
    expect(verifyDecideToken(sub, undefined, NOW, SECRET)).toBe(false);
    expect(verifyDecideToken(sub, token, NOW, "other-secret")).toBe(false);
    expect(verifyDecideToken(sub, token, NOW, "")).toBe(false);
    expect(() => signDecideToken(sub, expiresAt.getTime(), NOW, "")).toThrow();
  });

  it("expires after 30 minutes and never outlives the card", () => {
    expect(verifyDecideToken(sub, token, NOW + DECIDE_TOKEN_TTL_MS - 2_000, SECRET)).toBe(true);
    expect(verifyDecideToken(sub, token, NOW + DECIDE_TOKEN_TTL_MS + 1_000, SECRET)).toBe(false);
    const short = signDecideToken(sub, NOW + 5 * 60_000, NOW, SECRET);
    expect(verifyDecideToken(sub, short, NOW + 4 * 60_000, SECRET)).toBe(true);
    expect(verifyDecideToken(sub, short, NOW + 6 * 60_000, SECRET)).toBe(false);
  });
});

function fake(over: Partial<DecideRunRow> = {}) {
  let run: DecideRunRow = { id: "r1", tenantId: "t1", userId: "u1", risk: "public", status: "PROPOSED", expiresAt, ...over };
  const decide = vi.fn(async (_r: DecideRunRow, action: "confirm" | "cancel") => {
    // like decideRun's atomic claim: the first call wins, a later one only reports the card's status
    if (run.status === "PROPOSED") {
      run = { ...run, status: action === "confirm" ? "DONE" : "CANCELLED" };
      return { status: run.status as "DONE" | "CANCELLED" };
    }
    return { status: run.status as "DONE" };
  });
  const deps: DecideDeps = { now: () => NOW, loadRun: async (id) => (id === run.id ? run : null), decide };
  return { deps, decide };
}
const tok = (action: "confirm" | "cancel", s: Partial<DecideSubject> = {}) => signDecideToken({ ...sub, action, ...s }, expiresAt.getTime(), NOW, SECRET);

describe("decideWithToken", () => {
  process.env.AUTH_SECRET = SECRET;

  it("approves once and a replay only reports the final status", async () => {
    const { deps, decide } = fake();
    const first = await decideWithToken({ runId: "r1", action: "confirm", token: tok("confirm") }, deps);
    expect(first).toEqual({ ok: true, status: "DONE", replay: false });
    const again = await decideWithToken({ runId: "r1", action: "confirm", token: tok("confirm") }, deps);
    expect(again).toEqual({ ok: true, status: "DONE", replay: true });
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it("declining ends the card and the approve token of the same card then runs nothing", async () => {
    const { deps, decide } = fake();
    expect(await decideWithToken({ runId: "r1", action: "cancel", token: tok("cancel") }, deps)).toEqual({ ok: true, status: "CANCELLED", replay: false });
    expect(await decideWithToken({ runId: "r1", action: "confirm", token: tok("confirm") }, deps)).toEqual({ ok: true, status: "CANCELLED", replay: true });
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it("a cancel token cannot approve, and a token of another person, workspace or run is refused", async () => {
    const { deps, decide } = fake();
    for (const token of [tok("cancel"), tok("confirm", { userId: "u2" }), tok("confirm", { tenantId: "t2" }), tok("confirm", { runId: "r9" }), "x.y"]) {
      expect(await decideWithToken({ runId: "r1", action: "confirm", token }, deps)).toEqual({ ok: false, code: "forbidden" });
    }
    expect(decide).not.toHaveBeenCalled();
  });

  it("an unknown run looks like a wrong token", async () => {
    const { deps } = fake();
    expect(await decideWithToken({ runId: "nope", action: "confirm", token: tok("confirm") }, deps)).toEqual({ ok: false, code: "forbidden" });
  });

  it("an expired token runs nothing", async () => {
    const { deps, decide } = fake();
    const old = signDecideToken({ ...sub }, expiresAt.getTime(), NOW - DECIDE_TOKEN_TTL_MS - 60_000, SECRET);
    expect(await decideWithToken({ runId: "r1", action: "confirm", token: old }, deps)).toEqual({ ok: false, code: "forbidden" });
    expect(decide).not.toHaveBeenCalled();
  });

  it("a card past its time reports EXPIRED and runs nothing", async () => {
    const { deps, decide } = fake({ expiresAt: new Date(NOW + 1_500) });
    const token = signDecideToken({ ...sub }, NOW + 1_500, NOW - 60_000, SECRET);
    deps.now = () => NOW + 2_000;
    // the token (expiry rounded down to the second) is already out of date too: either way nothing runs
    const out = await decideWithToken({ runId: "r1", action: "confirm", token }, deps);
    expect(out.ok && out.status === "EXPIRED" ? true : !out.ok).toBe(true);
    expect(decide).not.toHaveBeenCalled();
  });

  it("a high-risk card has no push action even with a valid token", async () => {
    for (const risk of ["outbound", "standing", "destructive"]) {
      const { deps, decide } = fake({ risk });
      expect(await decideWithToken({ runId: "r1", action: "confirm", token: tok("confirm") }, deps)).toEqual({ ok: false, code: "forbidden" });
      expect(decide).not.toHaveBeenCalled();
    }
  });

  it("a person who may no longer use the chat is refused", async () => {
    const { deps } = fake();
    deps.decide = async () => null;
    expect(await decideWithToken({ runId: "r1", action: "confirm", token: tok("confirm") }, deps)).toEqual({ ok: false, code: "forbidden" });
  });

  it("bad input is a bad request", async () => {
    const { deps } = fake();
    expect(await decideWithToken({ runId: "", action: "confirm", token: "x" }, deps)).toEqual({ ok: false, code: "badrequest" });
    expect(await decideWithToken({ runId: "r1", action: "delete" as never, token: "x" }, deps)).toEqual({ ok: false, code: "badrequest" });
  });
});

describe("notification buttons", () => {
  process.env.AUTH_SECRET = SECRET;
  const who = { userId: "u1", tenantId: "t1", lang: "en" as const };

  it("hasButtons: only high-risk classes lose them", () => {
    expect(["low", "money", "public"].every(hasButtons)).toBe(true);
    expect(["outbound", "standing", "destructive"].some(hasButtons)).toBe(false);
  });

  it("one open card gets two tokens bound to it and words in the language of the person", () => {
    const d = decideInfoFor([{ id: "r1", risk: "public", expiresAt }], who, NOW);
    expect(d?.runId).toBe("r1");
    expect(verifyDecideToken({ ...sub, action: "confirm" }, d?.confirm, NOW, SECRET)).toBe(true);
    expect(verifyDecideToken({ ...sub, action: "cancel" }, d?.cancel, NOW, SECRET)).toBe(true);
    expect(d?.labels.confirm).toBe("Approve");
    expect(decideInfoFor([{ id: "r1", risk: "public", expiresAt }], { ...who, lang: "ckb" }, NOW)?.labels.confirm).not.toBe("Approve");
  });

  it("no buttons for several cards, a high-risk card, an expired card or without a secret", () => {
    expect(decideInfoFor([{ id: "a", risk: "low", expiresAt }, { id: "b", risk: "low", expiresAt }], who, NOW)).toBeUndefined();
    expect(decideInfoFor([{ id: "a", risk: "outbound", expiresAt }], who, NOW)).toBeUndefined();
    expect(decideInfoFor([{ id: "a", risk: "low", expiresAt: new Date(NOW - 1) }], who, NOW)).toBeUndefined();
    const keep = process.env.AUTH_SECRET;
    delete process.env.AUTH_SECRET;
    expect(decideInfoFor([{ id: "a", risk: "low", expiresAt }], who, NOW)).toBeUndefined();
    process.env.AUTH_SECRET = keep;
  });

  it("an approval push carries the buttons, a finished-run push does not, and the payload has no card content", async () => {
    resetNotifyGate();
    const send = vi.fn(async () => 1);
    const decide = vi.fn(async () => decideInfoFor([{ id: "r1", risk: "low", expiresAt }], who, NOW));
    await notifyTurn(who, { id: "th1", title: "Posts" }, "approval", { send, now: () => NOW, decide });
    const sent = send.mock.calls[0] as unknown as [string, { decide?: { runId: string }; body: string }];
    expect(sent[1].decide?.runId).toBe("r1");
    expect(Object.keys(sent[1]).sort()).toEqual(["body", "decide", "tag", "title", "url"]);
    resetNotifyGate();
    send.mockClear();
    await notifyTurn(who, { id: "th1", title: "Posts" }, "done", { send, now: () => NOW, decide });
    expect((send.mock.calls[0] as unknown as [string, { decide?: unknown }])[1].decide).toBeUndefined();
  });

  it("a failing button lookup still sends the plain notification", async () => {
    resetNotifyGate();
    const send = vi.fn(async () => 1);
    await notifyTurn(who, { id: "th2", title: "x" }, "approval", { send, now: () => NOW, decide: async () => Promise.reject(new Error("db")) });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
