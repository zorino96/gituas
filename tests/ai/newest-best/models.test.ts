import { describe, expect, it } from "vitest";

import { chatCapable, eligible, fetchOpenRouterModels, normalizeModel, parseModelList, pictureCapable, pictureCostUsd, videoGenerator, videoWriterCapable, visionCapable } from "@/lib/ai/newest-best/models";

import { okResponse, orModel, rawList, rawModel } from "./fixtures";

const NOW = Date.parse("2026-12-11T00:00:00Z");

describe("OpenRouter's list", () => {
  it("reads prices per token into USD per million, and the modalities", () => {
    const m = normalizeModel(rawModel("deepseek/deepseek-v4.2-flash", { in: 0.1, out: 0.4, inputs: ["text", "image"] }));
    expect(m).toMatchObject({ id: "deepseek/deepseek-v4.2-flash", tools: true, json: true, inputs: ["text", "image"] });
    expect(m!.priceIn).toBeCloseTo(0.1, 6);
    expect(m!.priceOut).toBeCloseTo(0.4, 6);
  });

  it("refuses a reply that does not look like the real list", () => {
    expect(() => parseModelList(null)).toThrow();
    expect(() => parseModelList({ data: [] })).toThrow();
    expect(() => parseModelList({ data: [rawModel("a/b")] })).toThrow();
    expect(() => parseModelList({ data: Array.from({ length: 40 }, () => ({ nope: 1 })) })).toThrow();
    expect(parseModelList(rawList([rawModel("deepseek/x-1")])).length).toBe(41);
  });

  it("throws on an HTTP error or a thrown fetch", async () => {
    await expect(fetchOpenRouterModels((async () => new Response("no", { status: 503 })) as typeof fetch)).rejects.toThrow();
    await expect(fetchOpenRouterModels((async () => { throw new Error("net"); }) as typeof fetch)).rejects.toThrow();
    await expect(fetchOpenRouterModels((async () => okResponse(rawList([]))) as typeof fetch)).resolves.toHaveLength(40 as never);
  });
});

describe("who may ever be suggested", () => {
  it("needs a trusted provider, a plain id, a price and a far expiry; never :free", () => {
    expect(eligible(orModel("deepseek/deepseek-v4.2-flash"), NOW)).toBe(true);
    expect(eligible(orModel("shady/deepseek-v4.2-flash"), NOW)).toBe(false);
    expect(eligible(orModel("deepseek/deepseek-v4.2-flash:free", { priceIn: 0, priceOut: 0 }), NOW)).toBe(false);
    expect(eligible(orModel("deepseek/deepseek-v4.2-flash", { priceIn: 0, priceOut: 0 }), NOW)).toBe(false);
    expect(eligible(orModel("deepseek/deepseek-v4.2-flash-preview"), NOW)).toBe(false);
    expect(eligible(orModel("deepseek/deepseek-v4.2-flash", { expires: "2026-12-30" }), NOW)).toBe(false);
    expect(eligible(orModel("deepseek/deepseek-v4.2-flash", { expires: "2027-06-01" }), NOW)).toBe(true);
  });

  it("filters by what each role needs", () => {
    expect(chatCapable(orModel("deepseek/a-1"))).toBe(true);
    expect(chatCapable(orModel("deepseek/a-1", { tools: false }))).toBe(false);
    expect(chatCapable(orModel("deepseek/a-1", { context: 64_000 }))).toBe(false);
    expect(visionCapable(orModel("deepseek/a-1", { inputs: ["text", "image"] }))).toBe(true);
    expect(visionCapable(orModel("deepseek/a-1"))).toBe(false);
    expect(videoWriterCapable(orModel("deepseek/a-1", { tools: false, json: true }))).toBe(true);
    expect(videoWriterCapable(orModel("deepseek/a-1", { tools: false, json: false }))).toBe(false);
    expect(pictureCapable(orModel("google/gemini-nano-banana-2.2", { outputs: ["image", "text"] }))).toBe(true);
    expect(pictureCapable(orModel("google/gemini-3-flash"))).toBe(false);
    expect(videoGenerator(orModel("google/veo-3", { outputs: ["video"], priceRequest: 0.5 }))).toBe(true);
  });

  it("estimates a picture from image_output tokens, else the completion price, never from pricing.image (a picture READ)", () => {
    expect(pictureCostUsd({ priceIn: 1.5, priceOut: 7.5, priceImageOut: 30 })).toBeCloseTo(0.03945, 5);
    expect(pictureCostUsd({ priceIn: 0.3, priceOut: 30 })).toBeCloseTo(0.0391, 4);
    // the real list: gemini-3-pro-image carries image=0.000002 (per input picture) and image_output=0.00012 per token
    const m = normalizeModel({ id: "google/gemini-3-pro-image", pricing: { prompt: "0.000002", completion: "0.000012", image: "0.000002", image_output: "0.00012" }, architecture: { input_modalities: ["text", "image"], output_modalities: ["image", "text"] }, context_length: 65_536 })!;
    expect(m.priceImageOut).toBeCloseTo(120, 6);
    expect(pictureCostUsd(m)).toBeCloseTo(0.1566, 4);
  });
});

describe("hostile list entries (review)", () => {
  it("an id with odd characters is dropped and a name loses markup and control characters", async () => {
    const { normalizeModel } = await import("@/lib/ai/newest-best/models");
    expect(normalizeModel({ id: "google/x\n[click](http://evil)" })).toBeNull();
    expect(normalizeModel({ id: "google/ok-1.0", name: "Google: <b>Ok</b>\nline" })?.name).not.toMatch(/[<>\n]/);
  });
});
