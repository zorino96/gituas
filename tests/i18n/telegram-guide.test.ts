import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { Lang } from "@/lib/i18n";
import { TELEGRAM_GUIDE_ORDER, stepsOf, telegramGuideWords } from "@/lib/i18n/telegram-guide";

const LANGS: Lang[] = ["en", "ckb", "ar"];

// Every string of the words, with its path, so a missing or empty one is named.
function leaves(v: unknown, path = ""): [string, string][] {
  if (typeof v === "string") return [[path, v]];
  if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, `${path}[${i}]`));
  if (v && typeof v === "object") {
    return Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k));
  }
  return [];
}

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

describe("the Telegram guide words", () => {
  it("have the same keys in every language, even the optional tip, warn and copy", () => {
    const keys = leaves(telegramGuideWords("en")).map(([p]) => p);
    for (const lang of LANGS) {
      expect(leaves(telegramGuideWords(lang)).map(([p]) => p), lang).toEqual(keys);
    }
  });

  it("have no empty text, no emoji and no TODO", () => {
    for (const lang of LANGS) {
      for (const [path, text] of leaves(telegramGuideWords(lang))) {
        expect(text.trim().length, `${lang}.${path}`).toBeGreaterThan(0);
        expect(EMOJI.test(text), `${lang}.${path} emoji`).toBe(false);
        expect(/TODO/i.test(text), `${lang}.${path} todo`).toBe(false);
      }
    }
  });

  it("order lists every part, each with at least 2 steps and short bodies", () => {
    for (const lang of LANGS) {
      const w = telegramGuideWords(lang);
      expect(Object.keys(w.parts).sort(), lang).toEqual([...TELEGRAM_GUIDE_ORDER].sort());
      for (const id of TELEGRAM_GUIDE_ORDER) {
        const steps = stepsOf(w, id);
        expect(steps.length, `${lang}.${id}`).toBeGreaterThanOrEqual(2);
        for (const s of steps) expect(s.body.length, `${lang}.${id}.${s.title}`).toBeLessThanOrEqual(400);
      }
    }
  });

  it("the owner alerts step is short, and joins only the test part while the flag is on", () => {
    for (const lang of LANGS) {
      const w = telegramGuideWords(lang);
      expect(w.ownerAlertsStep.body.length, lang).toBeLessThanOrEqual(400);
      expect(w.ownerAlertsStep.body, lang).toContain("Start");
      expect(stepsOf(w, "test"), lang).toBe(w.parts.test.steps);
      expect(stepsOf(w, "test", true), lang).toEqual([...w.parts.test.steps, w.ownerAlertsStep]);
      for (const id of TELEGRAM_GUIDE_ORDER.filter((x) => x !== "test")) expect(stepsOf(w, id, true), `${lang}.${id}`).toBe(w.parts[id].steps);
    }
  });

  it("the token example never looks like a real token", () => {
    for (const lang of LANGS) {
      for (const [path, text] of leaves(telegramGuideWords(lang))) {
        expect(/[A-Za-z0-9_-]{35,}/.test(text), `${lang}.${path}`).toBe(false);
        expect(/\d{8,}:[A-Za-z0-9_-]{10,}/.test(text), `${lang}.${path} token`).toBe(false);
      }
    }
  });

  it("the source has no backslash-u escapes", () => {
    const src = readFileSync("src/lib/i18n/telegram-guide.ts", "utf8");
    expect(src.includes("\\" + "u")).toBe(false);
  });

  it("falls back to Sorani for an unknown language", () => {
    expect(telegramGuideWords("xx" as Lang)).toBe(telegramGuideWords("ckb"));
  });
});
