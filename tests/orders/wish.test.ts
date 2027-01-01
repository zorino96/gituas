import { beforeEach, describe, expect, it, vi } from "vitest";

// What a buyer wants made goes on the order's note in their own words (a mug shop's order said nothing of the picture or the name).

const db = vi.hoisted(() => ({ order: { findUnique: vi.fn(), updateMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

import { keepWish, NOTED, wishOf } from "@/lib/orders/wish";

beforeEach(() => {
  vi.resetAllMocks();
  db.order.updateMany.mockResolvedValue({ count: 1 });
});

describe("wishOf", () => {
  it("keeps the buyer's words, and says when a picture belongs to them", () => {
    expect(wishOf("لە پشتەوە ناوی روهێد", false)).toBe("💬 لە پشتەوە ناوی روهێد");
    expect(wishOf("لەسەر پێشەوەی کوپەکە\nئەمەم بۆ دابنێ", true)).toBe("💬 🖼 لەسەر پێشەوەی کوپەکە ئەمەم بۆ دابنێ");
    expect(Array.from(wishOf("وشە ".repeat(100), false, { any: true })!).length).toBeLessThanOrEqual(162);
  });

  it("is nothing for a yes, one word, a number, a question or a picture alone", () => {
    for (const s of ["بەڵێ", "هەولێر", "0750 123 4567", "ڕەنگی سوورتان هەیە؟", ""]) expect(wishOf(s, true), s).toBeNull();
    expect(wishOf("yes please", false, { outside: true, any: true })).toBeNull();
  });

  it("is nothing for giving the order up, paying for it, or small talk while it is collected", () => {
    for (const s of ["نامەوێت هەڵیبوەشێنەوە", "تکایە هەڵوەشێنەوە", "ئەمە وەسڵی پارەکەیە", "هذا وصل التحويل", "الغي الطلب رجاء", "cancel my order please"]) expect(wishOf(s, true, { any: true }), s).toBeNull();
    for (const s of ["دەمەوێت داوای بکەم", "باشە چاوەڕێم", "اي اريد واحد"]) expect(wishOf(s, false), s).toBeNull();
    // An order with no product says nothing else, so there these words are kept.
    expect(wishOf("دوو کوپم دەوێت", false, { any: true })).toBe("💬 دوو کوپم دەوێت");
    for (const s of ["ڕەنگی سوور بێت", "اكتب اسم احمد من الخلف", "blue with my photo", "nawi azad labnusa"]) expect(wishOf(s, false), s).not.toBeNull();
  });

  // Everyday sentences while an order is taken: none of them says how to make the thing.
  const CHATTER = [
    "شلون اطلب", "شلونكم اريد اطلب", "ترسلون لاربيل", "رسم التوصيل علينا", "خلوني افكر وارد عليكم", "اكتبلك بعدين", "تلفوني مغلق هسه", "ممكن توصيل باچر", "اوكي حبيبي انتظركم",
    "ڕەنگە دوایی بیکڕم", "سڵاو چۆنن باشن", "دەمەوێت داوای بکەم", "باشە چاوەڕێم", "کەی بۆم دەنێرن", "لە ماڵەوە نیم ئێستا", "دوایی بۆتان دەنووسم", "من لە هەولێرم", "سوپاس بۆ ئێوە", "چاوەڕێی وەڵامتانم",
    "سلاڤ چەوانن باشن", "ئەز دێ سوبە ڤەگەڕم", "slaw chonn bashn", "dwatr daway akam", "I will be back later", "let me think and come back", "how do I order", "I'll write you later", "please write back soon", "can you deliver tomorrow", "ok thanks my friend",
  ];
  const MAKES = [
    "لە پشتەوە ناوی روهێد", "ناوی ئاراسی لەسەر بنووسن", "ئەم وێنەیە لە پێشەوە بێت", "ڕەنگەکەی سوور بێت", "بە ڕەنگی ڕەش", "لۆگۆکەمان لەسەری دابنێ", "رەسمی دایکم لەسەر بێت",
    "اكتب اسم احمد من الخلف", "اريد اسم سارة عليه", "لون اسود رجاء", "صورتي من الامام", "اطبع الشعار كبير", "nawi azad labnusa", "blue with my photo", "print Anna on the back", "write Happy Birthday on it", "the color is red",
  ];
  it("keeps the wishes and leaves everyday chatter", () => {
    expect(CHATTER.filter((s) => wishOf(s, false))).toEqual([]);
    expect(MAKES.filter((s) => !wishOf(s, false))).toEqual([]);
  });

  it("takes only a plain write or print from the message that opens an order", () => {
    expect(CHATTER.filter((s) => wishOf(s, false, { first: true }))).toEqual([]);
    expect(wishOf("دەمەوێت، ناوی ئاراسی لەسەر بنووسن", false, { first: true })).not.toBeNull();
    for (const s of ["دەمەوێت ڕەنگی ڕەش", "I want the red color", "اريد لون اسود"]) expect(wishOf(s, false, { first: true }), s).toBeNull();
  });

  it("cannot write one of our own marks", () => {
    expect(wishOf("[پێداچوونەوەی دەوێت] ناوی من", false)).not.toMatch(/[[\]]/);
  });
});

describe("keepWish", () => {
  const line = "💬 ناوی روهێد";

  it("adds to what the owner wrote and never cuts it", async () => {
    db.order.findUnique.mockResolvedValue({ note: "زوو بینێرە" });
    expect(await keepWish("o1", line)).toBe(true);
    expect(db.order.updateMany).toHaveBeenCalledWith({ where: { id: "o1", note: "زوو بینێرە" }, data: { note: `زوو بینێرە\n${line}` } });
    db.order.updateMany.mockClear();
    db.order.findUnique.mockResolvedValue({ note: "x".repeat(495) });
    expect(await keepWish("o1", line)).toBe(false);
    db.order.findUnique.mockResolvedValue({ note: Array.from({ length: 5 }, (_, i) => `💬 w ${i}`).join("\n") });
    expect(await keepWish("o1", line)).toBe(false);
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it("does not write the same words twice, and says they are there", async () => {
    db.order.findUnique.mockResolvedValue({ note: line });
    expect(await keepWish("o1", line)).toBe(true);
    expect(db.order.updateMany).not.toHaveBeenCalled();
  });

  it("reads again when the note changed in between, and never throws", async () => {
    db.order.findUnique.mockResolvedValueOnce({ note: null }).mockResolvedValueOnce({ note: "نوێ" });
    db.order.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await keepWish("o1", line)).toBe(true);
    expect(db.order.updateMany.mock.calls[1][0].data.note).toBe(`نوێ\n${line}`);
    db.order.findUnique.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await keepWish("o1", line)).toBe(false);
    expect(await keepWish("o1", null)).toBe(false);
  });

  it("has words in every language", () => {
    for (const s of Object.values(NOTED)) expect(s.length).toBeGreaterThan(5);
  });
});
