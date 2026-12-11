import { beforeEach, describe, expect, it, vi } from "vitest";

// A story told FROM THE OWNER'S OWN TEXT (news reports he pasted, a long brief): the text is the source of truth, so no Wikipedia lookup is made, the
// writer is told so, only what the text says may be used (a fact that is not in it is sent back), the card and the caption say the source is his text.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn(), writesSorani: () => false }));
vi.mock("@/lib/ai/proofread", () => ({ polishAdRaw: vi.fn(async (raw: unknown) => raw) }));

import type { AdBrief } from "@/lib/advideo/brief";
import { storyCaption } from "@/lib/advideo/credits";
import { latinShare, namesCheckable, OWNER_TEXT_MAX, ownerFactsOf, ownerSubject, ownerTextName } from "@/lib/advideo/owner-source";
import { unsourcedFacts } from "@/lib/advideo/subject";
import { directorSystem, writeAdSpec, type DirectorCall } from "@/lib/advideo/write";
import { subjectViewOf } from "@/app/app/video/story-form";

const channel: AdBrief = {
  name: "The News Desk", tagline: null, deliveryNote: null, deliveryLine: null, primary: "#0B2545", accent: "#E0A526", logoUrl: null, handle: null, phone: null,
  product: null, catalog: [], photos: [], refPhotos: 0, refIndices: [], clips: [],
};

/** Three paragraphs of pasted news: long enough to be facts and not a wish. */
const NEWS = [
  "Germany voted on Sunday in a federal election. The conservative CDU/CSU alliance led by Friedrich Merz finished first with 28.5 percent of the vote, according to preliminary results published by the election authority in Berlin.",
  "The far-right AfD doubled its result and came second with 20.8 percent, its best result since the party was founded. The SPD of Chancellor Olaf Scholz fell to 16.4 percent, its worst result in a federal election in modern history.",
  "Turnout was 82.5 percent, the highest since reunification in 1990. Merz said on election night that he wants to form a government quickly. The Greens and the Left party also won seats in the Bundestag, while the liberal FDP missed the five percent threshold.",
  "Coalition talks are expected to start this week. Observers in Berlin say a coalition between the CDU/CSU and the SPD is the most likely outcome.",
].join("\n\n");

const beat = (type: string, over: Record<string, unknown> = {}) => ({ type, text: "The vote", voice: "The conservatives came first in the vote", facts: [], ...over });
const script = (facts: Record<number, string[]> = {}, over: Record<string, unknown> = {}) => ({
  look: { palette: "midnight", motion: "calm" },
  scenes: [
    beat("hook", { text: "Germany votes", voice: "Germany chose a new parliament and the conservatives came first", queries: ["Bundestag"], visual: "parliament", facts: facts[0] ?? [] }),
    beat("story", { text: "The winner", voice: "The alliance led by Friedrich Merz won more than a quarter of the votes", queries: ["Berlin"], facts: facts[1] ?? ["Friedrich Merz", "28.5"] }),
    beat("story", { text: "The far right", voice: "The AfD doubled its result and came second", queries: ["AfD"], facts: facts[2] ?? ["AfD", "20.8"] }),
    beat("story", { text: "The turnout", voice: "Turnout reached the highest level since reunification", queries: ["Berlin election"], facts: facts[3] ?? ["1990"] }),
    beat("story", { text: "What next", voice: "Coalition talks are expected to start this week", queries: ["Berlin talks"], facts: facts[4] ?? [] }),
    beat("cta", { text: "Follow for more", voice: "Follow the page and tell us what you think in the comments", facts: [] }),
  ],
  caption: "Germany's election in one minute.\n#germany #election",
  ...over,
});

const input = { tier: "LITE" as const, brief: channel, topic: NEWS, lang: "en" as const, kind: "story" as const, mode: "real" as const, literal: true, ownText: true };

