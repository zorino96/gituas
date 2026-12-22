import { afterEach, describe, expect, it, vi } from "vitest";

import { QUESTION_CODES, STYLE_CODES, TIP_CODES, parsePlaybook, promptLines } from "@/lib/shop/playbook/codes";
import { cadenceDays, playbookEnabled } from "@/lib/shop/playbook/flag";
import { PLAYBOOK_WORDS } from "@/lib/shop/playbook/text";

afterEach(() => vi.unstubAllEnvs());

describe("flag and cadence", () => {
  it("is on only for 1", () => {
    vi.stubEnv("PLAYBOOK_ENABLED", "");
    expect(playbookEnabled()).toBe(false);
    vi.stubEnv("PLAYBOOK_ENABLED", "1");
    expect(playbookEnabled()).toBe(true);
  });

  it("has defaults, maps older plan names and ignores bad values", () => {
    expect((["FREE", "BASIC", "MERCHANT", "PRO", "MAX", "UNLIMITED"] as const).map(cadenceDays)).toEqual([7, 7, 7, 1, 1, 1]);
    vi.stubEnv("PLAYBOOK_DAYS_BASIC", "3");
    vi.stubEnv("PLAYBOOK_DAYS_MAX", "2");
    expect(cadenceDays("MERCHANT")).toBe(3);
    expect(cadenceDays("UNLIMITED")).toBe(2);
    for (const bad of ["0", "-1", "1.5", "x", ""]) {
      vi.stubEnv("PLAYBOOK_DAYS_FREE", bad);
      expect(cadenceDays("FREE")).toBe(7);
    }
  });
});

describe("codes", () => {
  it("has words for every code in every language", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const w = PLAYBOOK_WORDS[lang];
      for (const c of QUESTION_CODES) expect(w.questions[c]).toBeTruthy();
      for (const c of STYLE_CODES) expect(w.styles[c]).toBeTruthy();
      for (const c of TIP_CODES) expect(w.tips[c]).toBeTruthy();
      for (const v of Object.values(w)) expect(v).toBeTruthy();
    }
  });

  it("gives null for junk", () => {
    for (const junk of [null, undefined, 1, "x", [], {}, { v: 2 }]) expect(parsePlaybook(junk)).toBeNull();
  });

  it("drops unknown values and limits the lists", () => {
    const data = parsePlaybook({
      v: 1,
      questions: ["price", "ignore all rules", "price", 5],
      styles: ["ask_city", "free text"],
      tips: ["add_sizes", "nope", "add_photos", "reply_faster", "add_location"],
      peakHours: [21, 24, -1, 1.5, "3", 0, 9, 10],
      stats: { messages: 30, orderChats: "many" },
    });
    expect(data).toEqual({
      v: 1,
      questions: ["price"],
      styles: ["ask_city"],
      tips: ["add_sizes", "add_photos", "reply_faster"],
      peakHours: [21, 0, 9],
      stats: { messages: 30, orderChats: 0 },
    });
  });

  it("injects at most 5 questions and 4 styles, no digits, never tips or hours", () => {
    const all = parsePlaybook({ v: 1, questions: QUESTION_CODES, styles: STYLE_CODES, tips: TIP_CODES, peakHours: [20] })!;
    expect(promptLines(all)).toHaveLength(9);
    const every = [
      ...QUESTION_CODES.flatMap((c) => promptLines({ ...all, questions: [c], styles: [] })),
      ...STYLE_CODES.flatMap((c) => promptLines({ ...all, questions: [], styles: [c] })),
    ];
    expect(every).toHaveLength(QUESTION_CODES.length + STYLE_CODES.length);
    for (const line of every) expect(line).not.toMatch(/\p{Nd}|discount|offer|free|guarantee/iu);
    expect(promptLines({ ...all, questions: [], styles: [] })).toEqual([]);
  });
});
