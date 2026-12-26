import { Prisma } from "@/generated/prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), update: vi.fn() },
  oAuthCredential: { upsert: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn() },
  telegramChat: { findMany: vi.fn(), deleteMany: vi.fn() },
  telegramChatStat: { deleteMany: vi.fn() },
  telegramContact: { deleteMany: vi.fn() },
  telegramStart: { deleteMany: vi.fn() },
  telegramBusinessConnection: { deleteMany: vi.fn() },
  telegramPost: { deleteMany: vi.fn() },
  conversationMessage: { deleteMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/vault", () => ({
  vaultEncrypt: (s: string) => `enc(${s})`,
  vaultDecrypt: (s: string) => {
    if (s === "broken") throw new Error("bad blob");
    return s.replace(/^enc\(|\)$/g, "");
  },
}));

import { connectBot, disconnectBot, secretMatches, tgTokenFor } from "@/lib/telegram/account";
import { createHash } from "node:crypto";

const TOKEN = "123456:" + "A".repeat(35);
const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const err = (status: number, description: string) =>
  new Response(JSON.stringify({ ok: false, error_code: status, description }), { status });

function fetchBy(map: Record<string, () => Response>) {
  return vi.fn(async (url: string) => {
    const m = String(url).split("/").pop() as string;
    return (map[m] ?? (() => ok(true)))();
  });
}

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://gituas.com");
  for (const m of [h.store, h.oAuthCredential, h.telegramChat, h.telegramChatStat, h.telegramContact, h.telegramStart, h.telegramBusinessConnection, h.telegramPost, h.conversationMessage]) for (const f of Object.values(m)) f.mockReset();
  h.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: null });
  h.store.update.mockResolvedValue({});
  h.oAuthCredential.upsert.mockResolvedValue({});
  h.oAuthCredential.deleteMany.mockResolvedValue({ count: 1 });
  h.telegramChat.findMany.mockResolvedValue([{ id: "c1" }]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("connectBot", () => {
  it("connects: sets the webhook, then stores the credential and the store columns", async () => {
    const f = fetchBy({ getMe: () => ok({ id: 777, username: "shopbot" }) });
    vi.stubGlobal("fetch", f);
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tgBotId: null }).mockResolvedValueOnce(null);
    const r = await connectBot("s1", "t1", ` ${TOKEN} `);
    expect(r).toEqual({ ok: true, botId: "777", username: "shopbot" });
    const hookBody = JSON.parse((f.mock.calls.find((c) => String(c[0]).endsWith("setWebhook")) as unknown as [string, { body: string }])[1].body);
    expect(hookBody.url).toBe("https://gituas.com/api/webhooks/telegram/777");
    const up = h.oAuthCredential.upsert.mock.calls[0][0];
    expect(up.create).toMatchObject({ provider: "TELEGRAM", providerAccountId: "777", providerAccountName: "@shopbot", scopes: [] });
    expect(up.create.tokenEncrypted).toBe(`enc(${TOKEN})`);
    const data = h.store.update.mock.calls[0][0].data;
    expect(data.tgBotId).toBe("777");
    expect(data.tgWebhookVer).toBe(2);
    expect(hookBody.allowed_updates).toContain("my_chat_member");
    expect(data.tgWebhookSecretHash).toBe(createHash("sha256").update(hookBody.secret_token).digest("hex"));
    expect(data).not.toHaveProperty("pausedReason");
  });

  it("a switch to a different bot drops the owner chat; the first connect and the same bot keep it", async () => {
    const f = fetchBy({ getMe: () => ok({ id: 777, username: "shopbot" }) });
    vi.stubGlobal("fetch", f);
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tgBotId: "555" }).mockResolvedValueOnce(null);
    await connectBot("s1", "t1", TOKEN);
    expect(h.store.update.mock.calls[0][0].data).toMatchObject({ tgBotId: "777", tgOwnerChatId: null, tgOwnerLinkHash: null, tgOwnerLinkedAt: null });
    h.store.update.mockClear();
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tgBotId: "777" }).mockResolvedValueOnce(null);
    await connectBot("s1", "t1", TOKEN);
    expect(h.store.update.mock.calls[0][0].data).not.toHaveProperty("tgOwnerChatId");
  });

  it("rejects a bad shape without calling Telegram", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await connectBot("s1", "t1", "not-a-token");
    expect(r).toMatchObject({ ok: false, code: "bad_format" });
    expect(f).not.toHaveBeenCalled();
  });

  it("bad token (getMe 401)", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: () => err(401, "Unauthorized") }));
    const r = await connectBot("s1", "t1", TOKEN);
    expect(r).toMatchObject({ ok: false, code: "bad_token" });
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("refuses a bot that another store already uses", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: () => ok({ id: 777, username: "b" }) }));
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tgBotId: null }).mockResolvedValueOnce({ id: "other" });
    const r = await connectBot("s1", "t1", TOKEN);
    expect(r).toMatchObject({ ok: false, code: "bot_in_use" });
    expect(h.oAuthCredential.upsert).not.toHaveBeenCalled();
  });

  it("setWebhook failure leaves the database untouched and hides the token", async () => {
    vi.stubGlobal(
      "fetch",
      fetchBy({ getMe: () => ok({ id: 777, username: "b" }), setWebhook: () => err(400, `bad webhook for ${TOKEN}`) }),
    );
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tgBotId: null }).mockResolvedValueOnce(null);
    const r = await connectBot("s1", "t1", TOKEN);
    expect(r).toMatchObject({ ok: false, code: "webhook_failed" });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(h.oAuthCredential.upsert).not.toHaveBeenCalled();
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("removes the webhook when saving fails", async () => {
    const f = fetchBy({ getMe: () => ok({ id: 777, username: "b" }) });
    vi.stubGlobal("fetch", f);
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tgBotId: null }).mockResolvedValueOnce(null);
    h.store.update.mockRejectedValueOnce(new Error("db down"));
    const r = await connectBot("s1", "t1", TOKEN);
    expect(r).toMatchObject({ ok: false, code: "webhook_failed" });
    expect(f.mock.calls.some((c) => String(c[0]).endsWith("deleteWebhook"))).toBe(true);
  });

  it("refuses without an https origin", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubGlobal("fetch", vi.fn());
    expect(await connectBot("s1", "t1", TOKEN)).toMatchObject({ ok: false, code: "no_origin" });
  });

  it("flag off", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await connectBot("s1", "t1", TOKEN)).toMatchObject({ ok: false, code: "flag_off" });
    expect(await disconnectBot("s1", "t1")).toMatchObject({ ok: false, code: "flag_off" });
    expect(f).not.toHaveBeenCalled();
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });
});

