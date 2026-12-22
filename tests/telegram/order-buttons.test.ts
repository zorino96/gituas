import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findUnique: vi.fn() },
  order: { findFirst: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  product: { findFirst: vi.fn() },
  productVariant: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  tenantUiLang: { findUnique: vi.fn() },
  conversationMessage: { create: vi.fn(), findUnique: vi.fn() },
  telegramContact: { upsert: vi.fn() },
  notice: vi.fn(),
  answer: vi.fn(),
  edit: vi.fn(),
  tokenFor: vi.fn(),
  processMessage: vi.fn(),
  after: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("next/server", () => ({ after: h.after }));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: h.processMessage }));
vi.mock("@/lib/shop/voice-note", () => ({ transcribeVoiceNote: vi.fn() }));
vi.mock("@/lib/ops-log", () => ({ opsLog: vi.fn() }));
vi.mock("@/lib/orders/notice", () => ({ noticeOrderStatusChange: h.notice }));
vi.mock("@/lib/telegram/api", () => ({ answerCallbackQuery: h.answer }));
vi.mock("@/lib/telegram/api-more", () => ({ editText: h.edit }));
vi.mock("@/lib/telegram/media", () => ({ storeTgMedia: vi.fn() }));
vi.mock("@/lib/telegram/channels", () => ({ recordMyChatMember: vi.fn() }));
vi.mock("@/lib/telegram/send", () => ({ sendTgMessage: vi.fn(), sendTgKeyboard: vi.fn() }));
vi.mock("@/lib/telegram/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/telegram/account")>("@/lib/telegram/account");
  return { ...actual, tgTokenFor: h.tokenFor };
});

const { POST } = await import("@/app/api/webhooks/telegram/[botId]/route");
const { handleOrderTap } = await import("@/lib/telegram/order-buttons");
const { encodeTap, labelHash } = await import("@/lib/telegram/order-buttons-view");

const SECRET = "s3cret_value";
const STORE = {
  id: "s1", tenantId: "t1", tgBotId: "123456", tgWebhookSecretHash: createHash("sha256").update(SECRET).digest("hex"), automationEnabled: true,
  name: "Nawa", videoLang: null, tgWelcome: null, aiNotice: false, tenant: { region: "iraq" }, tgOwnerChatId: "555",
};

type Row = { id: string; tenantId: string; storeId: string; status: string; note: string | null; productId: string | null };
type Where = { id?: string; tenantId?: string; storeId?: string; status?: { in: string[] }; note?: string | null };
let row: Row;
let variants: { label: string; inStock: boolean }[];

const matches = (w: Where) =>
  w.id === row.id &&
  (w.tenantId === undefined || w.tenantId === row.tenantId) &&
  (w.storeId === undefined || w.storeId === row.storeId) &&
  (w.status === undefined || w.status.in.includes(row.status)) &&
  (w.note === undefined || w.note === row.note);
const view = () => ({ ...row, productName: "Shirt", variantLabel: "M", amountMinor: 25000, deliveryFeeMinor: null, currency: "IQD", source: "DM", sourceMessageId: null });

