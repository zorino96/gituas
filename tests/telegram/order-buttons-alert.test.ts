import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  conversationMessage: { findUnique: vi.fn() },
  order: { findUnique: vi.fn() },
  product: { findFirst: vi.fn() },
  store: { findUnique: vi.fn(), updateMany: vi.fn() },
  usage: { create: vi.fn(), upsert: vi.fn() },
  tenantUiLang: { findUnique: vi.fn() },
  send: vi.fn(),
  keyboard: vi.fn(),
  token: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/send", () => ({ sendTgMessage: h.send, sendTgKeyboard: h.keyboard }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/billing/reminders-run", () => ({ renewalItemsOf: vi.fn() }));

import { DAILY_CAP } from "@/lib/telegram/owner-alerts";
import { onNewOrder, orderAlert } from "@/lib/telegram/owner-alerts-hooks";
import { labelHash, type KeyboardRows } from "@/lib/telegram/order-buttons-view";
import { reviewMark } from "@/lib/telegram/owner-alerts-text";

const ORDER = {
  id: "ord123456", storeId: "s1", productName: "Shoe", variantLabel: "M", amountMinor: 25000, deliveryFeeMinor: 5000, currency: "IQD",
  source: "DM", sourceMessageId: "m1", productId: "p1", status: "NEW", note: null as string | null,
};
const data = () => (h.keyboard.mock.calls[0][3] as KeyboardRows).flat().map((b) => b.callback_data);

let seen: Set<string>;
let count: number;
beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  process.env.TELEGRAM_ORDER_BUTTONS = "1";
  seen = new Set();
  count = 0;
  h.order.findUnique.mockResolvedValue(ORDER);
  h.product.findFirst.mockResolvedValue({ variants: [{ label: "M", inStock: true }, { label: "L", inStock: true }] });
  h.conversationMessage.findUnique.mockResolvedValue({ platform: "WHATSAPP" });
  h.store.findUnique.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "42", tgOwnerChatId: "555", tgOwnerAlerts: null });
  h.token.mockResolvedValue("tok");
  h.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  h.usage.create.mockImplementation(async (a: { data: { metric: string } }) => {
    if (seen.has(a.data.metric)) throw Object.assign(new Error("dup"), { code: "P2002" });
    seen.add(a.data.metric);
    return {};
  });
  h.usage.upsert.mockImplementation(async () => ({ count: ++count }));
  h.send.mockResolvedValue({ ok: true });
  h.keyboard.mockResolvedValue({ ok: true });
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_OWNER_ALERTS;
  delete process.env.TELEGRAM_ORDER_BUTTONS;
});

describe("buttons on the new-order alert", () => {
  it("sends the alert with the keyboard, the product read inside the shop", async () => {
    await onNewOrder(ORDER.id);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.keyboard.mock.calls[0][2]).toContain("#123456");
    expect(data()).toEqual([`oa:ac:${ORDER.id}`, `oa:dn:${ORDER.id}`, `oa:rv:${ORDER.id}`, `oa:so:${ORDER.id}:${labelHash("M")}`]);
    expect(h.product.findFirst.mock.calls[0][0].where).toEqual({ id: "p1", storeId: "s1" });
  });
  it("once per order even when the keyboard differs the second time", async () => {
    await onNewOrder(ORDER.id);
    h.order.findUnique.mockResolvedValue({ ...ORDER, status: "CONFIRMED" });
    await onNewOrder(ORDER.id);
    expect(h.keyboard).toHaveBeenCalledTimes(1);
  });
  it("a reviewed order with no product has no review and no stock button", async () => {
    h.order.findUnique.mockResolvedValue({ ...ORDER, productId: null, note: reviewMark("ar") });
    await onNewOrder(ORDER.id);
    expect(data()).toEqual([`oa:ac:${ORDER.id}`, `oa:dn:${ORDER.id}`]);
    expect(h.product.findFirst).not.toHaveBeenCalled();
  });
  it("a failed product read still sends the plain alert", async () => {
    h.product.findFirst.mockRejectedValue(new Error("down"));
    await onNewOrder(ORDER.id);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.keyboard).not.toHaveBeenCalled();
  });
  it("the 'more waiting' line never has buttons", async () => {
    count = DAILY_CAP;
    await onNewOrder(ORDER.id);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.keyboard).not.toHaveBeenCalled();
  });
  it("flag off: today's send, no extra column and no extra query", async () => {
    delete process.env.TELEGRAM_ORDER_BUTTONS;
    await onNewOrder(ORDER.id);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.keyboard).not.toHaveBeenCalled();
    expect(h.product.findFirst).not.toHaveBeenCalled();
    expect(h.order.findUnique.mock.calls[0][0].select).not.toHaveProperty("note");
    expect(h.store.findUnique.mock.calls[0][0].select).toEqual({ tgOwnerChatId: true, tgOwnerAlerts: true });
    expect(h.tenantUiLang.findUnique).toHaveBeenCalledTimes(1);
  });
  it("orderAlert rebuilds the same data and returns the order", async () => {
    const a = await orderAlert(ORDER.id);
    expect(a).toMatchObject({ storeId: "s1", data: { platform: "WHATSAPP", ref: "#123456", product: "Shoe M", amountMinor: 30000 }, order: { status: "NEW" } });
    h.order.findUnique.mockResolvedValue(null);
    await expect(orderAlert("none")).resolves.toBeNull();
  });
});
