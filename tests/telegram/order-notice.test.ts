import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  order: { findFirst: vi.fn() },
  conversationMessage: { findUnique: vi.fn(), findFirst: vi.fn() },
  store: { findFirst: vi.fn(), update: vi.fn() },
  orderNotice: { create: vi.fn(), update: vi.fn() },
  telegramContact: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
  tgTokenFor: vi.fn(),
  sendTgOwnerText: vi.fn(),
  workspace: vi.fn(),
  role: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.tgTokenFor }));
vi.mock("@/lib/telegram/send", () => ({ sendTgOwnerText: h.sendTgOwnerText }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "U1" }));
vi.mock("@/lib/workspace/roles", () => ({ can: (role: string, right: string) => h.role(role, right) }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: h.workspace }));

import { setTelegramOrderNoticesAction } from "@/app/app/telegram/notice-actions";
import { telegramNoticeWords } from "@/lib/i18n/telegram-notice";
import { noticeOrderStatusChange } from "@/lib/orders/notice";
import { sendTelegramOrderNotice, setTelegramOrderNotices } from "@/lib/telegram/order-notice";

const ORDER = { id: "cmabc1234567xyz", status: "CONFIRMED", productName: "Shoes", variantLabel: "42", amountMinor: 25000, deliveryFeeMinor: 5000, currency: "IQD", sourceMessageId: "M1" };
const MSG = { platform: "TELEGRAM", storeId: "S1", authorId: "777", language: "en" };
const STORE = { id: "S1", tenantId: "T1", tgBotId: "123", tgOrderNotices: true, aiNotice: false, tenant: { region: "iraq" } };
const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.order.findFirst.mockResolvedValue(ORDER);
  h.conversationMessage.findUnique.mockResolvedValue(MSG);
  h.conversationMessage.findFirst.mockResolvedValue({ content: "how much?" });
  h.store.findFirst.mockResolvedValue(STORE);
  h.orderNotice.create.mockResolvedValue({ id: "N1" });
  h.orderNotice.update.mockResolvedValue({});
  h.telegramContact.findUnique.mockResolvedValue({ blockedBot: false, ownerBlocked: false });
  h.auditLog.create.mockResolvedValue({});
  h.tgTokenFor.mockResolvedValue("123:TEST");
  h.sendTgOwnerText.mockResolvedValue({ ok: true, id: "9", recipientId: "777" });
  h.workspace.mockResolvedValue({ id: "T1", kind: "MERCHANT", role: "OWNER" });
  h.role.mockReturnValue(true);
});
afterEach(() => {
  for (const [k, v] of [["TELEGRAM_ENABLED", saved.en], ["TELEGRAM_TENANTS", saved.list]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const send = (status = "CONFIRMED") => sendTelegramOrderNotice({ tenantId: "T1", orderId: ORDER.id, status });

describe("Telegram order notice", () => {
  it("sends once per status and records it", async () => {
    expect(await send()).toEqual({ ok: true });
    expect(h.sendTgOwnerText).toHaveBeenCalledTimes(1);
    const [token, chat, text] = h.sendTgOwnerText.mock.calls[0];
    expect(token).toBe("123:TEST");
    expect(chat).toBe("777");
    expect(text).toContain("#567XYZ");
    expect(text).toContain("confirmed");
    expect(h.orderNotice.create.mock.calls[0][0].data).toMatchObject({ status: "CONFIRMED", template: "telegram" });
    expect(h.orderNotice.update.mock.calls[0][0].data).toEqual({ result: "SENT", reason: null });
    expect(h.auditLog.create.mock.calls[0][0].data.action).toBe("app.order_notice_tg");
  });

  it("sends nothing the second time for the same status", async () => {
    h.orderNotice.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect(await send()).toEqual({ ok: false, reason: "already_sent" });
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
  });

  it("sends nothing when the switch is off or null", async () => {
    for (const v of [false, null]) {
      h.store.findFirst.mockResolvedValue({ ...STORE, tgOrderNotices: v });
      expect(await send()).toEqual({ ok: false, reason: "switched_off" });
    }
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
    expect(h.orderNotice.create).not.toHaveBeenCalled();
  });

  it("skips a buyer who blocked the bot, was blocked by the owner, or typed stop", async () => {
    h.telegramContact.findUnique.mockResolvedValue({ blockedBot: true, ownerBlocked: false });
    expect(await send()).toEqual({ ok: false, reason: "blocked" });
    h.telegramContact.findUnique.mockResolvedValue({ blockedBot: false, ownerBlocked: true });
    h.orderNotice.create.mockResolvedValue({ id: "N2" });
    expect(await send("SENT")).toEqual({ ok: false, reason: "blocked" });
    h.telegramContact.findUnique.mockResolvedValue({ blockedBot: false, ownerBlocked: false });
    for (const t of ["stop", "/stop", "/STOP"]) {
      h.conversationMessage.findFirst.mockResolvedValue({ content: t });
      expect(await send("DELIVERED")).toEqual({ ok: false, reason: "opted_out" });
    }
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
    expect(h.orderNotice.update.mock.calls[0][0].data).toEqual({ result: "SKIPPED", reason: "blocked" });
  });

  it("ignores orders of other platforms and orders without a source message", async () => {
    h.conversationMessage.findUnique.mockResolvedValue({ ...MSG, platform: "WHATSAPP" });
    expect(await send()).toEqual({ ok: false, reason: "not_telegram" });
    h.order.findFirst.mockResolvedValue({ ...ORDER, sourceMessageId: null });
    expect(await send()).toEqual({ ok: false, reason: "not_telegram" });
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
    expect(h.orderNotice.create).not.toHaveBeenCalled();
  });

  it("ignores statuses that have no notice", async () => {
    expect(await send("NEW")).toEqual({ ok: false, reason: "not_noticeable" });
    expect(h.order.findFirst).not.toHaveBeenCalled();
  });

  it("records a failed send without throwing and keeps the token out of the audit", async () => {
    h.sendTgOwnerText.mockResolvedValue({ ok: false, failure: "gone", error: "bot was blocked 123:TEST" });
    expect(await send()).toEqual({ ok: false, reason: "send_failed" });
    expect(h.orderNotice.update.mock.calls[0][0].data).toEqual({ result: "FAILED", reason: "send_failed" });
    expect(JSON.stringify(h.auditLog.create.mock.calls)).not.toContain("123:TEST");
  });

  it("carries the AI notice line outside Iraq and not inside it", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, tenant: { region: "outside" } });
    await send();
    expect(h.sendTgOwnerText.mock.calls[0][2]).toContain("automatic AI reply");
    h.sendTgOwnerText.mockClear();
    h.store.findFirst.mockResolvedValue(STORE);
    await send("SENT");
    expect(h.sendTgOwnerText.mock.calls[0][2]).not.toContain("AI reply");
  });

  it("writes in the buyer's language", async () => {
    h.conversationMessage.findUnique.mockResolvedValue({ ...MSG, language: "ar" });
    await send();
    expect(h.sendTgOwnerText.mock.calls[0][2]).toContain("تم تأكيد طلبك");
  });

  it("outside Iraq writes in Spanish or Portuguese, and in English when it has no words for the language", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, tenant: { region: "outside" } });
    const cases = [["es", "Tu pedido", "Producto: Shoes 42"], ["pt", "Seu pedido", "Produto: Shoes 42"], ["fr", "Your order", "Item: Shoes 42"], [null, "Your order", "Item: Shoes 42"]] as const;
    for (const [language, head, item] of cases) {
      h.sendTgOwnerText.mockClear();
      h.conversationMessage.findUnique.mockResolvedValue({ ...MSG, language });
      await send();
      const text = h.sendTgOwnerText.mock.calls[0][2] as string;
      expect(text, String(language)).toContain(head);
      expect(text).toContain(item);
      expect(text).not.toContain("undefined");
    }
  });

  it("in Iraq a message with no language is still told in Sorani", async () => {
    h.conversationMessage.findUnique.mockResolvedValue({ ...MSG, language: null });
    await send();
    expect(h.sendTgOwnerText.mock.calls[0][2]).toContain("داواکارییەکەت");
  });

  it("flag off or tenant outside the canary list: no database call", async () => {
    delete process.env.TELEGRAM_ENABLED;
    expect(await send()).toEqual({ ok: false, reason: "off" });
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_TENANTS = "OTHER";
    expect(await send()).toEqual({ ok: false, reason: "off" });
    for (const m of [h.order.findFirst, h.store.findFirst, h.orderNotice.create, h.conversationMessage.findUnique]) expect(m).not.toHaveBeenCalled();
  });
});

