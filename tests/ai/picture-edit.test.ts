import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Editing a picture (the chat's edit_picture): the prompt says EDIT, not make; the shape follows the source; only makers that read a
// picture in are used for an edit; the exact Sorani words reach the model right-to-left.

vi.mock("@/lib/ai/screen", () => ({ ScreenBlocked: class extends Error {}, screenOrThrow: vi.fn(async () => undefined) }));

import { createImage } from "@/lib/ai/image";
import { DEFAULT_PICTURE_MODEL, resetOverlay, sanitizePictureMakers, setPictureMakers } from "@/lib/ai/overlay-state";
import { buildEditPrompt, cleanTexts, EDIT_RATIOS, isArabicScript, nearestRatio, openAiSizeOf } from "@/lib/ai/picture-edit";
import { allowedPictureModel, pictureOptions } from "@/lib/ai/picture-models";

const ERBIL = String.fromCharCode(0x647, 0x6d5, 0x648, 0x644, 0x6ce, 0x631); // a Sorani word

describe("buildEditPrompt", () => {
  it("is an edit: the first picture, only what is asked, everything else identical, and never the make wording", () => {
    const p = buildEditPrompt({ instruction: "change the background to white" });
    expect(p).toMatch(/^Edit the first attached picture; do not make a new one\./);
    expect(p).toContain("Change ONLY what is asked: change the background to white.");
    expect(p).toContain("Keep everything else identical");
    expect(p).not.toMatch(/Make one picture|Keep the product exactly/);
  });

  it("gives the exact words, right-to-left for the Arabic script, with the Sorani letters named", () => {
    const p = buildEditPrompt({ instruction: "translate the text to Kurdish", texts: [{ from: "Erbil", to: ERBIL }, { to: "x" }] });
    expect(p).toContain(`1. Replace "Erbil" with "${ERBIL}"`);
    expect(p).toContain('2. Write "x"');
    expect(p).toMatch(/right-to-left in the Arabic script/);
    expect(p).toContain(String.fromCharCode(0x695)); // r with a tail
    expect(p).toContain(String.fromCharCode(0x6b5)); // l with a cap
  });

  it("says nothing about direction for words in the Latin script, and mentions extra pictures as material only", () => {
    const p = buildEditPrompt({ instruction: "add the logo", texts: [{ to: "Sale" }], extra: 1 });
    expect(p).not.toMatch(/right-to-left/);
    expect(p).toMatch(/other picture is only material/);
    expect(buildEditPrompt({ instruction: "add the logos", extra: 2 })).toMatch(/The other pictures are only material/);
  });

  it("cleans the texts: empty ones dropped, whitespace collapsed, at most 12", () => {
    expect(cleanTexts([{ to: "  " }, { from: " a  b ", to: " c   d " }])).toEqual([{ from: "a b", to: "c d" }]);
    expect(cleanTexts(Array.from({ length: 30 }, (_, i) => ({ to: `t${i}` })))).toHaveLength(12);
    expect(cleanTexts(undefined)).toEqual([]);
  });

  it("knows the Arabic script", () => {
    expect(isArabicScript(ERBIL)).toBe(true);
    expect(isArabicScript("Erbil")).toBe(false);
  });
});

describe("the shape of an edit", () => {
  it("is the supported ratio nearest to the source's own proportions", () => {
    expect(nearestRatio(2000, 1000)).toBe("16:9");
    expect(nearestRatio(1000, 1000)).toBe("1:1");
    expect(nearestRatio(1200, 1500)).toBe("4:5");
    expect(nearestRatio(1000, 1500)).toBe("2:3");
    expect(nearestRatio(1500, 1000)).toBe("3:2");
    expect(nearestRatio(1080, 1920)).toBe("9:16");
    expect(nearestRatio(2100, 900)).toBe("21:9");
    expect(nearestRatio(0, 0)).toBe("1:1");
    for (const r of EDIT_RATIOS) {
      const [w, h] = r.split(":").map(Number);
      expect(nearestRatio(w * 100, h * 100)).toBe(r);
    }
  });

  it("maps a ratio to the OpenAI size of the same orientation", () => {
    expect(openAiSizeOf("16:9")).toBe("1536x1024");
    expect(openAiSizeOf("9:16")).toBe("1024x1536");
    expect(openAiSizeOf("1:1")).toBe("1024x1024");
    expect(openAiSizeOf("5:4")).toBe("1024x1024");
  });
});

describe("the picture makers for an edit", () => {
  const NB3 = "google/gemini-nano-banana-3";
  const TEXT_ONLY = "acme/draw-only";
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "or-test");
    vi.stubEnv("OPENROUTER_IMAGE_MODEL", "");
    resetOverlay();
    setPictureMakers([
      { id: NB3, name: "Nano Banana 3", usd: 0.039, edit: true },
      { id: TEXT_ONLY, name: "Draw only", usd: 0.03 },
    ]);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetOverlay();
  });

  it("are the ones the scan saw take a picture in, plus the default role", () => {
    expect(pictureOptions().map((o) => o.id)).toContain(TEXT_ONLY);
    expect(pictureOptions({ edit: true }).map((o) => o.id)).toEqual([NB3, DEFAULT_PICTURE_MODEL]);
    expect(allowedPictureModel(TEXT_ONLY)).toBe(TEXT_ONLY);
    expect(allowedPictureModel(TEXT_ONLY, true)).toBeNull();
    expect(allowedPictureModel(NB3, true)).toBe(NB3);
  });

  it("keep the stored flag only when it is exactly true", () => {
    expect(sanitizePictureMakers([{ id: "a/b", usd: 0.02, edit: true }, { id: "a/c", usd: 0.02, edit: "yes" }])).toEqual([
      { id: "a/b", name: "a/b", usd: 0.02, edit: true },
      { id: "a/c", name: "a/c", usd: 0.02 },
    ]);
  });

  it("reach the OpenRouter call as an edit: the prompt as given, the source first, the source's ratio, only an edit-capable model", async () => {
    const sent: { model: string; messages: { content: { type: string; text?: string; image_url?: { url: string } }[] }[]; image_config: { aspect_ratio: string } }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: { body: string }) => {
        sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ choices: [{ message: { images: [{ image_url: { url: `data:image/png;base64,${Buffer.from("png").toString("base64")}` } }] } }] }), { status: 200 });
      }),
    );
    const refs = [
      { bytes: Buffer.from("source"), mime: "image/jpeg" as const },
      { bytes: Buffer.from("logo"), mime: "image/png" as const },
    ];
    const prompt = buildEditPrompt({ instruction: "add the logo bottom right", extra: 1 });
    await createImage({ prompt, shape: "square", refs, edit: { ratio: "16:9" }, model: NB3 });
    await createImage({ prompt, shape: "square", refs, edit: { ratio: "3:4" }, model: TEXT_ONLY });
    expect(sent[0].model).toBe(NB3);
    expect(sent[0].image_config.aspect_ratio).toBe("16:9");
    const parts = sent[0].messages[0].content;
    expect(parts[0]).toEqual({ type: "text", text: prompt });
    expect(parts[1].image_url?.url).toContain(Buffer.from("source").toString("base64"));
    expect(parts[2].image_url?.url).toContain(Buffer.from("logo").toString("base64"));
    // A maker that cannot read a picture is never used for an edit: the default role is.
    expect(sent[1].model).toBe(DEFAULT_PICTURE_MODEL);
    expect(sent[1].image_config.aspect_ratio).toBe("3:4");
  });

  it("never edits without a picture to edit", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(createImage({ prompt: "p", shape: "square", edit: { ratio: "1:1" } })).rejects.toMatchObject({ kind: "failed" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
