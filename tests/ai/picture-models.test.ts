import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The picture maker a person chose in the chat reaches the OpenRouter call; an id that was never offered (or a price above the flat
// picture price) falls back to the default role; the scan report's makers come from stored JSON only when they are well formed.

vi.mock("@/lib/ai/screen", () => ({ ScreenBlocked: class extends Error {}, screenOrThrow: vi.fn(async () => undefined) }));

import { createImage } from "@/lib/ai/image";
import { DEFAULT_PICTURE_MODEL, resetOverlay, sanitizePictureMakers, setOverlay, setPictureMakers, emptyOverlay } from "@/lib/ai/overlay-state";
import { allowedPictureModel, defaultPictureModel, MAX_PICTURE_OPTIONS, pictureModelChoosable, pictureOptions } from "@/lib/ai/picture-models";
import { RENDER_USD } from "@/lib/billing/economics";

const PNG = Buffer.from("png bytes");
const reply = () => new Response(JSON.stringify({ choices: [{ message: { images: [{ image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }] } }], usage: { cost: 0.039 } }), { status: 200 });
const NB3 = "google/gemini-nano-banana-3";
const DEAR = "openai/gpt-image-dear";

let sent: { model?: string }[] = [];
beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "or-test");
  vi.stubEnv("OPENROUTER_IMAGE_MODEL", "");
  vi.stubEnv("AI_IMAGE_ENABLED", "");
  resetOverlay();
  setPictureMakers([
    { id: NB3, name: "Nano Banana 3", usd: 0.039 },
    { id: DEAR, name: "Dear", usd: RENDER_USD.image + 0.01 },
  ]);
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_u: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return reply();
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetOverlay();
});

describe("createImage with a chosen picture maker", () => {
  it("sends the chosen model when it is on offer", async () => {
    const png = await createImage({ prompt: "a ring on marble", shape: "square", model: NB3 });
    expect(png.equals(PNG)).toBe(true);
    expect(sent[0].model).toBe(NB3);
  });

  it("refuses an id outside the list and falls back to the default role (the overlay's, else the static one)", async () => {
    await createImage({ prompt: "a ring on marble", shape: "square", model: DEAR });
    await createImage({ prompt: "a ring on marble", shape: "square", model: "made/up" });
    await createImage({ prompt: "a ring on marble", shape: "square" });
    expect(sent.map((s) => s.model)).toEqual([DEFAULT_PICTURE_MODEL, DEFAULT_PICTURE_MODEL, DEFAULT_PICTURE_MODEL]);
    setOverlay({ ...emptyOverlay(), roles: { picture: NB3 } });
    await createImage({ prompt: "a ring on marble", shape: "square", model: DEAR });
    expect(sent[3].model).toBe(NB3);
  });

  it("lets the person's choice win over the environment's model, and the environment win over the role when nothing was chosen", async () => {
    vi.stubEnv("OPENROUTER_IMAGE_MODEL", "google/env-picture-model");
    await createImage({ prompt: "a ring on marble", shape: "square", model: NB3 });
    await createImage({ prompt: "a ring on marble", shape: "square" });
    expect(sent.map((s) => s.model)).toEqual([NB3, "google/env-picture-model"]);
    expect(defaultPictureModel()).toBe("google/env-picture-model");
  });
});

describe("pictureModelChoosable", () => {
  it("is true only when OpenRouter makes the pictures (no OpenAI key, a key for OpenRouter, not switched off)", () => {
    expect(pictureModelChoosable()).toBe(true);
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    expect(pictureModelChoosable()).toBe(false);
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENROUTER_ENABLED", "0");
    expect(pictureModelChoosable()).toBe(false);
    vi.stubEnv("OPENROUTER_ENABLED", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(pictureModelChoosable()).toBe(false);
  });
});

describe("the scan report's picture makers", () => {
  it("are read from stored JSON: odd entries, duplicates and bad prices are dropped", () => {
    const list = sanitizePictureMakers([
      { id: NB3, name: "Nano Banana 3", usd: 0.039, unit: "picture" },
      { id: NB3, name: "again", usd: 0.01 },
      { id: "no slash", name: "x", usd: 0.01 },
      { id: "a/b", name: "free?", usd: 0 },
      { id: "a/c", name: "  ", usd: 0.02 },
      null,
      "text",
    ]);
    expect(list).toEqual([
      { id: NB3, name: "Nano Banana 3", usd: 0.039 },
      { id: "a/c", name: "a/c", usd: 0.02 },
    ]);
    expect(sanitizePictureMakers(undefined)).toEqual([]);
    expect(sanitizePictureMakers({})).toEqual([]);
  });

  it("never put a maker dearer than the flat picture price on offer, and never more than four", () => {
    setPictureMakers(Array.from({ length: 8 }, (_, i) => ({ id: `g/m${i}`, name: `M${i}`, usd: 0.03 + i * 0.01 })));
    const list = pictureOptions();
    expect(list.length).toBeLessThanOrEqual(MAX_PICTURE_OPTIONS);
    expect(list.every((o) => o.usd <= RENDER_USD.image)).toBe(true);
    expect(list.map((o) => o.usd)).toEqual([...list.map((o) => o.usd)].sort((a, b) => a - b));
    expect(allowedPictureModel("g/m7")).toBeNull();
  });
});
