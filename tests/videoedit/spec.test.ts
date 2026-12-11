import { describe, expect, it } from "vitest";

import { clock, editCardLines, editDoesSomething, editFailCode, editProblem, EDIT_LIMITS, type EditArgs } from "@/lib/videoedit/spec";

const args = (over: Partial<EditArgs> = {}): EditArgs => ({ clips: [{ id: "a1" }], text: [], ...over });

describe("editDoesSomething", () => {
  it("is false for one whole video with nothing asked", () => {
    expect(editDoesSomething(args())).toBe(false);
    expect(editDoesSomething(args({ speed: 1 }))).toBe(false);
  });
  it("is true for each kind of edit", () => {
    expect(editDoesSomething(args({ clips: [{ id: "a1", to: 5 }] }))).toBe(true);
    expect(editDoesSomething(args({ clips: [{ id: "a1" }, { id: "a2" }] }))).toBe(true);
    expect(editDoesSomething(args({ shape: "vertical" }))).toBe(true);
    expect(editDoesSomething(args({ speed: 2 }))).toBe(true);
    expect(editDoesSomething(args({ mute: true }))).toBe(true);
    expect(editDoesSomething(args({ music: "lofi" }))).toBe(true);
    expect(editDoesSomething(args({ text: [{ text: "Hi", at: "top" }] }))).toBe(true);
    expect(editDoesSomething(args({ logo: "top-left" }))).toBe(true);
    expect(editDoesSomething(args({ subtitles: true }))).toBe(true);
  });
});

describe("editProblem", () => {
  it("passes a normal edit", () => {
    expect(editProblem(args({ clips: [{ id: "a1", from: 2, to: 9 }] }))).toBeNull();
  });
  it("names a piece that ends before it starts and a text that does", () => {
    expect(editProblem(args({ clips: [{ id: "a1", from: 9, to: 2 }] }))).toMatch(/ends before it starts/);
    expect(editProblem(args({ text: [{ text: "Hi", at: "top", from: 5, to: 5 }] }))).toMatch(/ends before it starts/);
  });
  it("holds the limits and says what to offer instead", () => {
    const many = Array.from({ length: EDIT_LIMITS.files + 1 }, (_, i) => ({ id: `a${i + 1}` }));
    expect(editProblem(args({ clips: many }))).toMatch(/Offer/);
    const pieces = Array.from({ length: EDIT_LIMITS.pieces + 1 }, () => ({ id: "a1" }));
    expect(editProblem(args({ clips: pieces }))).toMatch(/Offer/);
  });
});

describe("the card", () => {
  const files = { a1: "tour.mp4", a2: "logo.png" };
  const full = args({
    clips: [{ id: "a1", from: 5, to: 65 }],
    shape: "vertical",
    fit: "blur",
    speed: 1.5,
    music: "lofi",
    mute: true,
    text: [{ text: "Sale", at: "top", from: 0, to: 4 }],
    logo: "top-right",
    subtitles: true,
    translateTo: "ckb",
  });

  it("says every operation with its real value in English", () => {
    const text = editCardLines(full, "en", { files, logoFromBrand: true, subtitlesAllowed: true }).map((l) => `${l.label}: ${l.value}`).join("\n");
    expect(text).toContain("tour.mp4: 0:05 to 1:05");
    expect(text).toContain("Vertical 9:16, on a blurred background");
    expect(text).toContain("1.5x");
    expect(text).toContain("muted");
    expect(text).toContain("lo-fi");
    expect(text).toContain("Sale (0:00 to 0:04)");
    expect(text).toContain("your shop's logo, top right");
    expect(text).toContain("Sorani Kurdish");
    expect(text).toContain("free inside your plan");
  });

  it("is in Sorani and Arabic too, with no English left over", () => {
    for (const lang of ["ckb", "ar"] as const) {
      const lines = editCardLines(full, lang, { files, logoFromBrand: true, subtitlesAllowed: true });
      const text = lines.map((l) => `${l.label} ${l.value}`).join(" ");
      expect(text).not.toMatch(/Vertical|Subtitles|Speed|Logo|Music/);
      expect(lines.every((l) => l.label && l.value)).toBe(true);
    }
  });

  it("leaves subtitles off the card when the allowance cannot pay", () => {
    const text = editCardLines(full, "en", { files, logoFromBrand: true, subtitlesAllowed: false }).map((l) => l.label).join("|");
    expect(text).not.toContain("Subtitles");
  });

  it("names the attached picture used as the logo", () => {
    const l = editCardLines(args({ logo: "bottom-left", logoFile: "a2" }), "en", { files, logoFromBrand: false, subtitlesAllowed: true });
    expect(l.find((x) => x.label === "Logo")?.value).toBe("logo.png, bottom left");
  });
});

describe("small helpers", () => {
  it("writes a clock", () => {
    expect(clock(5)).toBe("0:05");
    expect(clock(83.4)).toBe("1:23");
    expect(clock(-3)).toBe("0:00");
  });
  it("only knows the failure codes the runner may send", () => {
    expect(editFailCode("toolong")).toBe("toolong");
    expect(editFailCode("something at /home/runner")).toBe("failed");
    expect(editFailCode(undefined)).toBe("failed");
  });
});

describe("the Arabic words", () => {
  it("use no letter that only Kurdish has", async () => {
    const { EDIT_NOTES, EDIT_WORDS } = await import("@/lib/videoedit/spec");
    const kurdishOnly = /[پچژگڤڕڵێۆە]/;
    const full = args({ clips: [{ id: "a1", from: 1, to: 2 }, { id: "a2" }], shape: "wide", fit: "crop", speed: 2, mute: true, music: "drive", text: [{ text: "x", at: "top", from: 1 }], logo: "top-left", subtitles: true, translateTo: "en" });
    const lines = editCardLines(full, "ar", { files: {}, logoFromBrand: true, subtitlesAllowed: true }).flatMap((l) => [l.label, l.value]);
    for (const t of [...lines, EDIT_NOTES.noLogo.ar, EDIT_NOTES.noSubtitles.ar, EDIT_WORDS.queued.ar, EDIT_WORDS.busy.ar]) expect(t).not.toMatch(kurdishOnly);
  });
});