describe("status-change hook", () => {
  it("flag off: the WhatsApp hook runs as before and Telegram touches nothing", async () => {
    delete process.env.TELEGRAM_ENABLED;
    await noticeOrderStatusChange("T1", ORDER.id, "NEW", "CONFIRMED");
    expect(h.conversationMessage.findUnique).not.toHaveBeenCalled();
    expect(h.sendTgOwnerText).not.toHaveBeenCalled();
  });

  it("flag on: a Telegram order is told, a WhatsApp order is not, and a repeat of the same status does nothing", async () => {
    // The WhatsApp side finds no WhatsApp store and returns quietly.
    h.store.findFirst.mockImplementation(async (a: { where: { waPhoneNumberId?: unknown } }) => (a.where.waPhoneNumberId ? null : STORE));
    await noticeOrderStatusChange("T1", ORDER.id, "NEW", "CONFIRMED");
    expect(h.sendTgOwnerText).toHaveBeenCalledTimes(1);
    await noticeOrderStatusChange("T1", ORDER.id, "CONFIRMED", "CONFIRMED");
    expect(h.sendTgOwnerText).toHaveBeenCalledTimes(1);
    h.conversationMessage.findUnique.mockResolvedValue({ ...MSG, platform: "WHATSAPP" });
    await noticeOrderStatusChange("T1", ORDER.id, "CONFIRMED", "SENT");
    expect(h.sendTgOwnerText).toHaveBeenCalledTimes(1);
  });

  it("a failing Telegram side never breaks the status change", async () => {
    h.store.findFirst.mockResolvedValue(null);
    h.order.findFirst.mockRejectedValue(new Error("db down"));
    await expect(noticeOrderStatusChange("T1", ORDER.id, "NEW", "SENT")).resolves.toBeUndefined();
  });
});

