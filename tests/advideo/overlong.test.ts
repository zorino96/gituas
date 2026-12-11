import { describe, expect, it, vi } from "vitest";

// A story whose spoken lines run over the word budget still becomes a video: one cheap pass shortens only the lines, a script a
// little over (25 %) is made as it is, and only one far over goes back to the director. The ending is never dropped; ads are unchanged.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn(), writesSorani: () => false }));
vi.mock("@/lib/ai/proofread", () => ({ polishAdRaw: vi.fn(async (raw: unknown) => raw) }));

import type { AdBrief } from "@/lib/advideo/brief";
import { normalizeSpec, STORY_OVER_TOLERANCE, type NormalizeOptions } from "@/lib/advideo/spec";
import { directorSystem, writeAdSpec, type DirectorCall } from "@/lib/advideo/write";

const WORDS = ["the", "night", "was", "long", "and", "quiet", "street", "shadow"];
const say = (n: number) => Array.from({ length: n }, (_, i) => WORDS[i % WORDS.length]).join(" ");
const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
const total = (scenes: { voice: string }[]) => scenes.reduce((n, s) => n + count(s.voice), 0);

const brief: AdBrief = {
  name: "The Secret File", tagline: null, deliveryNote: null, deliveryLine: null, primary: "#0B2545", accent: "#E0A526", logoUrl: null,
  handle: "@thesecretfile26", phone: null, product: null, catalog: [], photos: [], refPhotos: 0, refIndices: [], clips: [],
};
const beat = (type: string, voice: string, text = "The empty house") => ({ type, text, voice });
/** hook + 6 beats + cta; `each` words per line (the closing invitation is always the recognisable sentence). */
const storyOf = (each: number) => ({
  look: { palette: "midnight", motion: "calm" },
  scenes: [beat("hook", say(each), "The Locked Room"), ...Array.from({ length: 6 }, (_, i) => beat("story", say(each), `Part ${i + 1}`)), beat("cta", "Follow for more and tell us what you think", "Follow us")],
  caption: "The Locked Room\n#mystery",
});
const input = { tier: "LITE" as const, brief, topic: "A locked room mystery", lang: "en" as const, kind: "story" as const, mode: "classic" as const, channel: { about: "English mystery stories" } };

const isShorten = (c: { system: string }) => /shorten the narration/i.test(c.system);
/** A shortener that cuts every line to at most `to` words (the closing invitation is kept whole). */
const cutTo = (to: number) => (user: string) => {
  const lines = (JSON.parse(user.slice(user.indexOf("{"))) as { lines: { n: number; scene: string; voice: string }[] }).lines;
  return { lines: lines.map((l) => ({ n: l.n, voice: l.scene === "cta" ? l.voice : l.voice.split(" ").slice(0, to).join(" ") })) };
};