describe("ownerFactsOf: when the owner's idea is facts and not a wish", () => {
  it("takes pasted reports and leaves a wish, a topic and a named case alone", () => {
    expect(ownerFactsOf(NEWS)).toContain("Friedrich Merz");
    expect(ownerFactsOf("a historical crime mystery")).toBeNull();
    expect(ownerFactsOf("the Hinterkaifeck murders, 1922")).toBeNull();
    expect(ownerFactsOf("")).toBeNull();
    expect(ownerFactsOf(null)).toBeNull();
    // Long but empty of words (a wall of punctuation) is not facts.
    expect(ownerFactsOf("-".repeat(800))).toBeNull();
  });

  it("works in Arabic letters too, drops the reviewer's hint line and keeps at most the cap", () => {
    const sorani = Array.from({ length: 40 }, (_, i) => `ئەنجامەکانی هەڵبژاردن ${i} ڕێژەی بەشداریکردن بەرز بوو`).join(". ");
    expect(ownerFactsOf(sorani)).not.toBeNull();
    expect(ownerFactsOf(`${NEWS}\nSuggested case: Some Case`)).not.toContain("Suggested case");
    expect(Array.from(ownerFactsOf(NEWS.repeat(20)) ?? "").length).toBe(OWNER_TEXT_MAX);
  });
});

describe("ownerSubject: the text is the source", () => {
  it("holds the text itself, no article link, flagged ownText, named by its first line", () => {
    const s = ownerSubject(NEWS);
    expect(s.ownText).toBe(true);
    expect(s.source?.extract).toContain("Friedrich Merz");
    expect(s.source?.url).toBe("");
    expect(s.wiki).toBe("");
    expect(s.url).toBe("");
    expect(s.chosen).toBe(false);
    expect(s).not.toHaveProperty("fromMemory");
    expect(s.name).toBe(ownerTextName(NEWS));
    expect(s.name.startsWith("Germany voted on Sunday")).toBe(true);
    expect(Array.from(s.name).length).toBeLessThanOrEqual(80);
    // News about living people is flagged recent: no one is accused by name, and the story waits for the owner.
    expect(s.recent).toBe(true);
  });
});

describe("writing a story from the owner's own text", () => {
  const subjectOf = vi.fn();
  beforeEach(() => subjectOf.mockReset());

  it("never looks anything up on Wikipedia, and gives the writer the owner's text as story_source, once", async () => {
    const seen: { system: string; user: string }[] = [];
    const call: DirectorCall = async (c) => {
      seen.push({ system: c.system, user: c.user });
      return { data: script(), model: "m" };
    };
    const w = await writeAdSpec({ ...input, subjectOf, call });
    expect(subjectOf).not.toHaveBeenCalled();
    expect(w.fallback).toBe(false);
    const facts = JSON.parse(seen[0].user.slice(seen[0].user.indexOf("{"), seen[0].user.indexOf("\n}") + 2));
    expect(facts.story_source.extract).toContain("CDU/CSU alliance led by Friedrich Merz");
    expect(facts.story_request).toBeNull();
    expect(seen[0].user).toContain("story_source is the owner's own text");
    expect(seen[0].user).not.toContain("The case to tell is");
    expect(seen[0].system).toBe(directorSystem("LITE", "en", "story", "real", true, true));
    expect(seen[0].system).toContain("the owner's own text, not a Wikipedia article");
    // The usual documented story's prompt is untouched.
    expect(directorSystem("LITE", "en", "story", "real", true)).not.toContain("the owner's own text, not a Wikipedia article");
  });

  it("keeps the subject as the owner's text: flagged, no Wikipedia link, not told from memory", async () => {
    const w = await writeAdSpec({ ...input, subjectOf, call: async () => ({ data: script(), model: "m" }) });
    const subject = w.spec.subject!;
    expect(subject).toMatchObject({ kind: "real", ownText: true });
    expect(subject.name.startsWith("Germany voted on Sunday")).toBe(true);
    expect(subject).not.toHaveProperty("wiki");
    expect(subject).not.toHaveProperty("url");
    expect(subject).not.toHaveProperty("fromMemory");
    // The Video screen and the chat card read it as the owner's text (no article link, no "told from memory" note).
    expect(subjectViewOf(w.spec)).toMatchObject({ subject: subject.name, subjectUrl: null, fromMemory: false, ownText: true });
  });

  it("allows what the text says, even word for word, and does not send it back", async () => {
    const call = vi.fn<DirectorCall>(async () => ({
      data: script({}, { scenes: script().scenes.map((s, i) => (i === 1 ? { ...s, voice: "The Greens and the Left party also won seats in the Bundestag while the liberal FDP missed the threshold" } : s)) }),
      model: "m",
    }));
    const w = await writeAdSpec({ ...input, subjectOf, call });
    expect(call).toHaveBeenCalledTimes(1);
    expect(w.spec.scenes[1].voice).toContain("Greens and the Left party also won seats in the Bundestag");
  });

  it("sends a number or a name that the text does not hold back to the writer, and never ships it", async () => {
    const wrong = script({ 1: ["Friedrich Merz", "31.2"], 2: ["Angela Hoffmann"] });
    const call = vi.fn<DirectorCall>().mockResolvedValueOnce({ data: wrong, model: "m" }).mockResolvedValueOnce({ data: script(), model: "m" });
    const w = await writeAdSpec({ ...input, subjectOf, call });
    expect(call).toHaveBeenCalledTimes(2);
    const told = String(call.mock.calls[1][0].user);
    expect(told).toContain("numbers that story_source does not give (31, 2)");
    expect(told).toContain("name people or places that story_source does not give (Angela, Hoffmann)");
    expect(w.fallback).toBe(false);
    const again = vi.fn<DirectorCall>(async () => ({ data: wrong, model: "m" }));
    await expect(writeAdSpec({ ...input, subjectOf, call: again })).rejects.toThrow(/could not be written: /);
  });

  it("asks the writer to use the owner's own pictures first when there are some", async () => {
    const seen: string[] = [];
    await writeAdSpec({ ...input, ownerPictures: 2, subjectOf, call: async (c) => (seen.push(c.user), { data: script(), model: "m" }) });
    expect(seen[0]).toContain("2 of the pictures in photos_available");
    expect(seen[0]).toContain("use them FIRST");
    const none: string[] = [];
    await writeAdSpec({ ...input, subjectOf, call: async (c) => (none.push(c.user), { data: script(), model: "m" }) });
    expect(none[0]).not.toContain("use them FIRST");
  });
});