describe("disconnectBot", () => {
  it("deletes the webhook and credential, clears the Telegram columns and forgets phase 2 rows, returns the old bot id", async () => {
    const f = fetchBy({});
    vi.stubGlobal("fetch", f);
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tenantId: "t1", tgBotId: "777" });
    h.oAuthCredential.findFirst.mockResolvedValueOnce({ tokenEncrypted: `enc(${TOKEN})` });
    const r = await disconnectBot("s1", "t1");
    expect(r).toEqual({ ok: true, oldBotId: "777" });
    expect(f.mock.calls.some((c) => String(c[0]).endsWith("deleteWebhook"))).toBe(true);
    expect(h.oAuthCredential.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: "t1", provider: "TELEGRAM", providerAccountId: "777" },
    });
    expect(h.store.update.mock.calls[0][0].data).toEqual({
      tgBotId: null,
      tgBotUsername: null,
      tgWebhookSecretHash: null,
      tgWelcome: null,
      tgWebhookVer: null,
      tgOrderNotices: null,
      tgOwnerChatId: null,
      tgOwnerAlerts: Prisma.DbNull,
      tgOwnerLinkHash: null,
      tgOwnerLinkExp: null,
      tgOwnerLinkedAt: null,
    });
    expect(h.telegramChatStat.deleteMany).toHaveBeenCalledWith({ where: { chatRowId: { in: ["c1"] } } });
    for (const m of [h.telegramChat, h.telegramContact, h.telegramStart, h.telegramBusinessConnection, h.telegramPost]) {
      expect(m.deleteMany).toHaveBeenCalledWith({ where: { storeId: "s1" } });
    }
  });

  it("deletes the buyers' chats of this shop before the bot's id is cleared, and keeps the bot when that fails", async () => {
    vi.stubGlobal("fetch", fetchBy({}));
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tenantId: "t1", tgBotId: "777" });
    await disconnectBot("s1", "t1");
    expect(h.conversationMessage.deleteMany).toHaveBeenCalledWith({ where: { storeId: "s1", platform: "TELEGRAM" } });
    expect(h.conversationMessage.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(h.store.update.mock.invocationCallOrder[0]);

    h.store.update.mockClear();
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tenantId: "t1", tgBotId: "777" });
    h.conversationMessage.deleteMany.mockRejectedValueOnce(new Error("db down"));
    await expect(disconnectBot("s1", "t1")).rejects.toThrow("db down");
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("still disconnects when the extra tables are missing", async () => {
    vi.stubGlobal("fetch", fetchBy({}));
    h.store.findFirst.mockResolvedValueOnce({ id: "s1", tenantId: "t1", tgBotId: "777" });
    h.oAuthCredential.findFirst.mockResolvedValueOnce({ tokenEncrypted: `enc(${TOKEN})` });
    h.telegramChat.findMany.mockRejectedValueOnce(new Error("relation does not exist"));
    expect(await disconnectBot("s1", "t1")).toEqual({ ok: true, oldBotId: "777" });
  });

  it("is a no-op when no bot is connected", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect(await disconnectBot("s1", "t1")).toEqual({ ok: true, oldBotId: null });
    expect(h.store.update).not.toHaveBeenCalled();
  });
});

