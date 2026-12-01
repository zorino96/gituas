import { describe, expect, it } from "vitest";

import { mcpWords } from "@/lib/i18n/mcp-words";

/** Every leaf of a dictionary as "group.key" → value (functions stay functions). */
function leaves(node: unknown, path = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (typeof node === "function" || typeof node === "string") {
    out.set(path, node);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) leaves(v, path ? `${path}.${k}` : k).forEach((x, key) => out.set(key, x));
  }
  return out;
}

// Same rules as tests/i18n/dictionaries.test.ts: Sorani-only letters must not appear in Arabic, Arabic script must not appear in English.
const KURDISH_ONLY = /[کیەێۆڕڵڤپچژگ]/;
const ARABIC_SCRIPT = /[؀-ۿ]/;

const ckb = leaves(mcpWords("ckb"));
const ar = leaves(mcpWords("ar"));
const en = leaves(mcpWords("en"));

describe("mcp words", () => {
  it("ckb, ar and en have identical key sets", () => {
    expect([...ar.keys()].sort()).toEqual([...ckb.keys()].sort());
    expect([...en.keys()].sort()).toEqual([...ckb.keys()].sort());
  });

  it("keeps the same kind of value (string or function) under every key", () => {
    for (const key of ckb.keys()) {
      const kind = (v: unknown) => (typeof v === "function" ? `fn:${(v as (...x: unknown[]) => unknown).length}` : typeof v);
      expect(kind(ar.get(key)), `ar.${key}`).toBe(kind(ckb.get(key)));
      expect(kind(en.get(key)), `en.${key}`).toBe(kind(ckb.get(key)));
    }
  });

  it("has no empty value and every function returns text", () => {
    for (const [name, d] of [["ckb", ckb], ["ar", ar], ["en", en]] as const) {
      for (const [key, v] of d) {
        const s = typeof v === "function" ? (v as (...x: unknown[]) => unknown)(2, 3) : v;
        expect(typeof s, `${name}.${key}`).toBe("string");
        expect((s as string).trim(), `${name}.${key} is empty`).not.toBe("");
      }
    }
  });

  it("leaves no Sorani-only letters in the Arabic", () => {
    for (const [key, v] of ar) {
      const s = typeof v === "function" ? (v as (...x: unknown[]) => unknown)(2, 3) : v;
      expect(KURDISH_ONLY.test(s as string), `ar.${key} has Kurdish letters`).toBe(false);
    }
  });

  it("leaves no Arabic-script text in the English", () => {
    for (const [key, v] of en) {
      const s = typeof v === "function" ? (v as (...x: unknown[]) => unknown)(2, 3) : v;
      expect(ARABIC_SCRIPT.test(s as string), `en.${key} has Arabic-script text`).toBe(false);
    }
  });

  it("states the privacy line with the AI-provider and disconnect facts in every language", () => {
    expect(mcpWords("en").privacy).toContain("sent to that AI provider");
    expect(mcpWords("en").privacy).toContain("disconnect it at any time in Settings");
    expect(mcpWords("ar").privacy).toContain("قطع الربط");
    expect(mcpWords("ckb").privacy).toContain("ببڕیتەوە");
  });

  it("keeps brand names as written", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      expect(mcpWords(lang).privacy).toContain("Gituas");
      expect(mcpWords(lang).privacy).toContain("ChatGPT");
    }
  });
});
