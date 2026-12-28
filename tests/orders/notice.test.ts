import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), update: vi.fn() },
  order: { findFirst: vi.fn() },
  orderNotice: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findMany: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
  pauseThread: vi.fn(),
  accountFor: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store, order: h.order, orderNotice: h.orderNotice, conversationMessage: h.conversationMessage, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pauseThread }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));

import { waOrderNoticeAr, waOrderNoticeCkb, waOrderNoticeEn, waOrderNoticeError } from "@/lib/i18n/wa-order-notice";
import { noticeOrderStatusChange, saveNoticeSettings, sendOrderNotice } from "@/lib/orders/notice";
import { buyerCandidates, cleanSettings, fieldValue, noticeValues, orderRef, valueLang } from "@/lib/orders/notice-rules";

const SETTINGS = {
  enabled: true,
  events: {
    CONFIRMED: { name: "order_confirmed", language: "ar", fields: ["customer", "order"] },
    SENT: { name: "order_shipped", language: "ar", fields: ["customer"] },
  },
};
const STORE = { id: "S1", tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1", orderNotices: SETTINGS };
const ORDER = {
  id: "cmabc1234567xyz",
  status: "CONFIRMED",
  phone: "9647701112222",
  buyerKey: "9647701112222",
  customerName: "Ava",
  productName: "Shoes",
  variantLabel: "42",
  amountMinor: 25000,
  deliveryFeeMinor: 5000,
  currency: "IQD",
  address: "Street 1",
  city: "erbil",
};
const CONFIRMED_TPL = { id: "1", name: "order_confirmed", language: "ar", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Hi {{1}}, order {{2}} is confirmed." }] };
const SHIPPED_TPL = { id: "2", name: "order_shipped", language: "ar", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Hi {{1}}, it is on its way." }] };
const MARKETING_TPL = { ...CONFIRMED_TPL, id: "3", category: "MARKETING" };

let sent: { body: any }[];
function stubGraph(templates: unknown[] = [CONFIRMED_TPL, SHIPPED_TPL], sendOk = true) {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("message_templates")) return new Response(JSON.stringify({ data: templates }), { status: 200 });
      sent.push({ body: JSON.parse(String(init?.body ?? "{}")) });
      return sendOk
        ? new Response(JSON.stringify({ messages: [{ id: "wamid.N1" }] }), { status: 200 })
        : new Response(JSON.stringify({ error: { code: 131000, message: "boom" } }), { status: 500 });
    }),
  );
}

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.store.update.mockResolvedValue({});
  h.order.findFirst.mockResolvedValue(ORDER);
  h.orderNotice.create.mockResolvedValue({ id: "N1" });
  h.orderNotice.update.mockResolvedValue({});
  h.conversationMessage.findFirst.mockResolvedValue({ content: "salaw, do you have shoes" });
  h.conversationMessage.create.mockResolvedValue({});
  h.auditLog.create.mockResolvedValue({});
  h.accountFor.mockResolvedValue({ accountId: "PN1", token: "TOK", platform: "WHATSAPP", tenantId: "T1" });
  stubGraph();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("notice rules", () => {
  it("cleans settings and drops what it does not understand", () => {
    expect(cleanSettings(null)).toEqual({ enabled: false, events: {} });
    expect(cleanSettings({ enabled: "yes" }).enabled).toBe(false);
    const c = cleanSettings({
      enabled: true,
      events: {
        CONFIRMED: { name: "ok_name", language: "ar", fields: ["customer", "order"] },
        SENT: { name: "Bad Name!", language: "ar", fields: [] },
        DELIVERED: { name: "d", language: "ar", fields: ["customer", "password"] },
        RETURNED: { name: "r", language: "ar", fields: [] },
      },
    });
    expect(c.enabled).toBe(true);
    expect(Object.keys(c.events)).toEqual(["CONFIRMED"]);
  });

  it("fills values from the order, with a dash for what is missing", () => {
    const o = { ...ORDER, address: null, city: null, amountMinor: 0, deliveryFeeMinor: null };
    expect(orderRef(ORDER.id)).toBe("#567XYZ");
    expect(fieldValue("customer", ORDER, "en")).toBe("Ava");
    expect(fieldValue("product", ORDER, "en")).toBe("Shoes 42");
    expect(fieldValue("total", ORDER, "en")).toBe("30,000 IQD");
    expect(fieldValue("address", o, "en")).toBe("-");
    expect(fieldValue("price", o, "en")).toBe("-");
    expect(noticeValues(["customer", "order"], ORDER, "ar")).toEqual(["Ava", "#567XYZ"]);
    expect(valueLang("en_US")).toBe("en");
    expect(valueLang("ar")).toBe("ar");
  });

  it("outside Iraq fills a Spanish or Portuguese template in its own language, with Western digits", () => {
    for (const language of ["es", "es_MX", "pt_BR"]) {
      // In Iraq such a template was read in Sorani, and still is.
      expect(valueLang(language)).toBe("ckb");
      expect(noticeValues(["total"], { ...ORDER, currency: "USD", amountMinor: 1250, deliveryFeeMinor: null }, language, true)[0]).toMatch(/^US\$ ?12[.,]50$/);
    }
    expect(valueLang("es_MX", true)).toBe("es");
    expect(valueLang("pt_BR", true)).toBe("pt");
    expect(valueLang("fr", true)).toBe("en");
    expect(valueLang("ku", true)).toBe("ckb");
    expect(valueLang("ar", true)).toBe("ar");
  });

  it("tries the order phone, then the chat id, once each", () => {
    expect(buyerCandidates({ phone: "1", buyerKey: "1" })).toEqual(["1"]);
    expect(buyerCandidates({ phone: "1", buyerKey: "2" })).toEqual(["1", "2"]);
    expect(buyerCandidates({ phone: null, buyerKey: null })).toEqual([]);
  });

  it("has the same words in the three languages", () => {
    const keys = (x: object): string[] => Object.keys(x).sort();
    expect(keys(waOrderNoticeAr)).toEqual(keys(waOrderNoticeCkb));
    expect(keys(waOrderNoticeEn)).toEqual(keys(waOrderNoticeCkb));
    expect(keys(waOrderNoticeAr.errors)).toEqual(keys(waOrderNoticeCkb.errors));
    expect(keys(waOrderNoticeEn.reasons)).toEqual(keys(waOrderNoticeCkb.reasons));
    expect(keys(waOrderNoticeEn.field)).toEqual(keys(waOrderNoticeCkb.field));
    const shared = { notConnected: "nc", notOptedIn: "no", optedOut: "oo", failed: (w: string) => `f:${w}` };
    const t = () => "tpl";
    expect(waOrderNoticeError({ reason: "not_utility" }, waOrderNoticeEn, shared, t)).toBe(waOrderNoticeEn.errors.notUtility);
    expect(waOrderNoticeError({ reason: "count", expected: 2 }, waOrderNoticeEn, shared, t)).toContain("2");
    expect(waOrderNoticeError({ reason: "failed", error: "x" }, waOrderNoticeEn, shared, t)).toBe("f:x");
  });
});

