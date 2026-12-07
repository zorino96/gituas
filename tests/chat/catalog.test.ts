import { afterEach, describe, expect, it } from "vitest";

import { MODEL_CATALOG, acceptsModality, catalogModel, modelAllowed, pickerModels, resolveCatalogModel } from "@/lib/ai/catalog";

describe("model catalog", () => {
  it("has 8-12 well-formed entries with unique ids", () => {
    expect(MODEL_CATALOG.length).toBeGreaterThanOrEqual(8);
    expect(MODEL_CATALOG.length).toBeLessThanOrEqual(12);
    expect(new Set(MODEL_CATALOG.map((m) => m.id)).size).toBe(MODEL_CATALOG.length);
    for (const m of MODEL_CATALOG) {
      expect(m.id).toMatch(/^[a-z0-9-]+\/[a-z0-9.-]+$/);
      expect(m.label).toBeTruthy();
      expect(m.inputs).toContain("text");
      expect(m.supportsTools).toBe(true);
      expect(m.priceInUsd).toBeGreaterThan(0);
    }
  });

  it("acceptsModality reads the entry and is false for unknown ids", () => {
    expect(acceptsModality("google/gemini-3.8-flash", "video")).toBe(true);
    expect(acceptsModality("deepseek/deepseek-v4-flash", "image")).toBe(false);
    expect(acceptsModality("nope/none", "text")).toBe(false);
  });

  it("no plan and no credit gets nothing; credit opens the cheap tier only", () => {
    expect(pickerModels({ plan: null, hasCredit: false })).toEqual([]);
    const credit = pickerModels({ plan: "FREE", hasCredit: true });
    expect(credit.length).toBeGreaterThan(0);
    expect(credit.every((m) => m.minPlan === "FREE")).toBe(true);
  });

  it("an active trial opens the FREE-tier models only", () => {
    const open = pickerModels({ plan: null, hasCredit: false, trial: true });
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((m) => m.minPlan === "FREE")).toBe(true);
    expect(resolveCatalogModel("meta-llama/llama-4-maverick", { plan: null, hasCredit: false, trial: true })).toBeNull();
  });

  it("expensive models need PRO or MAX", () => {
    expect(resolveCatalogModel("anthropic/claude-sonnet-5.5", { plan: "BASIC", hasCredit: true })).toBeNull();
    expect(resolveCatalogModel("anthropic/claude-sonnet-5.5", { plan: "PRO", hasCredit: false })).toBe("anthropic/claude-sonnet-5.5");
    expect(resolveCatalogModel("anthropic/claude-opus-5.5", { plan: "PRO", hasCredit: true })).toBeNull();
    expect(resolveCatalogModel("anthropic/claude-opus-5.5", { plan: "MAX", hasCredit: false })).toBe("anthropic/claude-opus-5.5");
  });

  it("unknown id falls back", () => {
    expect(resolveCatalogModel("made/up", { plan: "MAX", hasCredit: true })).toBeNull();
    expect(resolveCatalogModel(null, { plan: "MAX", hasCredit: true })).toBeNull();
  });

  it("a :free model is refused for customer text", () => {
    const f = { ...MODEL_CATALOG[0], free: true };
    expect(modelAllowed(f, { plan: "MAX", hasCredit: true, customerText: true })).toBe(false);
    expect(modelAllowed(f, { plan: "MAX", hasCredit: true })).toBe(true);
    expect(catalogModel(f.id)?.free).toBe(false);
  });

  describe("Opus switch", () => {
    const prev = process.env.AI_OPUS_ENABLED;
    afterEach(() => { if (prev === undefined) delete process.env.AI_OPUS_ENABLED; else process.env.AI_OPUS_ENABLED = prev; });
    it("hides Opus when AI_OPUS_ENABLED=0", () => {
      process.env.AI_OPUS_ENABLED = "0";
      expect(resolveCatalogModel("anthropic/claude-opus-5.5", { plan: "MAX", hasCredit: true })).toBeNull();
    });
  });
});
