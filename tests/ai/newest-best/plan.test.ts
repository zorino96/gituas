import { describe, expect, it } from "vitest";

import { MODEL_CATALOG } from "@/lib/ai/catalog";
import { AUTO_CHEAP, AUTO_STRONG, AUTO_VIDEO } from "@/lib/ai/auto";
import { DEFAULT_PICTURE_MODEL, emptyOverlay, mergeCatalog } from "@/lib/ai/overlay-state";
import { applyProposal, plan, type RoleState } from "@/lib/ai/newest-best/plan";

import { orModel } from "./fixtures";

const NOW = Date.parse("2026-12-11T00:00:00Z");
const roles: RoleState = { cheap: [...AUTO_CHEAP], strong: AUTO_STRONG, video: AUTO_VIDEO, picture: DEFAULT_PICTURE_MODEL };
const run = (list: ReturnType<typeof orModel>[], o: { overlay?: ReturnType<typeof emptyOverlay>; cap?: number } = {}) => plan({ list, base: MODEL_CATALOG, overlay: o.overlay ?? emptyOverlay(), roles, now: NOW, cap: o.cap });
const entryOf = (id: string) => MODEL_CATALOG.find((m) => m.id === id)!;

describe("auto-apply: a newer version of a model already used", () => {
  it("moves the video writer and the cheap list to deepseek-v4.2-flash and adds it to the catalog with the old plan, never free", () => {
    const v42 = orModel("deepseek/deepseek-v4.2-flash", { inputs: ["text", "image"], priceIn: 0.13, priceOut: 0.5 });
    const r = run([v42]);
    expect(r.overlay.roles.video).toBe(v42.id);
    expect(r.overlay.roles.cheap?.[0]).toBe(v42.id);
    expect(r.overlay.roles.cheap).toContain("deepseek/deepseek-v4.1-flash");
    const added = r.overlay.models.find((m) => m.id === v42.id)!;
    expect(added).toMatchObject({ minPlan: entryOf("deepseek/deepseek-v4.1-flash").minPlan, free: false, supportsTools: true, priceInUsd: 0.13, priceOutUsd: 0.5 });
    expect(added.inputs).toEqual(["text", "image"]);
    expect(r.applied.some((c) => c.kind === "swap" && c.slot === "video")).toBe(true);
    // The catalog the app would run on has it, and every old id is still there.
    const merged = mergeCatalog(MODEL_CATALOG, r.overlay);
    expect(merged.some((m) => m.id === v42.id)).toBe(true);
    expect(MODEL_CATALOG.every((m) => merged.some((x) => x.id === m.id))).toBe(true);
  });

  it("moves the strong role to claude-opus-5.6 and keeps the plan gate (MAX)", () => {
    const r = run([orModel("anthropic/claude-opus-5.6", { inputs: ["text", "image", "file"], priceIn: 4.4, priceOut: 22, context: 1_000_000 })]);
    expect(r.overlay.roles.strong).toBe("anthropic/claude-opus-5.6");
    expect(r.overlay.models.find((m) => m.id === "anthropic/claude-opus-5.6")?.minPlan).toBe("MAX");
  });

  it("moves the picture role to gemini-nano-banana-2.2 when it costs at most 1.5x", () => {
    const old = orModel(DEFAULT_PICTURE_MODEL, { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 0.3, priceOut: 30 });
    const neu = orModel("google/gemini-nano-banana-2.2", { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 0.3, priceOut: 36 });
    const r = run([old, neu]);
    expect(r.overlay.roles.picture).toBe("google/gemini-nano-banana-2.2");
    expect(r.overlay.models.some((m) => m.id.includes("nano-banana"))).toBe(false); // pictures are not catalog models
  });

  it("does not apply an upgrade dearer than 1.5x: it becomes a proposal", () => {
    const r = run([orModel("deepseek/deepseek-v4.2-flash", { inputs: ["text", "image"], priceIn: 0.4, priceOut: 1.6 })]);
    expect(r.overlay.roles.video).toBeUndefined();
    expect(r.overlay.models).toHaveLength(0);
    expect(r.proposals.some((p) => p.modelId === "deepseek/deepseek-v4.2-flash" && p.why === "dearer-upgrade")).toBe(true);
  });

  it("does not apply an upgrade that reads less or loses tools", () => {
    const noVision = run([orModel("deepseek/deepseek-v4.2-flash", { inputs: ["text"], priceIn: 0.1, priceOut: 0.4 })]);
    expect(noVision.overlay.roles.video).toBeUndefined();
    const noTools = run([orModel("deepseek/deepseek-v4.2-flash", { inputs: ["text", "image"], tools: false })]);
    expect(noTools.overlay.roles.video).toBeUndefined();
  });

  it("never touches a model that is a different family, free, untrusted, preview or expiring", () => {
    const r = run([
      orModel("deepseek/deepseek-coder-9", { inputs: ["text", "image"] }),
      orModel("deepseek/deepseek-v4.3-flash:free", { inputs: ["text", "image"], priceIn: 0, priceOut: 0 }),
      orModel("shady/deepseek-v4.3-flash", { inputs: ["text", "image"] }),
      orModel("deepseek/deepseek-v4.3-flash-preview", { inputs: ["text", "image"] }),
      orModel("deepseek/deepseek-v4.3-flash", { inputs: ["text", "image"], expires: "2026-12-20" }),
    ]);
    expect(r.overlay.roles).toEqual({});
    expect(r.applied.filter((c) => c.kind !== "prices")).toHaveLength(0);
  });

  it("applies at most the cap per run and proposes the rest", () => {
    const list = [
      orModel("deepseek/deepseek-v4.2-flash", { inputs: ["text", "image"] }),
      orModel("anthropic/claude-opus-5.6", { inputs: ["text", "image", "file"], priceIn: 4, priceOut: 20 }),
      orModel("qwen/qwen3.8-flash", { inputs: ["text", "image", "video"], priceIn: 0.03, priceOut: 0.13 }),
      orModel("openai/gpt-6.3-sol", { inputs: ["text", "image", "file"], priceIn: 2, priceOut: 10 }),
      orModel("google/gemini-3.9-flash", { inputs: ["text", "image", "file", "video"], priceIn: 0.83, priceOut: 4.13 }),
      orModel("anthropic/claude-sonnet-5.6", { inputs: ["text", "image", "file"], priceIn: 2, priceOut: 10 }),
      orModel("openai/gpt-6.3-astra", { inputs: ["text", "image", "file"], priceIn: 8, priceOut: 40 }),
    ];
    const r = run(list, { cap: 3 });
    expect(r.applied.filter((c) => c.kind !== "prices")).toHaveLength(3);
    expect(r.proposals.some((p) => p.why === "cap" || r.skipped.some((s) => s.startsWith("cap:")))).toBe(true);
  });

  it("does nothing when the router already is on the newest version", () => {
    const r = run([orModel("deepseek/deepseek-v4.1-flash", { inputs: ["text", "image"], priceIn: 0.12, priceOut: 0.48 })]);
    expect(r.applied).toHaveLength(0);
    expect(r.overlay).toEqual(emptyOverlay());
  });
});