describe("an owner's text in Arabic letters: only its numbers can be compared", () => {
  const SORANI = "ئەنجامی هەڵبژاردنی ئەڵمانیا: هاوپەیمانی CDU لە ٢٨.٥ لە سەد دەنگی بەدەست هێنا و ڕێژەی بەشداریکردن ٨٢.٥ لە سەد بوو.";

  it("knows which texts have Latin names to compare with", () => {
    expect(latinShare(NEWS)).toBeGreaterThan(0.9);
    expect(namesCheckable(NEWS)).toBe(true);
    expect(namesCheckable(SORANI)).toBe(false);
    expect(namesCheckable("")).toBe(false);
  });

  it("still flags a number the text does not give, but not a Latin name the writer lists for an Arabic-letter text", () => {
    const base = { shown: ["٢٨.٥"], told: [], lang: "ckb" as const };
    expect(unsourcedFacts(SORANI, { ...base, facts: ["Merz", "28.5"] })).toHaveLength(1);
    expect(unsourcedFacts(SORANI, { ...base, facts: ["Merz", "28.5"], names: false })).toEqual([]);
    expect(unsourcedFacts(SORANI, { ...base, facts: ["Merz", "99"], names: false })).toHaveLength(1);
    expect(unsourcedFacts(SORANI, { shown: ["١٩٩٠"], told: [], lang: "ckb", names: false })).toHaveLength(1);
  });
});

describe("the caption says the source is the owner's own text", () => {
  it("adds one line, in each language, by code", () => {
    expect(storyCaption({ caption: "A teaser.\n#news", lang: "en", ownText: true })).toBe("A teaser.\n\nSource: the page's own text.\n\n#news");
    expect(storyCaption({ caption: "A teaser.\n#news", lang: "ar", ownText: true })).toContain("المصدر: نص الصفحة نفسها.");
    expect(storyCaption({ caption: "A teaser.\n#news", lang: "ckb", ownText: true })).toContain("سەرچاوە: دەقی خودی پەیجەکە.");
    // Nothing is added for a story that was not told from the owner's text.
    expect(storyCaption({ caption: "A teaser.\n#news", lang: "en" })).toBe("A teaser.\n#news");
  });
});
