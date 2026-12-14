import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// "Shall I turn your bot on?": who is asked, what one tap changes, and the card's words.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), update: vi.fn() },
  conversationMessage: { groupBy: vi.fn() },
  auditLog: { create: vi.fn() },
}));
const data = vi.hoisted(() => ({ currentWorkspace: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/app/app/data", () => data);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "ckb" }));

import { BotStart } from "@/app/app/assistant/bot-start";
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
    expect(where).toMatchObject({ tenantId: "t1", automationEnabled: false, pausedReason: null });
    expect(where.OR).toHaveLength(3);
    expect(db.conversationMessage.groupBy.mock.calls[0][0].where).toMatchObject({ outcomeReason: "store_off", direction: "INBOUND" });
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