describe("tgTokenFor", () => {
  it("decrypts the token", async () => {
    h.oAuthCredential.findFirst.mockResolvedValueOnce({ tokenEncrypted: `enc(${TOKEN})` });
    expect(await tgTokenFor({ tenantId: "t1", tgBotId: "777" })).toBe(TOKEN);
  });
  it("null when missing, undecryptable, no bot or flag off; never throws", async () => {
    h.oAuthCredential.findFirst.mockResolvedValueOnce(null);
    expect(await tgTokenFor({ tenantId: "t1", tgBotId: "777" })).toBeNull();
    h.oAuthCredential.findFirst.mockResolvedValueOnce({ tokenEncrypted: "broken" });
    expect(await tgTokenFor({ tenantId: "t1", tgBotId: "777" })).toBeNull();
    h.oAuthCredential.findFirst.mockRejectedValueOnce(new Error("db"));
    expect(await tgTokenFor({ tenantId: "t1", tgBotId: "777" })).toBeNull();
    expect(await tgTokenFor({ tenantId: "t1", tgBotId: null })).toBeNull();
    vi.stubEnv("TELEGRAM_ENABLED", "0");
    expect(await tgTokenFor({ tenantId: "t1", tgBotId: "777" })).toBeNull();
  });
});

describe("secretMatches", () => {
  const hash = createHash("sha256").update("s3cret").digest("hex");
  it("true for the right secret", () => expect(secretMatches("s3cret", hash)).toBe(true));
  it("false for a wrong, null or malformed value", () => {
    expect(secretMatches("other", hash)).toBe(false);
    expect(secretMatches(null, hash)).toBe(false);
    expect(secretMatches("s3cret", null)).toBe(false);
    expect(secretMatches("s3cret", "abcd")).toBe(false);
  });
});
