import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn() }));

import { completeJson } from "@/lib/ai/provider";
import { CLASSIFY_SYSTEM, CLASSIFY_SYSTEM_OUTSIDE, classifyText, parseClassification } from "@/lib/shop/classify";

beforeEach(() => vi.resetAllMocks());

describe("classifyText", () => {
  it("labels a reaction and a plain price question without calling the model", async () => {
    expect(await classifyText("😍😍", { channel: "comment" })).toMatchObject({ type: "PRAISE" });
    expect(await classifyText("بە چەندە؟", { channel: "dm" })).toMatchObject({ type: "QUESTION", intent: "price", language: "ckb" });
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("asks Haiku for everything else, counted against the store, with a short answer cap", async () => {
    vi.mocked(completeJson).mockResolvedValue({ data: { type: "ORDER", intent: "none", language: "ckb", confidence: 0.9 }, model: "m" });
    const meter = { scope: "t1" };
    const c = await classifyText("دەمەوێت دوو دانە بکڕم و بۆ سلێمانی بنێرن", { channel: "dm", ai: { tier: "opus", meter } });
    expect(c).toMatchObject({ type: "ORDER" });
    // A label is Haiku even when the store's plan has Opus.
    expect(vi.mocked(completeJson).mock.calls[0][0]).toMatchObject({ tier: "haiku", meter, maxTokens: 160 });
  });

  it("gives null when the model cannot answer and no rule fits (the message goes to the owner)", async () => {
    vi.mocked(completeJson).mockRejectedValue(new Error("this month's AI allowance is used up"));
    expect(await classifyText("ئایا ئەم کەلوپەلە ڕەسەنە و گەرەنتی هەیە؟", { channel: "comment" })).toBeNull();
  });
});

describe("a shop outside Iraq", () => {
  const answer = (language: string) => ({ type: "QUESTION", intent: "price", language, confidence: 0.9 });
  const label = (language: string) => ({ type: "QUESTION", intent: "price", language, confidence: 0.9 });

  it("accepts Spanish and Portuguese, and keeps another language's code beside English", () => {
    for (const l of ["ckb", "kmr", "ar", "ku_latn", "en", "es", "pt"]) expect(parseClassification(answer(l), true), l).toEqual(label(l));
    expect(parseClassification(answer("fr"), true)).toEqual({ ...label("en"), tongue: "fr" });
    for (const l of ["", "EN", "fra", "french", "pt-BR"]) expect(parseClassification(answer(l), true), l).toBeNull();
    for (const l of ["es", "pt", "fr"]) expect(parseClassification(answer(l)), l).toBeNull();
  });

  it("needs no model for a bare price question", async () => {
    expect(await classifyText("¿Cuánto cuesta?", { channel: "dm", outside: true })).toMatchObject({ language: "es", intent: "price" });
    expect(await classifyText("Quanto custa?", { channel: "comment", outside: true })).toMatchObject({ language: "pt", intent: "price" });
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("asks the same cheap model with its own instructions", async () => {
    vi.mocked(completeJson).mockImplementation(async (_call, validate) => ({ data: validate!(answer("fr")) as never, model: "m" }));
    expect(await classifyText("c'est combien, la bleue ?", { channel: "dm", outside: true })).toMatchObject({ language: "en", tongue: "fr" });
    expect(vi.mocked(completeJson).mock.calls[0][0]).toMatchObject({ system: CLASSIFY_SYSTEM_OUTSIDE, tier: "haiku", maxTokens: 160 });
    expect(CLASSIFY_SYSTEM_OUTSIDE).not.toContain("Iraqi");
    // In Iraq the same answer gives no label, as before.
    expect(await classifyText("c'est combien, la bleue ?", { channel: "dm" })).toBeNull();
    expect(vi.mocked(completeJson).mock.calls[1][0].system).toBe(CLASSIFY_SYSTEM);
  });
});
