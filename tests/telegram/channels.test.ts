import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  oAuthCredential: { findFirst: vi.fn() },
  telegramChat: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  telegramChatStat: { upsert: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/vault", () => ({ vaultEncrypt: (s: string) => s, vaultDecrypt: () => "123:TEST" }));

import {
  addChannel,
  listChannels,
  recordMyChatMember,
  removeChannel,
  sampleMembers,
  setAutopost,
} from "@/lib/telegram/channels";

const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const err = (status: number, description: string) =>
  new Response(JSON.stringify({ ok: false, error_code: status, description }), { status });

function fetchBy(map: Record<string, () => Response>) {
  return vi.fn(async (url: string) => (map[String(url).split("/").pop() as string] ?? (() => ok(true)))());
}
const channelChat = { id: -1001234567890, type: "channel", title: "Shop news", username: "shopnews" };
const adminMember = { status: "administrator", can_post_messages: true };

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  for (const m of [h.store, h.oAuthCredential, h.telegramChat, h.telegramChatStat]) for (const f of Object.values(m)) f.mockReset();
  h.store.findFirst.mockResolvedValue({ tenantId: "t1", tgBotId: "777" });
  h.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: "x" });
  h.telegramChat.findFirst.mockResolvedValue(null);
  h.telegramChat.count.mockResolvedValue(0);
  h.telegramChat.upsert.mockImplementation(async (a: { create: object }) => ({ id: "r1", ...a.create }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("addChannel", () => {
  it("adds a public channel by @name", async () => {
    const f = fetchBy({ getChat: () => ok(channelChat), getChatMember: () => ok(adminMember), getChatMemberCount: () => ok(42) });
    vi.stubGlobal("fetch", f);
    const r = await addChannel("s1", "t1", "@shopnews");
    expect(r.ok).toBe(true);
    const call = h.telegramChat.upsert.mock.calls[0][0];
    expect(call.create).toMatchObject({ storeId: "s1", chatId: "-1001234567890", kind: "channel", canPost: true, members: 42 });
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body).chat_id).toBe("@shopnews");
    expect(JSON.stringify(r)).not.toContain("123:TEST");
  });

  it("adds a private channel by id", async () => {
    vi.stubGlobal("fetch", fetchBy({ getChat: () => ok({ ...channelChat, username: undefined }), getChatMember: () => ok(adminMember), getChatMemberCount: () => ok(3) }));
    const r = await addChannel("s1", "t1", "-1001234567890");
    expect(r.ok).toBe(true);
  });

  it("refuses a bot that is only a member", async () => {
    vi.stubGlobal("fetch", fetchBy({ getChat: () => ok(channelChat), getChatMember: () => ok({ status: "member" }) }));
    expect(await addChannel("s1", "t1", "@shopnews")).toEqual({ ok: false, code: "not_admin" });
    expect(h.telegramChat.upsert).not.toHaveBeenCalled();
  });

  it("refuses an admin without the post right", async () => {
    vi.stubGlobal("fetch", fetchBy({ getChat: () => ok(channelChat), getChatMember: () => ok({ status: "administrator", can_post_messages: false }) }));
    expect(await addChannel("s1", "t1", "@shopnews")).toEqual({ ok: false, code: "no_post_right" });
  });

  it("refuses the sixth channel but allows refreshing a known one", async () => {
    vi.stubGlobal("fetch", fetchBy({ getChat: () => ok(channelChat), getChatMember: () => ok(adminMember), getChatMemberCount: () => ok(1) }));
    h.telegramChat.count.mockResolvedValue(5);
    expect(await addChannel("s1", "t1", "@shopnews")).toEqual({ ok: false, code: "limit" });
    h.telegramChat.findFirst.mockResolvedValue({ id: "r1" });
    expect((await addChannel("s1", "t1", "@shopnews")).ok).toBe(true);
  });

  it("maps refs, unknown chats, a bad token and a missing bot", async () => {
    vi.stubGlobal("fetch", fetchBy({ getChat: () => err(400, "Bad Request: chat not found") }));
    expect(await addChannel("s1", "t1", "https://t.me/+abc")).toEqual({ ok: false, code: "invite_link" });
    expect(await addChannel("s1", "t1", "no way")).toEqual({ ok: false, code: "bad_ref" });
    expect(await addChannel("s1", "t1", "@unknownchan")).toEqual({ ok: false, code: "not_found" });
    vi.stubGlobal("fetch", fetchBy({ getChat: () => err(401, "Unauthorized") }));
    expect(await addChannel("s1", "t1", "@unknownchan")).toEqual({ ok: false, code: "token" });
    h.store.findFirst.mockResolvedValue({ tenantId: "t1", tgBotId: null });
    expect(await addChannel("s1", "t1", "@unknownchan")).toEqual({ ok: false, code: "token" });
  });

  it("is a no-op with the flag off", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await addChannel("s1", "t1", "@shopnews")).toEqual({ ok: false, code: "other" });
    expect(await recordMyChatMember("s1", "t1", {})).toBe("ignored");
    expect(await listChannels("s1")).toEqual([]);
    expect(await sampleMembers("s1")).toEqual([]);
    expect(await removeChannel("s1", "r1")).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(h.store.findFirst).not.toHaveBeenCalled();
    expect(h.telegramChat.findMany).not.toHaveBeenCalled();
  });
});