describe("automatic notice", () => {
  it("sends the template for the new status once, without pausing the bot", async () => {
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: true, status: "CONFIRMED" });
    expect(sent).toHaveLength(1);
    expect(sent[0].body.template.name).toBe("order_confirmed");
    expect(sent[0].body.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Ava", "#567XYZ"]);
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N1" }, data: { result: "SENT", reason: null } });
    expect(h.pauseThread).not.toHaveBeenCalled();
    expect(h.auditLog.create.mock.calls[0][0].data).toMatchObject({ actor: "SYSTEM", action: "app.order_notice" });
  });

  it("does nothing a second time for the same status", async () => {
    h.orderNotice.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: false, reason: "already_sent" });
    expect(sent).toHaveLength(0);
  });

  it("sends nothing when the shop never switched it on", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, orderNotices: null });
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" })).toMatchObject({ ok: false, reason: "switched_off" });
    h.store.findFirst.mockResolvedValue({ ...STORE, orderNotices: { ...SETTINGS, enabled: false } });
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" })).toMatchObject({ ok: false, reason: "switched_off" });
    expect(sent).toHaveLength(0);
    expect(h.orderNotice.create).not.toHaveBeenCalled();
  });

  it("sends nothing for a status without a template, or a status with no notice", async () => {
    h.order.findFirst.mockResolvedValue({ ...ORDER, status: "DELIVERED" });
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" })).toMatchObject({ ok: false, reason: "no_template" });
    h.order.findFirst.mockResolvedValue({ ...ORDER, status: "NEW" });
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" })).toMatchObject({ ok: false, reason: "no_event" });
    expect(sent).toHaveLength(0);
  });

  it("respects the opt-in: a buyer who never wrote is skipped and recorded", async () => {
    h.conversationMessage.findFirst.mockResolvedValue(null);
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: false, reason: "not_opted_in" });
    expect(sent).toHaveLength(0);
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N1" }, data: { result: "SKIPPED", reason: "not_opted_in" } });
  });

  it("never writes to a buyer whose newest message is STOP", async () => {
    h.conversationMessage.findFirst.mockResolvedValue({ content: "STOP" });
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: false, reason: "opted_out" });
    expect(sent).toHaveLength(0);
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N1" }, data: { result: "SKIPPED", reason: "opted_out" } });
  });

  it("tries the chat id when the order's phone never wrote, and only that", async () => {
    h.order.findFirst.mockResolvedValue({ ...ORDER, phone: "9647709999999", buyerKey: "9647701112222" });
    h.conversationMessage.findFirst.mockImplementation(async ({ where }: any) => (where.authorId === "9647701112222" ? { content: "hi" } : null));
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.to).toBe("9647701112222");
  });

  it("never sends a marketing template automatically", async () => {
    stubGraph([MARKETING_TPL, SHIPPED_TPL]);
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: false, reason: "not_utility" });
    expect(sent).toHaveLength(0);
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N1" }, data: { result: "SKIPPED", reason: "not_utility" } });
  });

  it("records a failure and does not throw", async () => {
    stubGraph([CONFIRMED_TPL, SHIPPED_TPL], false);
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: false, reason: "failed" });
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N1" }, data: { result: "FAILED", reason: "failed" } });
    expect(h.auditLog.create.mock.calls[0][0].data.metadata).toMatchObject({ result: "FAILED", reason: "failed" });
  });

  it("records a values mismatch as a failure (the template changed after the settings were saved)", async () => {
    stubGraph([{ ...CONFIRMED_TPL, components: [{ type: "BODY", text: "Hi {{1}}" }] }, SHIPPED_TPL]);
    const r = await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "auto" });
    expect(r).toMatchObject({ ok: false, reason: "count", expected: 1 });
    expect(sent).toHaveLength(0);
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N1" }, data: { result: "FAILED", reason: "count" } });
  });
});

