import { beforeEach, describe, expect, it, vi } from "vitest";

import { notifyPayload, notifyTurn, PUSH_GAP_MS, resetNotifyGate } from "@/lib/push/notify";

// D7: the notification is short and generic, in the person's language, and at most one per thread per minute.

const thread = { id: "th1", title: "Orders of today" };
let t = 10_000;
const send = vi.fn();
const deps = { send, now: () => t };

beforeEach(() => {
  resetNotifyGate();
  send.mockReset();
  send.mockResolvedValue(1);
  t = 10_000;
});

describe("notifyPayload", () => {
  it("has the thread title, a fixed phrase in each language, a deep link and the thread as tag, and nothing else", () => {
    const en = notifyPayload("done", thread, "en");
    expect(en).toEqual({ title: "Orders of today", body: "The answer is ready", url: "/app/assistant/th1", tag: "th1" });
    expect(notifyPayload("approval", thread, "en").body).toBe("Needs your approval");
    for (const kind of ["done", "approval"] as const) {
      const bodies = (["ckb", "ar", "en"] as const).map((l) => notifyPayload(kind, thread, l).body);
      expect(new Set(bodies).size).toBe(3);
      expect(bodies.every((b) => b.length > 0)).toBe(true);
    }
    expect(notifyPayload("done", thread, "ar").body).toMatch(/[؀-ۿ]/);
  });

  it("falls back to the app name for an empty title and cuts a long one", () => {
    expect(notifyPayload("done", { id: "a", title: "  " }, "en").title).toBe("Gituas");
    expect(notifyPayload("done", { id: "a", title: "x".repeat(200) }, "en").title.length).toBe(60);
  });

  it("encodes the thread id in the link", () => {
    expect(notifyPayload("done", { id: "a/b", title: "t" }, "en").url).toBe("/app/assistant/a%2Fb");
  });
});

describe("notifyTurn", () => {
  const who = { userId: "u1", tenantId: "t1", lang: "en" as const };

  it("sends to the person inside their workspace", async () => {
    expect(await notifyTurn(who, thread, "done", deps)).toBe(true);
    expect(send).toHaveBeenCalledWith("u1", expect.objectContaining({ url: "/app/assistant/th1" }), { tenantId: "t1" });
  });

  it("sends at most one push per thread per 60 s, but another thread or another person is separate", async () => {
    await notifyTurn(who, thread, "done", deps);
    t += PUSH_GAP_MS - 1;
    expect(await notifyTurn(who, thread, "approval", deps)).toBe(false);
    expect(await notifyTurn(who, { id: "th2", title: "x" }, "done", deps)).toBe(true);
    expect(await notifyTurn({ ...who, userId: "u2" }, thread, "done", deps)).toBe(true);
    t += 1;
    expect(await notifyTurn(who, thread, "done", deps)).toBe(true);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("never throws when the sender fails", async () => {
    send.mockRejectedValue(new Error("boom"));
    await expect(notifyTurn(who, thread, "done", deps)).resolves.toBe(false);
  });
});