describe("switch", () => {
  it("setTelegramOrderNotices writes the column and an audit line; flag off writes nothing", async () => {
    h.store.findFirst.mockResolvedValue({ id: "S1" });
    expect(await setTelegramOrderNotices("T1", true, { userId: "U1" })).toEqual({ ok: true, on: true });
    expect(h.store.update).toHaveBeenCalledWith({ where: { id: "S1" }, data: { tgOrderNotices: true } });
    expect(h.auditLog.create.mock.calls[0][0].data.action).toBe("app.order_notice_tg_switch");
    vi.clearAllMocks();
    delete process.env.TELEGRAM_ENABLED;
    expect(await setTelegramOrderNotices("T1", true)).toEqual({ ok: false, reason: "off" });
    expect(h.store.findFirst).not.toHaveBeenCalled();
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("the action needs the flag, a shop and the configure right", async () => {
    h.store.findFirst.mockResolvedValue({ id: "S1" });
    expect(await setTelegramOrderNoticesAction(true)).toEqual({ ok: true, on: true });
    expect(h.role).toHaveBeenCalledWith("OWNER", "configure");
    h.role.mockReturnValue(false);
    expect(await setTelegramOrderNoticesAction(true)).toMatchObject({ ok: false });
    h.role.mockReturnValue(true);
    h.workspace.mockResolvedValue({ id: "T1", kind: "OPERATOR", role: "OWNER" });
    expect(await setTelegramOrderNoticesAction(true)).toMatchObject({ ok: false });
    h.workspace.mockResolvedValue(null);
    expect(await setTelegramOrderNoticesAction(true)).toMatchObject({ ok: false });
    vi.clearAllMocks();
    h.workspace.mockResolvedValue({ id: "T1", kind: "MERCHANT", role: "OWNER" });
    delete process.env.TELEGRAM_ENABLED;
    expect(await setTelegramOrderNoticesAction(true)).toEqual({ ok: false, error: "off" });
    expect(h.store.update).not.toHaveBeenCalled();
  });
});

describe("words", () => {
  it("every language has all three statuses with the order reference", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = telegramNoticeWords(lang);
      for (const s of ["CONFIRMED", "SENT", "DELIVERED"] as const) expect(w.message(s, w.sample)).toContain("A1B2C3");
    }
  });
});