describe("the status-change hook", () => {
  it("ignores statuses without a notice and unchanged statuses, and never throws", async () => {
    await noticeOrderStatusChange("T1", ORDER.id, "CONFIRMED", "CANCELLED");
    await noticeOrderStatusChange("T1", ORDER.id, "NEW", "NEW");
    expect(h.order.findFirst).not.toHaveBeenCalled();
    h.order.findFirst.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(noticeOrderStatusChange("T1", ORDER.id, "NEW", "CONFIRMED")).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it("sends for a real change into a notice status", async () => {
    await noticeOrderStatusChange("T1", ORDER.id, "NEW", "CONFIRMED");
    expect(sent).toHaveLength(1);
  });
});

describe("manual notice (the AI apps and the screen)", () => {
  const dup = () => h.orderNotice.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));

  it("works with the switch off, because a person asked", async () => {
    h.store.findFirst.mockResolvedValue({ ...STORE, orderNotices: { ...SETTINGS, enabled: false } });
    expect((await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "manual" })).ok).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("does not send again one that went out, unless forced", async () => {
    dup();
    h.orderNotice.findUnique.mockResolvedValue({ id: "N0", result: "SENT", updatedAt: new Date() });
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "manual" })).toMatchObject({ ok: false, reason: "already_sent" });
    expect(sent).toHaveLength(0);
  });

  it("retries a failed one", async () => {
    dup();
    h.orderNotice.findUnique.mockResolvedValue({ id: "N0", result: "FAILED", updatedAt: new Date() });
    h.orderNotice.updateMany.mockResolvedValue({ count: 1 });
    expect((await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "manual" })).ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(h.orderNotice.update).toHaveBeenCalledWith({ where: { id: "N0" }, data: { result: "SENT", reason: null } });
  });

  it("will not start one that is being sent right now", async () => {
    dup();
    h.orderNotice.findUnique.mockResolvedValue({ id: "N0", result: "SENDING", updatedAt: new Date() });
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, mode: "manual" })).toMatchObject({ ok: false, reason: "in_progress" });
    expect(sent).toHaveLength(0);
  });

  it("refuses another status than the order's, and another workspace's order", async () => {
    expect(await sendOrderNotice({ tenantId: "T1", orderId: ORDER.id, status: "SENT", mode: "manual" })).toMatchObject({ ok: false, reason: "status_mismatch" });
    h.order.findFirst.mockResolvedValue(null);
    expect(await sendOrderNotice({ tenantId: "T2", orderId: ORDER.id, mode: "manual" })).toMatchObject({ ok: false, reason: "order_not_found" });
  });
});

describe("saving the settings", () => {
  it("saves a valid UTILITY setup", async () => {
    const r = await saveNoticeSettings("T1", SETTINGS);
    expect(r.ok).toBe(true);
    expect(h.store.update).toHaveBeenCalled();
  });

  it("refuses a marketing template, an unknown one and a wrong number of details", async () => {
    stubGraph([MARKETING_TPL, SHIPPED_TPL]);
    expect(await saveNoticeSettings("T1", SETTINGS)).toMatchObject({ ok: false, reason: "not_utility", status: "CONFIRMED" });
    stubGraph([SHIPPED_TPL]);
    expect(await saveNoticeSettings("T1", SETTINGS)).toMatchObject({ ok: false, reason: "not_found" });
    stubGraph();
    const bad = { enabled: true, events: { CONFIRMED: { name: "order_confirmed", language: "ar", fields: ["customer"] } } };
    expect(await saveNoticeSettings("T1", bad)).toMatchObject({ ok: false, reason: "count", expected: 2 });
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("refuses to save when WhatsApp is not connected", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await saveNoticeSettings("T1", SETTINGS)).toMatchObject({ ok: false, reason: "not_connected" });
  });
});