describe("price refresh", () => {
  it("records a changed list price once, and ignores small moves and absurd ones", () => {
    const r = run([
      orModel("deepseek/deepseek-v4.1-flash", { inputs: ["text", "image"], priceIn: 0.2, priceOut: 0.8 }),
      orModel("qwen/qwen3.7-flash", { inputs: ["text", "image", "video"], priceIn: 0.031, priceOut: 0.131 }),
      orModel("google/gemini-2.5-flash-lite", { priceIn: 5, priceOut: 90 }),
    ]);
    expect(r.overlay.prices["deepseek/deepseek-v4.1-flash"]).toEqual({ in: 0.2, out: 0.8 });
    expect(r.overlay.prices["qwen/qwen3.7-flash"]).toBeUndefined();
    expect(r.overlay.prices["google/gemini-2.5-flash-lite"]).toBeUndefined();
    expect(r.skipped.some((s) => s.includes("gemini-2.5-flash-lite"))).toBe(true);
    expect(r.applied.filter((c) => c.kind === "prices")).toHaveLength(1);
    const merged = mergeCatalog(MODEL_CATALOG, r.overlay);
    expect(merged.find((m) => m.id === "deepseek/deepseek-v4.1-flash")?.priceOutUsd).toBe(0.8);
  });
});

describe("proposals (never applied)", () => {
  const cheapNew = orModel("mistralai/ministral-9-nano", { priceIn: 0.02, priceOut: 0.05 });
  const dear = orModel("mistralai/ministral-9-big", { priceIn: 2, priceOut: 6 });

  it("offers a cheaper new family for the cheap role without changing anything", () => {
    const r = run([cheapNew, dear]);
    expect(r.applied).toHaveLength(0);
    expect(r.overlay.roles).toEqual({});
    const p = r.proposals.find((x) => x.modelId === cheapNew.id)!;
    expect(p).toMatchObject({ slot: "cheap-text", why: "new-family" });
    expect(p.model).toMatchObject({ free: false, minPlan: "FREE" });
    expect(r.proposals.some((x) => x.modelId === dear.id)).toBe(false);
  });

  it("offers cheaper picture makers and reports video generators", () => {
    const pic = orModel("google/gemini-lite-image-1", { inputs: ["text"], outputs: ["image", "text"], priceIn: 0.1, priceOut: 10 });
    const vid = orModel("google/veo-9", { inputs: ["text"], outputs: ["video"], priceIn: 0, priceOut: 0, priceRequest: 0.4 });
    const r = run([pic, vid, orModel(DEFAULT_PICTURE_MODEL, { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 0.3, priceOut: 30 })]);
    expect(r.proposals.some((p) => p.slot === "picture" && p.modelId === pic.id)).toBe(true);
    expect(r.pictures[0].id).toBe(pic.id);
    expect(r.videos[0]).toMatchObject({ id: vid.id, usd: 0.4, unit: "request" });
    expect(r.overlay.roles.picture).toBeUndefined();
  });

  it("approving one adds the entry (old plan, not free) and moves the role", () => {
    const r = run([cheapNew]);
    const p = r.proposals.find((x) => x.modelId === cheapNew.id)!;
    const next = applyProposal(emptyOverlay(), p, MODEL_CATALOG, roles, NOW);
    expect(next.roles.cheap?.[0]).toBe(cheapNew.id);
    expect(next.roles.cheap).toContain("qwen/qwen3.7-flash");
    expect(next.models[0]).toMatchObject({ id: cheapNew.id, free: false, minPlan: "FREE" });
  });
});

