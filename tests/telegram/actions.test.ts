import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ws: null as null | { id: string; kind: string; role: string },
  connectBot: vi.fn(),
  disconnectBot: vi.fn(),
  forget: vi.fn(),
  auditCreate: vi.fn(),
  storeFind: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: h.auditCreate }, store: { findFirst: h.storeFind } } }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("@/lib/shop/forget", () => ({ forgetStoredMessages: h.forget }));
vi.mock("@/lib/telegram/account", () => ({ connectBot: h.connectBot, disconnectBot: h.disconnectBot }));
vi.mock("../../src/app/app/data", () => ({ currentWorkspace: async () => h.ws }));

import { connectTelegramAction, disconnectTelegramAction } from "@/app/app/telegram/actions";
import { telegramAr } from "@/lib/i18n/telegram.ar";
import { telegramCkb } from "@/lib/i18n/telegram.ckb";
import { telegramEn } from "@/lib/i18n/telegram.en";

const TOKEN = "123456:TEST";

describe("telegram actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue({ id: "s1" });
    h.connectBot.mockResolvedValue({ ok: true, botId: "99", username: "shop_bot" });
    h.disconnectBot.mockResolvedValue({ ok: true, oldBotId: "99" });
  });

  it("refuses when the flag is off", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    expect(await connectTelegramAction(TOKEN)).toEqual({ ok: false, error: "off" });
    expect(h.connectBot).not.toHaveBeenCalled();
  });

  it("refuses when signed out", async () => {
    h.ws = null;
    const r = await connectTelegramAction(TOKEN);
    expect(r.ok).toBe(false);
    expect(h.connectBot).not.toHaveBeenCalled();
  });

  it("refuses a role that cannot configure", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "MEMBER" };
    const r = await connectTelegramAction(TOKEN);
    expect(r).toEqual({ ok: false, error: telegramEn.errors.notAllowed });
    expect(h.connectBot).not.toHaveBeenCalled();
  });

  it("connects with the trimmed token and audits without it", async () => {
    const r = await connectTelegramAction(`  ${TOKEN}  `);
    expect(r).toEqual({ ok: true, username: "shop_bot" });
    expect(h.connectBot).toHaveBeenCalledWith("s1", "t1", TOKEN);
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("TEST");
  });

  it("maps error codes to words", async () => {
    h.connectBot.mockResolvedValue({ ok: false, code: "bot_in_use", message: "x" });
    expect(await connectTelegramAction(TOKEN)).toEqual({ ok: false, error: telegramEn.errors.bot_in_use });
  });

  it("forgets stored messages after a disconnect", async () => {
    expect(await disconnectTelegramAction()).toEqual({ ok: true });
    expect(h.forget).toHaveBeenCalledWith("t1", "TELEGRAM", "99");
  });

  it("word files have identical key sets", () => {
    const keys = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v).map((s) => `${k}.${s}`) : [k]));
    expect(keys(telegramCkb)).toEqual(keys(telegramEn));
    expect(keys(telegramAr)).toEqual(keys(telegramEn));
  });
});
