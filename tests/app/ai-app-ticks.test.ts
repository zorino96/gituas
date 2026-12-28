import { describe, expect, it } from "vitest";

import { AI_APP_WORDS } from "@/lib/i18n/ai-app-words";
import { allTicked, connectedPlatforms, requestsFor, ruleRequest, ticksOf, usedAfterConnect } from "@/lib/workspace/ai-app";

const LANGS = ["ckb", "ar", "en"] as const;
const at = (s: number) => new Date(Date.UTC(2027, 0, 1, 0, 0, s));
const nothing = { connected: [], liveGrant: false, usedKey: false, toolRow: false, mcpRule: false, grants: [] };

describe("the three ticks", () => {
  it("start empty and fill one by one", () => {
    expect(ticksOf(nothing)).toEqual({ account: false, added: false, used: false });
    expect(ticksOf({ ...nothing, connected: ["WA"] }).account).toBe(true);
    expect(ticksOf({ ...nothing, liveGrant: true }).added).toBe(true);
    expect(ticksOf({ ...nothing, usedKey: true }).added).toBe(true);
    expect(allTicked(ticksOf({ ...nothing, connected: ["IG"], liveGrant: true, toolRow: true }))).toBe(true);
  });

  it("count a first request from a change made, a rule made there, or a use after the connect itself", () => {
    expect(ticksOf({ ...nothing, toolRow: true }).used).toBe(true);
    expect(ticksOf({ ...nothing, mcpRule: true }).used).toBe(true);
    expect(usedAfterConnect([{ createdAt: at(0), lastUsedAt: null }])).toBe(false);
    expect(usedAfterConnect([{ createdAt: at(0), lastUsedAt: at(120) }])).toBe(false);
    expect(usedAfterConnect([{ createdAt: at(0), lastUsedAt: at(121) }])).toBe(true);
    expect(ticksOf({ ...nothing, grants: [{ createdAt: at(0), lastUsedAt: at(600) }] }).used).toBe(true);
  });
});

describe("the six ready sentences", () => {
  const none = { facebook: false, instagram: false, tiktok: false, youtube: false, whatsapp: false };

  it("fit what is connected, in turn across the platforms", () => {
    expect(connectedPlatforms({ ...none, youtube: true, instagram: true, telegram: true })).toEqual(["IG", "TG", "YT"]);
    for (const lang of LANGS) {
      const all = AI_APP_WORDS[lang].requests;
      expect(requestsFor([], lang)).toEqual(all.none);
      expect(requestsFor(["TG"], lang)).toEqual(all.TG);
      expect(requestsFor(["IG", "WA"], lang)).toEqual([all.IG[0], all.WA[0], all.IG[1], all.WA[1], all.IG[2], all.WA[2]]);
      expect(requestsFor(["IG", "FB", "WA", "TG", "TT", "YT"], lang)).toHaveLength(6);
    }
  });

  it("suggest a rule only where rules act", () => {
    expect(ruleRequest(["TT", "WA"], "en")).toBe(AI_APP_WORDS.en.requests.WA[1]);
    expect(ruleRequest(["YT"], "en")).toBe(AI_APP_WORDS.en.requests.IG[1]);
  });
});

describe("the three languages", () => {
  const flat = (v: unknown): string[] => {
    if (typeof v === "string") return [v];
    if (typeof v === "function") return [(v as (...a: string[]) => string)("7", "9")];
    if (Array.isArray(v)) return v.flatMap(flat);
    return Object.values(v as object).flatMap(flat);
  };
  const keys = (v: object): string[] => Object.entries(v).flatMap(([k, x]) => (x && typeof x === "object" && !Array.isArray(x) ? keys(x).map((s) => `${k}.${s}`) : [k]));

  it("have the same keys and nothing empty", () => {
    for (const lang of LANGS) {
      expect(keys(AI_APP_WORDS[lang]), lang).toEqual(keys(AI_APP_WORDS.en));
      for (const s of flat(AI_APP_WORDS[lang])) expect(s.trim(), lang).not.toBe("");
      for (const list of Object.values(AI_APP_WORDS[lang].requests)) expect(list, lang).toHaveLength(6);
    }
  });

  it("keep Kurdish letters out of the Arabic, and long dashes out of all of them", () => {
    for (const s of flat(AI_APP_WORDS.ar)) expect(s).not.toMatch(/[کیەێۆڕڵڤپچژگ]/);
    for (const lang of LANGS) for (const s of flat(AI_APP_WORDS[lang])) expect(s, lang).not.toMatch(/[–—]/);
  });

  it("make no claim a reader could not hold us to", () => {
    for (const s of flat(AI_APP_WORDS.en)) expect(s).not.toMatch(/\b(first ever|only tool|cheapest|best tool|24\/7|unlimited rules)\b/i);
  });
});