describe("a story that is over its words", () => {
  it("is shortened by one cheap pass and made, with every beat and the ending kept", async () => {
    // 7 lines of 24 words + the closing line (9) = 177 words against 165.
    const raw = storyOf(24);
    expect(total(raw.scenes)).toBeGreaterThan(165);
    const call = vi.fn<DirectorCall>(async (c) => (isShorten(c) ? { data: cutTo(20)(c.user), model: "s" } : { data: raw, model: "m" }));
    const w = await writeAdSpec({ ...input, call });
    expect(w.fallback).toBe(false);
    expect(call).toHaveBeenCalledTimes(2);
    expect(total(w.spec.scenes)).toBeLessThanOrEqual(165);
    expect(w.spec.scenes).toHaveLength(8);
    const last = w.spec.scenes[w.spec.scenes.length - 1];
    expect(last.type).toBe("cta");
    expect(last.voice).toBe("Follow for more and tell us what you think");
    expect(w.spec.scenes[0].type).toBe("hook");
  });

  it("is made as it is, a little longer, when the shortening pass fails and it is within 25 % over", async () => {
    const raw = storyOf(24);
    const call = vi.fn<DirectorCall>(async (c) => {
      if (isShorten(c)) throw new Error("down");
      return { data: raw, model: "m" };
    });
    const w = await writeAdSpec({ ...input, call });
    expect(call).toHaveBeenCalledTimes(2);
    expect(total(w.spec.scenes)).toBe(total(raw.scenes));
    expect(w.spec.scenes).toHaveLength(8);
    expect(w.spec.scenes[7].type).toBe("cta");
  });

  it("keeps a line the shortener made longer or broke (a digit in the spoken line) as the director wrote it, and is still made within 25 %", async () => {
    const raw = storyOf(24);
    const call = vi.fn<DirectorCall>(async (c) =>
      isShorten(c) ? { data: { lines: Array.from({ length: 8 }, (_, i) => ({ n: i + 1, voice: "It was 1922" })) }, model: "s" } : { data: raw, model: "m" },
    );
    const w = await writeAdSpec({ ...input, call });
    expect(total(w.spec.scenes)).toBe(total(raw.scenes));
    expect(w.spec.scenes.every((s) => !/\d/.test(s.voice))).toBe(true);
  });

  it("is shortened even when it is far over, and not sent back to the director", async () => {
    // 7 lines of 30 words + 9 = 219; with a hard 3x ceiling of 495 this is repairable but over the 206 that is allowed as it is.
    const raw = storyOf(30);
    expect(total(raw.scenes)).toBeGreaterThan(Math.floor(165 * STORY_OVER_TOLERANCE));
    const call = vi.fn<DirectorCall>(async (c) => (isShorten(c) ? { data: cutTo(18)(c.user), model: "s" } : { data: raw, model: "m" }));
    const w = await writeAdSpec({ ...input, call });
    expect(call).toHaveBeenCalledTimes(2);
    expect(total(w.spec.scenes)).toBeLessThanOrEqual(165);
  });

  it("goes back to the director, told the word count, when the shortening leaves it more than 25 % over; then it fails as before", async () => {
    const raw = storyOf(30);
    const call = vi.fn<DirectorCall>(async (c) => (isShorten(c) ? { data: { lines: [] }, model: "s" } : { data: raw, model: "m" }));
    await expect(writeAdSpec({ ...input, call })).rejects.toThrow(/story could not be written.*total 219 words.*at most 165/);
    const directorCalls = call.mock.calls.filter(([c]) => !isShorten(c));
    expect(directorCalls).toHaveLength(2);
    expect(directorCalls[1][0].user).toContain("most important facts");
  });

  it("is still refused by normalizeSpec by default (no slack), and accepted with the writer's slack", () => {
    const o: NormalizeOptions = { photos: 0, clips: 0, hasTopic: true, maxScenes: 10, lang: "en", kind: "story" };
    const raw = storyOf(24);
    const strict = normalizeSpec(raw, o);
    expect(strict.ok).toBe(false);
    expect(normalizeSpec(raw, { ...o, wordSlack: STORY_OVER_TOLERANCE }).ok).toBe(true);
    expect(normalizeSpec(storyOf(80), { ...o, wordSlack: STORY_OVER_TOLERANCE }).ok).toBe(false);
  });

  it("asks a documented story for the most important facts only, and leaves the classic prompt as it was", () => {
    expect(directorSystem("LITE", "en", "story", "real")).toMatch(/pick the 3 to 5 most important facts/);
    expect(directorSystem("LITE", "ckb", "story", "real")).toMatch(/hard limit/);
    expect(directorSystem("LITE", "en", "story", "classic")).not.toMatch(/most important facts/);
  });
});

describe("an ad is unchanged", () => {
  const adBeat = (type: string, voice: string) => ({ type, text: "Our bags", voice });
  it("still drops scenes from the back to fit its words, with no shortening pass", async () => {
    const raw = { scenes: [adBeat("hook", say(14)), adBeat("value", say(14)), adBeat("value", say(14)), adBeat("value", say(14)), adBeat("value", say(14)), adBeat("value", say(14)), adBeat("cta", say(10))], caption: "Our new bags\n#shop" };
    const call = vi.fn<DirectorCall>(async () => ({ data: raw, model: "m" }));
    const w = await writeAdSpec({ tier: "LITE", brief, topic: null, lang: "en", call });
    expect(w.fallback).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
    expect(total(w.spec.scenes)).toBeLessThanOrEqual(80);
    expect(w.spec.scenes[w.spec.scenes.length - 1].type).toBe("cta");
  });
});
