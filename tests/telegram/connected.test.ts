import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A shop whose only account is a Telegram bot counts as connected; every other store reads exactly as before.

const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  conversationMessage: { groupBy: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: vi.fn(async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER", region: null })), loadConnections: vi.fn() }));
vi.mock("@/lib/i18n", async () => ({ dict: () => en, getLang: async () => "en" }));

import { saveStoreSettingsAction } from "@/app/app/automation/actions";
import { hasTelegramBot } from "@/app/app/assistant/chat-connections";
import { accountsOfStore } from "@/lib/billing/free-trial";
import { connectFirstMode } from "@/lib/chat/connect-first";
import { en } from "@/lib/i18n/en";
import { botOffOf } from "@/lib/shop/bot-start";

const saved = () => db.store.update.mock.calls.at(-1)?.[0].data;

beforeEach(() => {
  vi.resetAllMocks();
  db.store.findMany.mockResolvedValue([{ id: "s1" }]);
  db.conversationMessage.groupBy.mockResolvedValue([{ authorId: "a" }]);
  db.store.update.mockResolvedValue({});
});
afterEach(() => vi.unstubAllEnvs());

describe("bot-start", () => {
  it("flag off: the three old accounts only", async () => {
    await botOffOf("t1");
    expect(db.store.findMany.mock.calls[0][0].where.OR).toHaveLength(3);
    expect(JSON.stringify(db.store.findMany.mock.calls[0][0].where.OR)).not.toContain("tgBotId");
  });
  it("flag on: a Telegram-only store is offered the card", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    expect(await botOffOf("t1")).toEqual({ waiting: 1 });
    expect(db.store.findMany.mock.calls[0][0].where.OR).toContainEqual({ tgBotId: { not: null } });
  });
  it("flag on for other tenants only: still the old three", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    vi.stubEnv("TELEGRAM_TENANTS", "other");
    await botOffOf("t1");
    expect(db.store.findMany.mock.calls[0][0].where.OR).toHaveLength(3);
  });
});

describe("trial accounts", () => {
  it.each([
    [{ fbPageId: "f" }, [{ platform: "FB_PAGE", externalId: "f" }]],
    [{ igUserId: "i" }, [{ platform: "IG_USER", externalId: "i" }]],
    [{ waPhoneNumberId: "w" }, [{ platform: "WA_NUMBER", externalId: "w" }]],
    [{ fbPageId: "f", tgBotId: null }, [{ platform: "FB_PAGE", externalId: "f" }]],
    [{}, []],
  ])("accountsOfStore(%j)", (s, out) => {
    expect(accountsOfStore(s)).toEqual(out);
  });
  it("a bot counts only while Telegram is on", () => {
    expect(accountsOfStore({ tgBotId: "123" })).toEqual([]);
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    expect(accountsOfStore({ tgBotId: "123" })).toEqual([{ platform: "TG_BOT", externalId: "123" }]);
  });
});

describe("connect-first and chat connections", () => {
  const none = { facebook: false, instagram: false };
  it("a bot-only shop is not 'nothing connected'; the old answers are unchanged", () => {
    expect(connectFirstMode(none)).toBe("none");
    expect(connectFirstMode({ ...none, tiktok: true })).toBe("meta");
    expect(connectFirstMode({ ...none, whatsapp: true })).toBeNull();
    expect(connectFirstMode({ ...none, telegram: true })).toBeNull();
  });
  it("hasTelegramBot asks nothing with the flag off", async () => {
    expect(await hasTelegramBot("t1")).toBe(false);
    expect(db.store.findFirst).not.toHaveBeenCalled();
  });
  it("hasTelegramBot reads the store with the flag on, and a failed read is not connected", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "1");
    db.store.findFirst.mockResolvedValueOnce({ id: "s1" });
    expect(await hasTelegramBot("t1")).toBe(true);
    expect(db.store.findFirst.mock.calls[0][0].where).toEqual({ tenantId: "t1", tgBotId: { not: null } });
    db.store.findFirst.mockRejectedValueOnce(new Error("down"));
    expect(await hasTelegramBot("t1")).toBe(false);
  });
});

describe("automation switch for a store with only a bot", () => {
  it("saves automationEnabled: nothing in the action needs a Page, Instagram or WhatsApp", async () => {
    db.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: null, igUserId: null });
    expect(await saveStoreSettingsAction("s1", { automationEnabled: true })).toMatchObject({ ok: true });
    expect(saved()).toEqual({ automationEnabled: true, commentRepliesOff: false });
  });
});
