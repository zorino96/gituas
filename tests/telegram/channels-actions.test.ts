import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ws: null as null | { id: string; kind: string; role: string },
  storeFind: vi.fn(),
  statFind: vi.fn(),
  auditCreate: vi.fn(),
  addChannel: vi.fn(),
  refreshChannel: vi.fn(),
  removeChannel: vi.fn(),
  setAutopost: vi.fn(),
  listChannels: vi.fn(),
  getChannel: vi.fn(),
  sendPoll: vi.fn(),
  sendText: vi.fn(),
  token: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: h.auditCreate },
    store: { findFirst: h.storeFind },
    telegramChatStat: { findMany: h.statFind },
  },
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("../../src/app/app/data", () => ({ currentWorkspace: async () => h.ws }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/telegram/channels", () => ({
  addChannel: h.addChannel,
  refreshChannel: h.refreshChannel,
  removeChannel: h.removeChannel,
  setAutopost: h.setAutopost,
  listChannels: h.listChannels,
  getChannel: h.getChannel,
}));
vi.mock("@/lib/telegram/api-more", () => ({ sendPoll: h.sendPoll, sendText: h.sendText }));

import { ChannelsCard } from "@/app/app/telegram/channels";
import {
  addChannelAction,
  listChannelsAction,
  refreshChannelAction,
  removeChannelAction,
  sendPollAction,
  setChannelAutopostAction,
  testPostAction,
} from "@/app/app/telegram/channels-actions";
import { telegramChannelsWords } from "@/lib/i18n/telegram-channels";

const en = telegramChannelsWords("en");
const row = {
  id: "c1",
  chatId: "-1001",
  kind: "channel",
  title: "Neo",
  username: "neo_shop",
  canPost: true,
  autopost: false,
  members: 120,
  membersAt: new Date("2026-12-20T00:00:00Z"),
};

