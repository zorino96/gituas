import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Audit D3 and D5 on the Orders screen and the chat's order views: a buyer's local number is shown as written, and a new
// order of a shop outside Iraq starts on dollars.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/app/orders/actions", () => ({ saveOrderAction: vi.fn(), setCodOutcomeAction: vi.fn(), setOrderStatusAction: vi.fn() }));
vi.mock("@/app/app/orders/audience-action", () => ({ refreshAudienceAction: vi.fn() }));
vi.mock("@/app/app/automation/shared", () => ({ useSaver: () => ({ pending: false, message: null, setMessage: vi.fn(), run: vi.fn() }), SaveMessage: () => null }));
vi.mock("@/app/app/products/products-client", () => ({ priceText: (n: number) => String(n) }));

import { OrderEditor, OrdersClient, type OrderView } from "@/app/app/orders/orders-client";
import { conversationsView, ordersView, orderView, type OrderRow } from "@/lib/chat/tools/reads-shape";
import { dict } from "@/lib/i18n";

const view = (phone: string): OrderView => ({ id: "o1", customerName: "Jane", phone, city: null, address: null, productId: null, productName: "Mug", variantLabel: "", amountMinor: 1200, currency: "USD", deliveryFeeMinor: null, cod: true, status: "NEW", source: "DM", note: null, collect: null, codOutcome: null, priorBadCod: 0 });
const week = { orders: 0, prevOrders: 0, totals: {}, topProduct: null, cancelled: 0 };
const list = (phone: string) => renderToStaticMarkup(createElement(OrdersClient, { orders: [view(phone)], cityCards: [], products: [], week }));
const editor = (order: OrderView | null, outside?: boolean) => renderToStaticMarkup(createElement(OrderEditor, { order, products: [], outside, onDone: () => {} }));
const chosenCurrency = (html: string) => /<option value="(IQD|USD)" selected/.exec(html)?.[1];

describe("the order form's city list", () => {
  it("is Iraq's: left out outside Iraq, unless the order already has a city", () => {
    expect(editor(null)).toContain('value="erbil"');
    expect(editor(null, true)).not.toContain('value="erbil"');
    expect(editor({ ...view("9647501234567"), city: "erbil" }, true)).toContain('value="erbil"');
  });
});

describe("a buyer's local number outside Iraq", () => {
  it("is shown and edited as written; an international one keeps its +", () => {
    expect(list("07911 123456")).toContain(">07911 123456<");
    expect(list("9647501234567")).toContain("+9647501234567");
    expect(editor(view("07911 123456"))).toContain('value="07911 123456"');
    expect(editor(view("9647501234567"))).toContain('value="+9647501234567"');
  });

  it("is shown as written in the chat's order table, order card and conversation list", () => {
    const t = dict("en");
    const o: OrderRow = { ...view("07911 123456"), createdAt: new Date(), updatedAt: new Date() };
    const chats = conversationsView([{ id: "w", platform: "WA", name: "Jane", phone: "07911 123456", lastText: "hi", lastFromUs: false, at: "2026-12-01", canReply: true, orderOpen: false, unanswered: true }], 1, false, "en", t);
    for (const blocks of [ordersView([o], 1, "en", t), orderView(o, "en", t), chats]) {
      const text = JSON.stringify(blocks);
      expect(text).toContain("07911 123456");
      expect(text).not.toContain("+07911");
    }
  });
});

describe("a new order typed by hand", () => {
  it("starts on dollars outside Iraq and on dinar in Iraq; an existing order keeps its own", () => {
    expect(chosenCurrency(editor(null, true))).toBe("USD");
    expect(chosenCurrency(editor(null))).toBe("IQD");
    expect(chosenCurrency(editor({ ...view("9647501234567"), currency: "IQD" }, true))).toBe("IQD");
  });
});