describe("recordMyChatMember", () => {
  const upd = (status: string, extra: object = {}) => ({
    my_chat_member: { chat: channelChat, new_chat_member: { status, ...extra } },
  });

  it("creates a row when the bot becomes admin", async () => {
    expect(await recordMyChatMember("s1", "t1", upd("administrator", { can_post_messages: true }))).toBe("added");
    expect(h.telegramChat.upsert.mock.calls[0][0].create).toMatchObject({ chatId: "-1001234567890", canPost: true });
  });

  it("keeps the row but clears canPost on removal", async () => {
    h.telegramChat.updateMany.mockResolvedValue({ count: 1 });
    expect(await recordMyChatMember("s1", "t1", upd("kicked"))).toBe("removed");
    expect(h.telegramChat.updateMany.mock.calls[0][0].data).toMatchObject({ canPost: false });
    expect(h.telegramChat.deleteMany).not.toHaveBeenCalled();
  });

  it("ignores private chats and unknown removals", async () => {
    expect(await recordMyChatMember("s1", "t1", { my_chat_member: { chat: { id: 5, type: "private" }, new_chat_member: { status: "kicked" } } })).toBe("ignored");
    h.telegramChat.updateMany.mockResolvedValue({ count: 0 });
    expect(await recordMyChatMember("s1", "t1", upd("left"))).toBe("ignored");
  });
});

describe("sampleMembers", () => {
  it("writes one stat per channel per day and returns the trend", async () => {
    vi.stubGlobal("fetch", fetchBy({ getChatMemberCount: () => ok(50) }));
    h.telegramChat.findMany.mockResolvedValue([{ id: "r1", chatId: "-100", title: "T", canPost: true }]);
    h.telegramChatStat.findMany.mockResolvedValue([{ chatRowId: "r1", day: "2026-12-21", members: 50 }]);
    await sampleMembers("s1");
    const r = await sampleMembers("s1");
    const keys = h.telegramChatStat.upsert.mock.calls.map((c) => JSON.stringify(c[0].where));
    expect(new Set(keys).size).toBe(1);
    expect(h.telegramChatStat.upsert.mock.calls[0][0].where.chatRowId_day.chatRowId).toBe("r1");
    expect(r).toEqual([{ id: "r1", chatId: "-100", title: "T", points: [{ day: "2026-12-21", members: 50 }] }]);
  });
});

describe("removeChannel and setAutopost", () => {
  it("removes only our rows, never calls Telegram", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    h.telegramChat.findFirst.mockResolvedValue({ id: "r1" });
    expect(await removeChannel("s1", "r1")).toBe(true);
    expect(h.telegramChat.deleteMany).toHaveBeenCalledWith({ where: { id: "r1", storeId: "s1" } });
    expect(f).not.toHaveBeenCalled();
  });

  it("refuses autopost on a channel the bot cannot post in", async () => {
    h.telegramChat.findFirst.mockResolvedValue({ canPost: false });
    expect(await setAutopost("s1", "r1", true)).toEqual({ ok: false, code: "no_post_right" });
    expect((await setAutopost("s1", "r1", false)).ok).toBe(true);
  });
});
