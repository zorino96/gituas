import { afterEach, describe, expect, it, vi } from "vitest";

import { AUTO_CHEAP, AUTO_STRONG, AUTO_VIDEO, autoCheap, autoModelFor, autoStrong, autoVideo } from "@/lib/ai/auto";
import { billedCostUsd } from "@/lib/ai/billed";
import { activeCatalog, catalogModel, MODEL_CATALOG, pickerEntries, resolveCatalogModel } from "@/lib/ai/catalog";
import { DEFAULT_PICTURE_MODEL, emptyOverlay, OVERLAY_TTL_MS, registerOverlayLoader, resetOverlay, sanitizeOverlay, setOverlay } from "@/lib/ai/overlay-state";
import { pictureModel } from "@/lib/ai/image";

afterEach(() => resetOverlay());

const model = { id: "deepseek/deepseek-v4.2-flash", label: "DeepSeek V4.2 Flash", inputs: ["text", "image"], supportsTools: true, maxContext: 1_000_000, minPlan: "FREE", free: false, cost: "low", priceInUsd: 0.2, priceOutUsd: 0.8 };

describe("the overlay under the catalog", () => {
  it("is the static catalog exactly when there is no overlay", () => {
    expect(activeCatalog()).toBe(MODEL_CATALOG);
    expect(autoCheap()).toBe(AUTO_CHEAP);
    expect(autoStrong()).toBe(AUTO_STRONG);
    expect(autoVideo()).toBe(AUTO_VIDEO);
    expect(pictureModel()).toBe(DEFAULT_PICTURE_MODEL);
  });

  it("adds models, re-prices known ones, and moves the router roles", () => {
    setOverlay({ ...emptyOverlay(), models: [model as never], prices: { "qwen/qwen3.7-flash": { in: 0.05, out: 0.2 } }, roles: { cheap: [model.id], strong: model.id, video: model.id, picture: "google/gemini-nano-banana-2.2" } });
    expect(catalogModel(model.id)?.priceOutUsd).toBe(0.8);
    expect(catalogModel("qwen/qwen3.7-flash")?.priceOutUsd).toBe(0.2);
    expect(MODEL_CATALOG.find((m) => m.id === "qwen/qwen3.7-flash")?.priceOutUsd).toBe(0.13); // the static list is untouched
    expect(autoCheap()[0]).toBe(model.id);
    expect(autoCheap()).toContain("deepseek/deepseek-v4-flash");
    expect(autoVideo()).toBe(model.id);
    expect(autoStrong()).toBe(model.id);
    expect(pictureModel()).toBe("google/gemini-nano-banana-2.2");
    expect(resolveCatalogModel(model.id, { plan: null, hasCredit: true })).toBe(model.id);
    expect(pickerEntries({ plan: "MAX", hasCredit: true }).some((e) => e.model.id === model.id)).toBe(true);
  });

  it("makes Auto choose the new video writer", () => {
    setOverlay({ ...emptyOverlay(), models: [model as never], roles: { video: model.id } });
    expect(autoModelFor({ kind: "video" }, { plan: "BASIC", hasCredit: true })).toBe(model.id);
  });

  it("ignores a role whose model is not in the catalog (a broken overlay never leaves the router empty)", () => {
    setOverlay({ ...emptyOverlay(), roles: { strong: "ghost/none-1", video: "ghost/none-1", cheap: ["ghost/none-1"] } });
    expect(autoStrong()).toBe(AUTO_STRONG);
    expect(autoVideo()).toBe(AUTO_VIDEO);
    expect(autoCheap()).toEqual(AUTO_CHEAP);
  });

  it("bills an added model at the overlay price when the provider sent no cost, and at the new price after a re-price", () => {
    expect(billedCostUsd({ in: 1_000_000, out: 1_000_000 }, null, model.id)).toBeGreaterThan(4); // unknown to the catalog: the dearest price (Opus), never cheap
    setOverlay({ ...emptyOverlay(), models: [model as never], prices: { "qwen/qwen3.7-flash": { in: 0.06, out: 0.26 } } });
    expect(billedCostUsd({ in: 1_000_000, out: 1_000_000 }, null, model.id)).toBeCloseTo(1, 6);
    expect(billedCostUsd({ in: 1_000_000, out: 1_000_000 }, null, "qwen/qwen3.7-flash")).toBeCloseTo(0.32, 6);
    expect(billedCostUsd({ in: 10, out: 10 }, 0.5, model.id)).toBe(0.5); // a reported cost always wins
  });

  it("drops anything odd from stored JSON", () => {
    const o = sanitizeOverlay({ models: [model, { ...model, id: "bad id" }, { ...model, id: "a/b", supportsTools: false }, { ...model, id: "a/c", free: true, priceOutUsd: -1 }, null], prices: { "a/b": { in: 1, out: 2 }, "x": { in: 1, out: 2 }, "a/c": { in: "1", out: 1 } }, roles: { strong: 5, video: "a/v-1", cheap: ["a/b-1", 3] } });
    expect(o.models.map((m) => m.id)).toEqual([model.id]);
    expect(o.models[0].free).toBe(false);
    expect(Object.keys(o.prices)).toEqual(["a/b"]);
    expect(o.roles).toEqual({ video: "a/v-1", cheap: ["a/b-1"] });
    expect(sanitizeOverlay("garbage")).toEqual(emptyOverlay());
  });

  it("asks the loader for a refresh when the copy is older than the TTL, without waiting for it", async () => {
    const loader = vi.fn(async () => undefined);
    registerOverlayLoader(loader);
    setOverlay(emptyOverlay(), 1_000);
    activeCatalog(); // real clock: far newer than 1,000 ms after epoch, so it is stale
    await Promise.resolve();
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    activeCatalog(); // a second call right after does not start another
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(OVERLAY_TTL_MS).toBeGreaterThan(60_000);
  });
});
