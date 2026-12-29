import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// "Shall I turn your bot on?": who is asked, what one tap changes, and the card's words.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  tenant: { findUnique: vi.fn() },
  conversationMessage: { groupBy: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const data = vi.hoisted(() => ({ currentWorkspace: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/app/app/data", () => data);
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);
vi.mock("@/lib/i18n", () => ({ getLang: async () => "ckb" }));

import { BotStart } from "@/app/app/assistant/bot-start";
import { FIRST_RESULT_WORDS } from "@/lib/i18n/first-result-words";
import { SHOP_LIMITS } from "@/lib/shop/plans";
import { startBotAction } from "@/app/app/assistant/bot-start-actions";
import { botOffOf, startBot } from "@/lib/shop/bot-start";

beforeEach(() => {
  vi.resetAllMocks();
  db.store.findMany.mockResolvedValue([{ id: "s1", defaultDm: null }, { id: "s2", defaultDm: "My own words" }]);
  db.store.update.mockResolvedValue({});
  db.auditLog.create.mockResolvedValue({});
  db.conversationMessage.groupBy.mockResolvedValue([{ authorId: "a" }, { authorId: "b" }]);
});

describe("botOffOf", () => {
  it("counts the people left without an answer, only for connected shops that are off and not paused", async () => {
    expect(await botOffOf("t1")).toEqual({ waiting: 2 });
    const where = db.store.findMany.mock.calls[0][0].where;
    // Off, or only the owner's rules answer (Store.rulesOnly): the card is still offered.
    expect(where).toMatchObject({ tenantId: "t1", AND: [{ OR: [{ automationEnabled: false }, { rulesOnly: true }] }], pausedReason: null });
    expect(where.OR).toHaveLength(3);
    expect(db.conversationMessage.groupBy.mock.calls[0][0].where).toMatchObject({ outcomeReason: { in: ["store_off", "rules_only"] }, direction: "INBOUND" });
  });

  it("asks nothing when every shop is on, or the read fails; a failed count still asks", async () => {
    db.conversationMessage.groupBy.mockRejectedValueOnce(new Error("down"));
    expect(await botOffOf("t1")).toEqual({ waiting: 0 });
    db.store.findMany.mockResolvedValueOnce([]);
    expect(await botOffOf("t1")).toBeNull();
    db.store.findMany.mockRejectedValueOnce(new Error("down"));
    expect(await botOffOf("t1")).toBeNull();
  });
});

describe("outside Iraq", () => {
  const outside = () => {
    db.tenant.findUnique.mockResolvedValue({ region: "outside", gituasPlan: null, gituasPaidUntil: null });
    db.store.findFirst.mockResolvedValue({ expiryDays: 30 });
    db.store.findMany.mockResolvedValue([{ id: "s1", defaultDm: null, plan: "FREE", planPaidUntil: null }]);
  };

  it("says how many posts Free answers, read from the plan, and the days, read from the shop", async () => {
    outside();
    db.store.findFirst.mockResolvedValue({ expiryDays: 14 });
    expect(await botOffOf("t1")).toEqual({ waiting: 2, first: { posts: SHOP_LIMITS.FREE.posts, days: 14 } });
    expect(db.store.findFirst.mock.calls[0][0].orderBy).toEqual({ expiryDays: "asc" });
    expect(db.store.findFirst.mock.calls[0][0].where.OR).toEqual([{ fbPageId: { not: null } }, { igUserId: { not: null } }]);
  });

  it("names no cap on a paid plan, and offers no comment test with nothing to comment on", async () => {
    outside();
    db.store.findMany.mockResolvedValue([{ id: "s1", plan: "PRO", planPaidUntil: null }]);
    expect(await botOffOf("t1")).toEqual({ waiting: 2, first: { posts: null, days: 30 } });
    db.store.findFirst.mockResolvedValue(null);
    expect(await botOffOf("t1")).toEqual({ waiting: 2 });
  });

  it("asks an Iraqi shop exactly as before", async () => {
    db.tenant.findUnique.mockResolvedValue({ region: "iraq" });
    expect(await botOffOf("t1")).toEqual({ waiting: 2 });
    expect(db.store.findFirst).not.toHaveBeenCalled();
  });

  it("does not draw the page again after yes, so the test card stays", async () => {
    data.currentWorkspace.mockResolvedValue({ id: "t1", kind: "MERCHANT", role: "OWNER", region: "outside" });
    expect(await startBotAction("t1")).toEqual({ ok: true });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
    data.currentWorkspace.mockResolvedValue({ id: "t1", kind: "MERCHANT", role: "OWNER", region: "iraq" });
    await startBotAction("t1");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/app/automation");
  });

  it("has the card's words in all three languages, with the numbers filled in", () => {
    for (const w of Object.values(FIRST_RESULT_WORDS)) {
      for (const line of [w.see, w.firstPost, w.publish]) expect(line.length).toBeGreaterThan(5);
      for (const line of [w.test(14), w.none(14), w.cap(14)]) expect(line).toContain("14");
    }
    expect(FIRST_RESULT_WORDS.en.test(1)).toContain("the last day.");
    expect(FIRST_RESULT_WORDS.ar.test(7)).toContain("7 أيام");
    expect(FIRST_RESULT_WORDS.ar.test(30)).toContain("30 يوماً");
  });
});

describe("startBot", () => {
  it("turns replies and AI answers on, and never replaces the owner's own first message", async () => {
    expect(await startBot("t1", "ckb")).toBe(2);
    const [a, b] = db.store.update.mock.calls.map((c) => c[0]);
    expect(a.data).toEqual({ automationEnabled: true, commentRepliesOff: false, aiReplies: true, defaultDm: expect.stringContaining("سڵاو") });
    expect(b).toEqual({ where: { id: "s2" }, data: { automationEnabled: true, commentRepliesOff: false, aiReplies: true } });
  });
});

describe("startBotAction", () => {
  const ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
  it.each([
    ["signed out", null],
    ["another workspace", { ...ws, id: "t2" }],
    ["staff", { ...ws, role: "MEMBER" }],
  ])("changes nothing when %s", async (_n, who) => {
    data.currentWorkspace.mockResolvedValue(who);
    expect(await startBotAction("t1")).toEqual({ ok: false });
    expect(db.store.update).not.toHaveBeenCalled();
  });

  it("turns it on for the owner, and says so when it fails", async () => {
    data.currentWorkspace.mockResolvedValue(ws);
    expect(await startBotAction("t1")).toEqual({ ok: true });
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", action: "app.bot_start" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.store.update.mockRejectedValue(new Error("down"));
    expect(await startBotAction("t1")).toEqual({ ok: false });
  });
});

describe("the card", () => {
  it("asks with the owner's word, and names the number only when someone waits", () => {
    const html = renderToStaticMarkup(createElement(BotStart, { workspaceId: "t1", off: { waiting: 5 } }));
    expect(html).toContain("دایگیرسێنم");
    expect(html).toContain("5 کەس");
    expect(renderToStaticMarkup(createElement(BotStart, { workspaceId: "t1", off: { waiting: 0 } }))).not.toContain("0 کەس");
  });
});

describe("startBot and a rules-only shop", () => {
  it("one tap ends \"only your rules answer\"", async () => {
    db.store.findMany.mockResolvedValue([{ id: "s1", defaultDm: "My own words", rulesOnly: true }]);
    await startBot("t1", "en");
    expect(db.store.update.mock.calls[0][0].data).toEqual({ automationEnabled: true, commentRepliesOff: false, aiReplies: true, rulesOnly: false });
  });
});
