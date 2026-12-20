import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: {
    brandKit: { findUnique: vi.fn() },
    product: { findMany: vi.fn() },
    conversationMessage: { findMany: vi.fn() },
    outboxJob: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/shop/quota", () => ({ smartUsed: vi.fn(), countSmart: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

import { completeJson } from "@/lib/ai/provider";
import { db } from "@/lib/db";
import { smartUsed } from "@/lib/shop/quota";
import { checkReply } from "@/lib/shop/smart";
import { smartTry, type SmartContext, type SmartStore } from "@/lib/shop/smart-glue";
import { parseClassification } from "@/lib/shop/classify";
import { MAX_REPLY, varySample, type Completer } from "@/lib/shop/vary";

describe("parseClassification", () => {
  it("accepts a well-formed answer and clamps confidence", () => {
    expect(parseClassification({ type: "QUESTION", intent: "price", language: "ckb", confidence: 1.4 })).toEqual({ type: "QUESTION", intent: "price", language: "ckb", confidence: 1 });
    expect(parseClassification({ type: "PRAISE", language: "ar", confidence: 0.8 })).toEqual({ type: "PRAISE", intent: "none", language: "ar", confidence: 0.8 });
  });
  it("rejects anything outside the labels", () => {
    expect(parseClassification({ type: "BUY", intent: "price", language: "ckb", confidence: 0.9 })).toBeNull();
    expect(parseClassification({ type: "QUESTION", intent: "colour", language: "ckb", confidence: 0.9 })).toBeNull();
    expect(parseClassification({ type: "QUESTION", intent: "price", language: "fa", confidence: 0.9 })).toBeNull();
    expect(parseClassification({ type: "QUESTION", intent: "price", language: "ckb", confidence: "high" })).toBeNull();
    expect(parseClassification("QUESTION")).toBeNull();
  });
});

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;

describe("varySample", () => {
  const says = (data: unknown): Completer => async () => data;
  it("uses the AI's rewrite when it passes the guard", async () => {
    expect(await varySample("نامەمان بۆت نارد 🌷", "ckb", says({ text: "لە نامەدا وەڵامت دەدەینەوە 🌷" }))).toEqual({ text: "لە نامەدا وەڵامت دەدەینەوە 🌷", ai: true });
  });
  it("falls back to the merchant's words on numbers, length, junk or failure", async () => {
    const sample = "نامەمان بۆت نارد 🌷";
    expect(await varySample(sample, "ckb", says({ text: "نرخ ٢٥ هەزارە" }))).toEqual({ text: sample, ai: false });
    expect(await varySample(sample, "ckb", says({ text: "x".repeat(MAX_REPLY + 1) }))).toEqual({ text: sample, ai: false });
    expect(await varySample(sample, "ckb", says({ reply: "hi" }))).toEqual({ text: sample, ai: false });
    expect(await varySample(sample, "ckb", async () => { throw new Error("down"); })).toEqual({ text: sample, ai: false });
  });
});

// ---- sold-out variants in the smart reply -------------------------------------------------------

const v = (label: string, inStock: boolean) => ({ label, amountMinor: 2500000, currency: "IQD", inStock });
const smartStore = (): SmartStore => ({ id: "s1", tenantId: "t1", name: "Botolio", plan: "MERCHANT", planPaidUntil: null, aiReplies: true, aiBrief: "Be warm.", deliveryFeeMinor: null, deliveryCurrency: "IQD", deliveryTime: null, deliveryCityFees: null });
const ask = (product: SmartContext["product"], message: string): SmartContext => ({ store: smartStore(), kind: "dm_followup", lang: "en", message, product, waLink: null, senderId: "u1" });
const modelSays = (data: unknown) => vi.mocked(completeJson).mockResolvedValue({ data, model: "test" } as never);
const lastCall = () => vi.mocked(completeJson).mock.calls.at(-1)![0];

describe("a smart reply and sold-out variants", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    m.brandKit.findUnique.mockResolvedValue({ tagline: null, deliveryNote: null });
    m.product.findMany.mockResolvedValue([]);
    m.conversationMessage.findMany.mockResolvedValue([]);
    m.outboxJob.findMany.mockResolvedValue([]);
    vi.mocked(smartUsed).mockResolvedValue(0);
  });

  it("tells the model which size is sold out and what is in stock, forbids offering it, and lets the owner be flagged", async () => {
    modelSays({ text: "Sorry, L is not available now. We have M.", needsOwner: true, clear: true });
    const out = await smartTry(ask({ id: "p1", name: "Black bag", photos: [], variants: [v("M", true), v("L", false)] }, "is L available?"));
    const call = lastCall();
    expect(call.system).toContain("listed as sold out must never be offered, confirmed or added to an order");
    expect(call.system).toContain("set needsOwner to true");
    expect(call.user).toContain("Sold out right now: L");
    expect(call.user).toContain("In stock alternatives: M");
    expect(out).toMatchObject({ text: "Sorry, L is not available now. We have M.", needsOwner: true });
  });

  it("a product with nothing in stock is never offered: the in-stock products of the shop are the alternatives", async () => {
    m.product.findMany.mockResolvedValue([
      { name: "Old wallet", variants: [v("", false)] },
      { name: "Blue scarf", variants: [v("", true)] },
    ]);
    modelSays({ text: "Sorry, it is sold out. We also have the Blue scarf.", needsOwner: true, clear: true });
    await smartTry(ask({ id: "p1", name: "Black bag", photos: [], variants: [v("M", false), v("L", false)] }, "do you have it?"));
    const user = lastCall().user as string;
    expect(user).toContain('Sold out right now: all of "Black bag"');
    expect(user).toContain("In stock alternatives: Blue scarf");
    expect(user).toContain("- Black bag (M: Sold out; L: Sold out) [SOLD OUT: never offer it]");
  });

  it("with no alternative at all it says none", async () => {
    modelSays({ text: "Sorry, it is sold out.", needsOwner: true, clear: true });
    await smartTry(ask({ id: "p1", name: "Black bag", photos: [], variants: [v("M", false)] }, "available?"));
    expect(lastCall().user).toContain("In stock alternatives: none");
  });

  it("the catalog puts products with something in stock first and tags the sold-out ones last", async () => {
    m.product.findMany.mockResolvedValue([
      { name: "Newest sold-out", variants: [v("", false)] },
      { name: "Half sold", variants: [v("M", true), v("L", false)] },
      { name: "Plain", variants: [v("", true)] },
    ]);
    modelSays({ text: "Yes.", needsOwner: false, clear: true });
    await smartTry(ask(null, "what do you have?"));
    const user = lastCall().user as string;
    const at = (s: string) => user.indexOf(s);
    expect(at("- Half sold")).toBeGreaterThan(-1);
    expect(at("- Half sold")).toBeLessThan(at("- Plain"));
    expect(at("- Plain")).toBeLessThan(at("- Newest sold-out"));
    expect(user).toContain("- Newest sold-out (Sold out) [SOLD OUT: never offer it]");
  });

  it("a sold-out label that is a number word may be said back (the guard knows it), and the guard itself is unchanged", async () => {
    modelSays({ text: "Sorry, Three is not available now.", needsOwner: true, clear: true });
    const out = await smartTry(ask({ id: "p1", name: "Black bag", photos: [], variants: [v("Three", false), v("M", true)] }, "is Three available?"));
    expect(out?.text).toBe("Sorry, Three is not available now.");
    // a price the facts do not have is still refused
    expect(checkReply("It is 99,000 IQD", { allowed: new Set(["2500000"]), orderLink: null, kind: "dm_followup" }).ok).toBe(false);
  });
});