describe("telegram channels actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "42" });
    h.statFind.mockResolvedValue([]);
    h.listChannels.mockResolvedValue([row]);
    h.getChannel.mockResolvedValue(row);
    h.addChannel.mockResolvedValue({ ok: true, channel: row });
    h.refreshChannel.mockResolvedValue({ ok: true, channel: row });
    h.removeChannel.mockResolvedValue(true);
    h.setAutopost.mockResolvedValue({ ok: true });
    h.token.mockResolvedValue("123:TEST");
    h.sendPoll.mockResolvedValue({ ok: true, result: { messageId: "7", chatId: "-1001", anonymous: true } });
    h.sendText.mockResolvedValue({ ok: true, result: { messageId: "8", chatId: "-1001" } });
  });

  it("flag off: every action answers off and touches nothing", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    const off = { ok: false, error: "off" };
    expect(await listChannelsAction()).toEqual(off);
    expect(await addChannelAction("@neo_shop")).toEqual(off);
    expect(await refreshChannelAction("c1")).toEqual(off);
    expect(await removeChannelAction("c1")).toEqual(off);
    expect(await setChannelAutopostAction("c1", true)).toEqual(off);
    expect(await sendPollAction("c1", { question: "q", options: ["a", "b"] })).toEqual(off);
    expect(await testPostAction("c1")).toEqual(off);
    expect(h.storeFind).not.toHaveBeenCalled();
    expect(h.addChannel).not.toHaveBeenCalled();
    expect(h.sendPoll).not.toHaveBeenCalled();
    expect(h.sendText).not.toHaveBeenCalled();
    expect(h.auditCreate).not.toHaveBeenCalled();
  });

  it("flag on for other workspaces only: a canary list keeps this one off", async () => {
    process.env.TELEGRAM_TENANTS = "someone-else";
    expect(await listChannelsAction()).toEqual({ ok: false, error: "off" });
  });

  it("refuses a role without the publish right, and a workspace that is not a shop", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "NONE" };
    expect(await addChannelAction("@neo_shop")).toEqual({ ok: false, error: en.errors.notAllowed });
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.notAllowed });
    h.ws = { id: "t1", kind: "NEWSROOM", role: "OWNER" };
    expect(await listChannelsAction()).toEqual({ ok: false, error: en.errors.shopOnly });
    h.ws = null;
    expect(await listChannelsAction()).toEqual({ ok: false, error: en.errors.signIn });
    expect(h.addChannel).not.toHaveBeenCalled();
  });

  it("a staff member (MEMBER) may publish, so may use the card", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "MEMBER" };
    expect((await listChannelsAction()).ok).toBe(true);
  });

  it("without a connected bot every action says so", async () => {
    h.storeFind.mockResolvedValue(null);
    const e = { ok: false, error: en.errors.no_bot };
    expect(await listChannelsAction()).toEqual(e);
    expect(await addChannelAction("@neo_shop")).toEqual(e);
    expect(await sendPollAction("c1", { question: "q", options: ["a", "b"] })).toEqual(e);
    expect(await testPostAction("c1")).toEqual(e);
  });

  it("lists rows with the 30 day trend and ISO dates", async () => {
    h.statFind.mockResolvedValue([
      { chatRowId: "c1", day: "2026-12-01", members: 100 },
      { chatRowId: "c1", day: "2026-12-20", members: 120 },
    ]);
    const r = await listChannelsAction();
    expect(r.ok && r.channels[0].trend).toEqual([
      { day: "2026-12-01", members: 100 },
      { day: "2026-12-20", members: 120 },
    ]);
    expect(r.ok && r.channels[0].membersAt).toBe("2026-12-20T00:00:00.000Z");
    expect(h.listChannels).toHaveBeenCalledWith("s1");
  });

  it("maps every library code of adding a channel to words", async () => {
    for (const code of ["bad_ref", "invite_link", "not_found", "not_admin", "no_post_right", "limit", "token", "other"] as const) {
      h.addChannel.mockResolvedValueOnce({ ok: false, code });
      expect(await addChannelAction("x")).toEqual({ ok: false, error: en.errors[code] });
    }
    const r = await addChannelAction("@neo_shop");
    expect(r.ok && r.channel.id).toBe("c1");
    expect(h.addChannel).toHaveBeenLastCalledWith("s1", "t1", "@neo_shop");
    expect(h.auditCreate).toHaveBeenCalledTimes(1);
  });

  it("every code has words in all three languages", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = telegramChannelsWords(lang);
      for (const code of ["bad_ref", "invite_link", "not_found", "not_admin", "no_post_right", "limit", "token", "other"] as const) {
        expect(w.errors[code].length).toBeGreaterThan(5);
      }
    }
  });

  it("refresh, remove and autopost pass through and map failures", async () => {
    expect((await refreshChannelAction("c1")).ok).toBe(true);
    h.refreshChannel.mockResolvedValueOnce({ ok: false, code: "not_found" });
    expect(await refreshChannelAction("zz")).toEqual({ ok: false, error: en.errors.not_found });
    expect(await removeChannelAction("c1")).toEqual({ ok: true });
    h.removeChannel.mockResolvedValueOnce(false);
    expect(await removeChannelAction("zz")).toEqual({ ok: false, error: en.errors.not_found });
    expect(await setChannelAutopostAction("c1", true)).toEqual({ ok: true });
    expect(h.setAutopost).toHaveBeenCalledWith("s1", "c1", true);
    h.setAutopost.mockResolvedValueOnce({ ok: false, code: "no_post_right" });
    expect(await setChannelAutopostAction("c1", true)).toEqual({ ok: false, error: en.errors.no_post_right });
  });

  it("validates a poll before any call", async () => {
    const bad = async (p: unknown, error: string) => {
      expect(await sendPollAction("c1", p as never)).toEqual({ ok: false, error });
    };
    await bad({ question: "  ", options: ["a", "b"] }, en.errors.poll_question);
    await bad({ question: "q", options: ["a"] }, en.errors.poll_options);
    await bad({ question: "q", options: ["a", "  "] }, en.errors.poll_options);
    await bad({ question: "q", options: Array.from({ length: 13 }, (_, i) => `o${i}`) }, en.errors.poll_options);
    await bad({ question: "q".repeat(301), options: ["a", "b"] }, en.errors.poll_too_long);
    await bad({ question: "q", options: ["a", "b".repeat(101)] }, en.errors.poll_too_long);
    await bad(null, en.errors.poll_question);
    expect(h.sendPoll).not.toHaveBeenCalled();
  });

  it("sends a good poll to the channel with its type and returns the post link", async () => {
    const r = await sendPollAction("c1", { question: " Which? ", options: ["a", "", " b "] });
    expect(r).toEqual({ ok: true, link: "https://t.me/neo_shop/7" });
    expect(h.sendPoll).toHaveBeenCalledWith("123:TEST", "-1001", { question: "Which?", options: ["a", "b"], chatType: "channel" });
    // The audit row names the channel, never the poll words or the token.
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("Which?");
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("123:TEST");
  });

  it("will not post to a channel the bot cannot post in, or one that is not this shop's", async () => {
    h.getChannel.mockResolvedValueOnce({ ...row, canPost: false });
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.not_admin });
    h.getChannel.mockResolvedValueOnce(null);
    expect(await sendPollAction("other", { question: "q", options: ["a", "b"] })).toEqual({ ok: false, error: en.errors.not_found });
    expect(h.sendText).not.toHaveBeenCalled();
    expect(h.sendPoll).not.toHaveBeenCalled();
  });

  it("the test post is a silent short text", async () => {
    const r = await testPostAction("c1");
    expect(r).toEqual({ ok: true, link: "https://t.me/neo_shop/8" });
    expect(h.sendText).toHaveBeenCalledWith("123:TEST", "-1001", en.test.text, { silent: true });
    expect(en.test.text.length).toBeLessThan(100);
  });

  it("maps Telegram refusals to words without leaking Telegram text", async () => {
    const err = (status: number, description: string) => ({ ok: false, status, code: status, description });
    h.sendText.mockResolvedValueOnce(err(401, "Unauthorized 123:TEST"));
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.token });
    h.sendText.mockResolvedValueOnce(err(429, "Too Many Requests"));
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.rate });
    h.sendText.mockResolvedValueOnce(err(403, "bot was kicked"));
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.not_admin });
    h.sendText.mockResolvedValueOnce(err(400, "Bad Request: chat not found"));
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.not_found });
    h.sendPoll.mockResolvedValueOnce(err(500, "boom"));
    expect(await sendPollAction("c1", { question: "q", options: ["a", "b"] })).toEqual({ ok: false, error: en.errors.failed });
    h.sendPoll.mockResolvedValueOnce(err(0, "too long: option 100"));
    expect(await sendPollAction("c1", { question: "q", options: ["a", "b"] })).toEqual({ ok: false, error: en.errors.poll_too_long });
  });

  it("a missing token answers with the token words", async () => {
    h.token.mockResolvedValueOnce(null);
    expect(await testPostAction("c1")).toEqual({ ok: false, error: en.errors.token });
  });

  it("the card renders its loading state on the server", () => {
    const html = renderToStaticMarkup(createElement(ChannelsCard));
    expect(html).toContain(telegramChannelsWords("ckb").loading);
  });
});