describe("money guards (review)", () => {
  it("a newer version of a later cheap model takes ITS spot, never the front of the list", () => {
    const q = orModel("qwen/qwen3.8-flash", { inputs: ["text", "image", "video"], priceIn: 0.04, priceOut: 0.15 });
    const r = run([q]);
    const cheap = r.overlay.roles.cheap!;
    expect(cheap[0]).toBe(AUTO_CHEAP[0]);
    expect(cheap.indexOf(q.id)).toBe(cheap.indexOf("qwen/qwen3.7-flash") - 1);
  });

  it("a picture maker dearer than the flat picture charge is only proposed, even when it is a newer version", () => {
    const pic = orModel(DEFAULT_PICTURE_MODEL, { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 0.1, priceOut: 20 });
    const dear = orModel("google/gemini-nano-banana-2.2", { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 0.1, priceOut: 200 });
    const r = run([pic, dear]);
    expect(r.overlay.roles.picture).toBeUndefined();
    expect(r.proposals.some((p) => p.id === `picture:${dear.id}`)).toBe(true);
  });

  it("a model with a free prompt price is never a text candidate", () => {
    const odd = orModel("deepseek/deepseek-v4.2-flash", { priceIn: 0, priceOut: 0.5 });
    expect(run([odd]).overlay.models).toHaveLength(0);
  });
});

describe("correctness (review 2)", () => {
  it("a newer version that already leads the cheap list is not offered again as a dearer upgrade of the older one behind it", () => {
    // The real list: deepseek-v4.1-flash (already first) costs 1.9x deepseek-v4-flash (still third in the list). Nothing to propose.
    const v41 = orModel("deepseek/deepseek-v4.1-flash", { inputs: ["text", "image"], priceIn: 0.12, priceOut: 0.48 });
    const v4 = orModel("deepseek/deepseek-v4-flash", { inputs: ["text", "image"], priceIn: 0.09, priceOut: 0.18 });
    const r = run([v41, v4]);
    expect(r.proposals.some((p) => p.modelId === v41.id)).toBe(false);
    expect(r.applied.filter((c) => c.kind !== "prices")).toHaveLength(0);
  });

  it("the price refresh shares the per-run cap: applied never exceeds it", () => {
    const list = [
      orModel("deepseek/deepseek-v4.2-flash", { inputs: ["text", "image"] }),
      orModel("anthropic/claude-opus-5.6", { inputs: ["text", "image", "file"], priceIn: 4, priceOut: 20 }),
      orModel("openai/gpt-6.3-sol", { inputs: ["text", "image", "file"], priceIn: 2, priceOut: 10 }),
      orModel("deepseek/deepseek-v4-pro", { inputs: ["text", "image", "file"], priceIn: 1.5, priceOut: 3 }), // price moved
    ];
    const r = run(list, { cap: 3 });
    expect(r.applied.length).toBeLessThanOrEqual(3);
    expect(run(list, { cap: 5 }).applied.some((c) => c.kind === "prices")).toBe(true);
  });

  it("a picture maker is judged on image_output tokens, not on pricing.image (a picture read in)", () => {
    const cur = orModel(DEFAULT_PICTURE_MODEL, { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 1.5, priceOut: 7.5, priceImageOut: 30 });
    // pricing.image = 0.000002 would make this look free; its image tokens cost 4x as much, so it is a proposal, not an upgrade
    const next = orModel("google/gemini-nano-banana-2.2", { inputs: ["text", "image"], outputs: ["image", "text"], priceIn: 1.5, priceOut: 7.5, priceImage: 0.000002, priceImageOut: 120 });
    const r = run([cur, next]);
    expect(r.overlay.roles.picture).toBeUndefined();
    expect(r.proposals.some((p) => p.id === `picture:${next.id}`)).toBe(true);
    expect(r.pictures[0].id).toBe(cur.id);
  });
});