const event = (payload: string, chatId = "555") => ({
  kind: "dm" as const, updateId: 1, chatId, messageId: `${chatId}:cb:9`, senderName: "Ava", handle: null, lang: "en", text: "x",
  payload, audioRef: null, media: null, callbackQueryId: "cb9", startParam: null, tapMessageId: "42",
});
const tap = (payload: string, chatId?: string, store = STORE) => handleOrderTap(store, event(payload, chatId));
const toasts = () => h.answer.mock.calls.map((c) => (c[2] as { text?: string } | undefined)?.text);
const edited = () => h.edit.mock.calls.at(-1) as [string, string, string, string, { replyMarkup: { inline_keyboard: { text: string; callback_data: string }[][] } }];
const buttons = () => edited()[4].replyMarkup.inline_keyboard.flat().map((b) => b.callback_data);
const writes = () => h.order.updateMany.mock.calls.length + h.productVariant.updateMany.mock.calls.length + h.auditLog.create.mock.calls.length;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
  vi.stubEnv("TELEGRAM_ORDER_BUTTONS", "1");
  vi.spyOn(console, "error").mockImplementation(() => {});
  row = { id: "order1", tenantId: "t1", storeId: "s1", status: "NEW", note: null, productId: "p1" };
  variants = [{ label: "M", inStock: true }, { label: "L", inStock: true }];
  h.store.findUnique.mockResolvedValue(STORE);
  h.order.findFirst.mockImplementation(async ({ where }: { where: Where }) => (matches(where) ? view() : null));
  h.order.findUnique.mockImplementation(async () => view());
  h.order.updateMany.mockImplementation(async ({ where, data }: { where: Where; data: Partial<Row> }) => {
    if (!matches(where)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  h.product.findFirst.mockImplementation(async () => ({ id: "p1", variants: variants.map((v) => ({ ...v })) }));
  h.productVariant.updateMany.mockImplementation(async ({ where, data }: { where: { label?: string; inStock: boolean }; data: { inStock: boolean } }) => {
    const hit = variants.filter((v) => (where.label === undefined || v.label === where.label) && v.inStock === where.inStock);
    hit.forEach((v) => (v.inStock = data.inStock));
    return { count: hit.length };
  });
  h.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  h.auditLog.create.mockResolvedValue({});
  h.tokenFor.mockResolvedValue("123456:TEST");
  h.answer.mockResolvedValue({ ok: true });
  h.edit.mockResolvedValue({ ok: true, result: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("order button taps", () => {
  it("Accept confirms once: a double tap sends one notice and both refresh the message", async () => {
    await tap(encodeTap("ac", "order1"));
    await tap(encodeTap("ac", "order1"));
    expect(row.status).toBe("CONFIRMED");
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.notice).toHaveBeenCalledWith("t1", "order1", "NEW", "CONFIRMED");
    expect(toasts()).toEqual(["Saved.", "Already done."]);
    expect(h.auditLog.create).toHaveBeenCalledTimes(1);
    expect(h.auditLog.create).toHaveBeenCalledWith({
      data: { tenantId: "t1", actor: "USER", action: "app.order_button_tg", metadata: { storeId: "s1", orderId: "order1", action: "ac" } },
    });
    expect(h.edit).toHaveBeenCalledTimes(2);
    expect(edited()[2]).toBe("42");
    expect(edited()[3]).toContain("Status: Confirmed");
    expect(buttons()).not.toContain("oa:ac:order1");
    expect(buttons()).toContain("oa:dn:order1");
  });

  it("Mark completed goes to DELIVERED", async () => {
    row.status = "SENT";
    await tap(encodeTap("dn", "order1"));
    expect(row.status).toBe("DELIVERED");
    expect(h.notice).toHaveBeenCalledWith("t1", "order1", "SENT", "DELIVERED");
  });

  it("a stale Accept on a cancelled order changes nothing and drops the button", async () => {
    row.status = "CANCELLED";
    await tap(encodeTap("ac", "order1"));
    expect(row.status).toBe("CANCELLED");
    expect(h.notice).not.toHaveBeenCalled();
    expect(h.auditLog.create).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["That is not possible now."]);
    expect(buttons()).not.toContain("oa:ac:order1");
  });

  it("Needs review marks the note once, keeps the status and messages nobody", async () => {
    await tap(encodeTap("rv", "order1"));
    await tap(encodeTap("rv", "order1"));
    expect(row).toMatchObject({ status: "NEW", note: "[Needs review]" });
    expect(h.notice).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["Saved.", "Already done."]);
    expect(edited()[3]).toContain("[Needs review]");
    expect(buttons()).not.toContain("oa:rv:order1");
  });

  it("Out of stock and Back in stock set the size on the button, never toggle", async () => {
    const out = encodeTap("so", "order1", labelHash("M"));
    await tap(out);
    await tap(out);
    expect(variants).toEqual([{ label: "M", inStock: false }, { label: "L", inStock: true }]);
    expect(toasts()).toEqual(["Saved.", "Already done."]);
    expect(edited()[3]).toContain("Out of stock: ");
    expect(buttons()).toContain(encodeTap("bk", "order1", labelHash("M")));
    await tap(encodeTap("bk", "order1", labelHash("M")));
    expect(variants[0].inStock).toBe(true);
  });

  it("the whole product when the button says all", async () => {
    await tap(encodeTap("so", "order1", "all"));
    expect(variants.every((v) => !v.inStock)).toBe(true);
  });

  it("a size that is gone is said so and nothing is written", async () => {
    await tap(encodeTap("so", "order1", labelHash("XXL")));
    expect(toasts()).toEqual(["Size not found."]);
    expect(writes()).toBe(0);
  });

  it("a stranger chat is refused and nothing is read or written", async () => {
    await tap(encodeTap("ac", "order1"), "999");
    expect(h.answer).toHaveBeenCalledTimes(1);
    expect(h.answer).toHaveBeenCalledWith("123456:TEST", "cb9", { text: "These buttons are for the shop owner only.", showAlert: true });
    expect(h.order.findFirst).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  it("a shop with no linked owner chat refuses", async () => {
    await tap(encodeTap("ac", "order1"), "555", { ...STORE, tgOwnerChatId: null as unknown as string });
    expect(toasts()).toEqual(["These buttons are for the shop owner only."]);
    expect(writes()).toBe(0);
  });

  it("another store's order is not found", async () => {
    row.storeId = "s2";
    await tap(encodeTap("ac", "order1"));
    expect(toasts()).toEqual(["Order not found."]);
    expect(writes()).toBe(0);
    expect(h.edit).not.toHaveBeenCalled();
  });

  it("bad data gets one plain answer", async () => {
    await tap("oa:zz:order1");
    expect(h.answer).toHaveBeenCalledTimes(1);
    expect(h.answer).toHaveBeenCalledWith("123456:TEST", "cb9", undefined);
    expect(writes()).toBe(0);
  });

  it("flag off: answered as off, nothing read or written", async () => {
    vi.stubEnv("TELEGRAM_ORDER_BUTTONS", "");
    await tap(encodeTap("ac", "order1"));
    expect(toasts()).toEqual(["The buttons are off."]);
    expect(h.order.findFirst).not.toHaveBeenCalled();
    expect(h.tenantUiLang.findUnique).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  it("never throws: a database failure is answered once, a failed edit is ignored", async () => {
    h.order.findFirst.mockRejectedValueOnce(new Error("db down"));
    await expect(tap(encodeTap("ac", "order1"))).resolves.toBeUndefined();
    expect(toasts()).toEqual(["That is not possible now."]);
    h.edit.mockRejectedValue(new Error("not modified"));
    await expect(tap(encodeTap("ac", "order1"))).resolves.toBeUndefined();
    expect(h.answer).toHaveBeenCalledTimes(2);
    expect(toasts()[1]).toBe("Saved.");
  });
});

describe("webhook route with an order button tap", () => {
  async function call(data: string) {
    const req = new Request("https://gituas.com/api/webhooks/telegram/123456", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
      body: JSON.stringify({
        update_id: 1,
        callback_query: { id: "cb9", data, from: { id: 555, first_name: "Ava" }, message: { message_id: 42, chat: { id: 555, type: "private" } } },
      }),
    });
    const res = await POST(req, { params: Promise.resolve({ botId: "123456" }) });
    expect(await res.json()).toEqual({ received: true });
  }
  const untouched = () => {
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.telegramContact.upsert).not.toHaveBeenCalled();
    expect(h.after).not.toHaveBeenCalled();
    expect(h.processMessage).not.toHaveBeenCalled();
  };

  it("acts on the order and is not stored as a buyer message", async () => {
    await call(encodeTap("ac", "order1"));
    expect(row.status).toBe("CONFIRMED");
    untouched();
  });

  it("flags off: still swallowed", async () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "");
    vi.stubEnv("TELEGRAM_ORDER_BUTTONS", "");
    await call(encodeTap("ac", "order1"));
    expect(row.status).toBe("NEW");
    untouched();
  });

  it("a handler that fails inside still swallows the update", async () => {
    h.tokenFor.mockRejectedValue(new Error("boom"));
    await call(encodeTap("ac", "order1"));
    untouched();
  });
});
