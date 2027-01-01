import { beforeEach, describe, expect, it, vi } from "vitest";

// What a buyer writes after an order with no product is put on that order's empty fields. No model is called.

const db = vi.hoisted(() => ({ order: { findFirst: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() } }));
const completeJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/provider", () => ({ completeJson }));

import { fillBareOrder } from "@/lib/orders/fill";

const empty = { id: "o1", phone: null, city: null, address: null };
const base = { storeId: "s1", buyerKey: "u1", type: "OTHER" as const, intent: "none" as const, outside: false, whatsapp: false, ai: null };
const saved = () => Object.assign({}, ...db.order.updateMany.mock.calls.map(([a]) => a.data));
const ai = { meter: { scope: "t1" } } as never;

beforeEach(() => {
  vi.resetAllMocks();
  db.order.findFirst.mockResolvedValue({ ...empty });
});

describe("fillBareOrder", () => {
  it("looks only at this buyer's new order with no product that is not being collected", async () => {
    await fillBareOrder({ ...base, text: "0750 123 4567" });
    const { where } = db.order.findFirst.mock.calls[0][0];
    expect(where).toMatchObject({ storeId: "s1", buyerKey: "u1", status: "NEW", productId: null, collect: null });
    expect(saved()).toEqual({ phone: "9647501234567" });
  });

  it("reads nothing from a message with no details, or a question about the shop's own address", async () => {
    await fillBareOrder({ ...base, text: "سڵاو" });
    await fillBareOrder({ ...base, type: "QUESTION", intent: "address", text: "ئێوە لە هەولێرن لە کوێ؟", ai });
    expect(db.order.findFirst).not.toHaveBeenCalled();
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("never changes a field that has a value", async () => {
    db.order.findFirst.mockResolvedValue({ id: "o1", phone: "9647700000000", city: "duhok", address: "کۆن" });
    await fillBareOrder({ ...base, whatsapp: true, text: "هەولێر گەڕەکی ئازادی 0750 123 4567", ai });
    expect(db.order.updateMany).not.toHaveBeenCalled();
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("a price, a list of sizes or a broken number is no phone, and never takes the place of the real one", async () => {
    for (const whatsapp of [true, false]) for (const text of ["نرخ لە نێوان 75000 - 70000 دەبێت", "سایز 70 75 80 85 90", "٧٠ ٧٥ ٨٠ ٨٥ ٩٠ ٩٥", "0750 123", "ژمارەی ئۆردەر 7501234567890"]) {
      db.order.findFirst.mockResolvedValue({ ...empty, phone: whatsapp ? "9647501112222" : null });
      await fillBareOrder({ ...base, whatsapp, buyerKey: whatsapp ? "9647501112222" : "u1", text });
    }
    expect(saved()).toEqual({});
  });

  it("reads a mobile however it is written", async () => {
    for (const text of ["07501234567", "0750 123 4567", "٠٧٥٠١٢٣٤٥٦٧", "+964 750 123 4567", "009647501234567", "750-123-45-67"]) {
      db.order.updateMany.mockClear();
      await fillBareOrder({ ...base, text });
      expect(saved(), text).toEqual({ phone: "9647501234567" });
    }
  });

  it("the shop's own number in a complaint or a question does not replace the buyer's", async () => {
    db.order.findFirst.mockResolvedValue({ ...empty, phone: "9647501112222" });
    const chat = { ...base, whatsapp: true, buyerKey: "9647501112222" };
    await fillBareOrder({ ...chat, type: "COMPLAINT", text: "ژمارەکەتان 0770 111 2222 وەڵام ناداتەوە" });
    await fillBareOrder({ ...chat, type: "QUESTION", text: "0770 111 2222 ژمارەی ئێوەیە؟" });
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it("an address sent alone is read by the model, a city alone costs nothing", async () => {
    completeJson.mockResolvedValueOnce({ data: { phone: null, city: null, address: "گەڕەکی ئازادی نزیک مزگەوتی گەورە" } });
    await fillBareOrder({ ...base, text: "گەڕەکی ئازادی نزیک مزگەوتی گەورە", ai });
    expect(saved()).toEqual({ address: "گەڕەکی ئازادی نزیک مزگەوتی گەورە" });
    db.order.updateMany.mockClear();
    completeJson.mockClear();
    await fillBareOrder({ ...base, text: "هەولێر", ai });
    expect(saved()).toEqual({ city: "erbil" });
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("keeps what the buyer asked for in their own words, because the order names no product", async () => {
    db.order.findUnique.mockResolvedValue({ note: null });
    db.order.updateMany.mockResolvedValue({ count: 1 });
    await fillBareOrder({ ...base, type: "ORDER", picture: true, text: "ئەم رەسمە دانێ سەر کوپەکە، لە لایەکیش بنوسە روهێد" });
    expect(saved()).toEqual({ note: "💬 🖼 ئەم رەسمە دانێ سەر کوپەکە، لە لایەکیش بنوسە روهێد" });
    db.order.updateMany.mockClear();
    // a question, a greeting or an address is no wish
    await fillBareOrder({ ...base, type: "QUESTION", text: "کوپی سپیتان هەیە؟" });
    await fillBareOrder({ ...base, type: "OTHER", text: "سڵاو چۆنن باشن" });
    await fillBareOrder({ ...base, type: "ORDER", text: "ناوم ئازادە ژمارەم 07501234567" });
    expect(saved()).toEqual({ phone: "9647501234567" });
    db.order.updateMany.mockClear();
    completeJson.mockResolvedValueOnce({ data: { phone: null, city: null, address: "گەڕەکی ئازادی" } });
    await fillBareOrder({ ...base, type: "ORDER", ai, text: "بینێرن بۆ گەڕەکی ئازادی" });
    expect(saved()).toEqual({ address: "گەڕەکی ئازادی" });
  });

  it("with no model, words that are no place are no address", async () => {
    await fillBareOrder({ ...base, text: "ژمارەکەم ئەوەیە 0750 123 4567" });
    expect(saved()).toEqual({ phone: "9647501234567" });
  });

  it("a number written for the courier takes the place of the WhatsApp number that stood in for it", async () => {
    const chat = { ...base, whatsapp: true, buyerKey: "9647501112222" };
    db.order.findFirst.mockResolvedValue({ ...empty, phone: "9647501112222" });
    await fillBareOrder({ ...chat, text: "0770 999 8888" });
    expect(saved()).toEqual({ phone: "9647709998888" });
    expect(db.order.updateMany.mock.calls[0][0].where.OR).toContainEqual({ phone: "9647501112222" });
    db.order.updateMany.mockClear();
    await fillBareOrder({ ...chat, type: "ORDER", text: "دەوێت" });
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it("asks the model for the address, and a dead model still leaves phone and city", async () => {
    completeJson.mockResolvedValueOnce({ data: { phone: "0750 123 4567", city: "erbil", address: "گەڕەکی ئازادی" } });
    await fillBareOrder({ ...base, text: "هەولێر گەڕەکی ئازادی 0750 123 4567", ai });
    expect(saved()).toEqual({ phone: "9647501234567", city: "erbil", address: "گەڕەکی ئازادی" });
    db.order.updateMany.mockClear();
    completeJson.mockRejectedValueOnce(new Error("down"));
    await fillBareOrder({ ...base, text: "هەولێر گەڕەکی ئازادی 0750 123 4567", ai });
    expect(saved()).toEqual({ phone: "9647501234567", city: "erbil" });
  });

  it("costs no model call for a bare number or one word", async () => {
    await fillBareOrder({ ...base, type: "ORDER", text: "دەوێت", whatsapp: true, buyerKey: "9647501112222", ai });
    await fillBareOrder({ ...base, text: "0750 123 4567", ai });
    expect(completeJson).not.toHaveBeenCalled();
    expect(db.order.updateMany.mock.calls.map(([a]) => a.data)).toEqual([{ phone: "9647501112222" }, { phone: "9647501234567" }]);
  });

  it("outside Iraq takes no city", async () => {
    await fillBareOrder({ ...base, outside: true, intent: "address", text: "12 Babil Road, London +44 7700 900123" });
    expect(saved()).toEqual({ phone: "447700900123", address: "12 Babil Road, London" });
  });

  it("never throws", async () => {
    db.order.findFirst.mockRejectedValue(new Error("no database"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(fillBareOrder({ ...base, text: "0750 123 4567" })).resolves.toBeUndefined();
    log.mockRestore();
  });
});
