import { describe, expect, it } from "vitest";

import { waIceBreakerAr, waIceBreakerCkb, waIceBreakerEn, waIceBreakerError } from "@/lib/whatsapp/ice-breaker-copy";
import { cleanIceBreakers, iceBreakersBody, readIceBreakers } from "@/lib/whatsapp/ice-breakers";

describe("cleanIceBreakers: prompts", () => {
  it("trims and drops blank prompts", () => {
    const r = cleanIceBreakers({ prompts: ["  Price?  ", "", "   ", "Delivery?"] });
    expect(r).toEqual({ ok: true, value: { prompts: ["Price?", "Delivery?"], commands: [] } });
  });

  it("allows up to 4 prompts and refuses a fifth", () => {
    expect(cleanIceBreakers({ prompts: ["a", "b", "c", "d"] })).toMatchObject({ ok: true });
    expect(cleanIceBreakers({ prompts: ["a", "b", "c", "d", "e"] })).toEqual({ ok: false, reason: "too_many_prompts" });
  });

  it("counts characters, not UTF-16 units: 80 letters pass, 81 do not", () => {
    const eighty = "ک".repeat(80);
    expect(cleanIceBreakers({ prompts: [eighty] })).toMatchObject({ ok: true });
    expect(cleanIceBreakers({ prompts: ["ک".repeat(81)] })).toEqual({ ok: false, reason: "prompt_too_long" });
    // An astral character is one character for WhatsApp, two UTF-16 units.
    expect(cleanIceBreakers({ prompts: ["𝒜".repeat(80)] })).toMatchObject({ ok: true });
  });

  it("refuses emoji in a prompt", () => {
    expect(cleanIceBreakers({ prompts: ["Price 💰"] })).toEqual({ ok: false, reason: "emoji" });
    expect(cleanIceBreakers({ prompts: ["👍"] })).toEqual({ ok: false, reason: "emoji" });
  });

  it("treats a missing or non-list prompts value as none", () => {
    expect(cleanIceBreakers({})).toEqual({ ok: true, value: { prompts: [], commands: [] } });
    expect(cleanIceBreakers({ prompts: "Price" })).toEqual({ ok: true, value: { prompts: [], commands: [] } });
  });
});

describe("cleanIceBreakers: commands", () => {
  it("drops the leading slash, lower-cases the name and trims the hint", () => {
    const r = cleanIceBreakers({ commands: [{ name: " /Price ", hint: " Ask the price " }] });
    expect(r).toEqual({ ok: true, value: { prompts: [], commands: [{ name: "price", hint: "Ask the price" }] } });
  });

  it("skips a completely empty row", () => {
    expect(cleanIceBreakers({ commands: [{ name: "", hint: "" }, { name: "delivery", hint: "Delivery days" }] })).toMatchObject({
      ok: true,
      value: { commands: [{ name: "delivery", hint: "Delivery days" }] },
    });
  });

  it("refuses a name that is empty, has a space, a dash, Kurdish letters or is over 32 characters", () => {
    for (const name of ["x y", "a-b", "ئەمانە", "a".repeat(33), "/"]) {
      expect(cleanIceBreakers({ commands: [{ name, hint: "h" }] })).toEqual({ ok: false, reason: "bad_command_name" });
    }
    expect(cleanIceBreakers({ commands: [{ name: "a".repeat(32), hint: "h" }] })).toMatchObject({ ok: true });
  });

  it("refuses a name with no hint, a hint over 256 characters, and emoji in the hint", () => {
    expect(cleanIceBreakers({ commands: [{ name: "price", hint: "  " }] })).toEqual({ ok: false, reason: "command_hint_empty" });
    expect(cleanIceBreakers({ commands: [{ name: "price", hint: "x".repeat(257) }] })).toEqual({ ok: false, reason: "command_hint_too_long" });
    expect(cleanIceBreakers({ commands: [{ name: "price", hint: "Prices 🔥" }] })).toEqual({ ok: false, reason: "emoji" });
  });

  it("refuses the same name twice, even with a slash or capitals", () => {
    expect(cleanIceBreakers({ commands: [{ name: "price", hint: "a" }, { name: "/PRICE", hint: "b" }] })).toEqual({ ok: false, reason: "duplicate_command" });
  });

  it("allows 30 commands and refuses 31", () => {
    const thirty = Array.from({ length: 30 }, (_, i) => ({ name: `c${i}`, hint: "h" }));
    expect(cleanIceBreakers({ commands: thirty })).toMatchObject({ ok: true });
    expect(cleanIceBreakers({ commands: [...thirty, { name: "c30", hint: "h" }] })).toEqual({ ok: false, reason: "too_many_commands" });
  });
});

describe("iceBreakersBody and readIceBreakers", () => {
  it("maps the app shape to the doc's request body", () => {
    expect(iceBreakersBody({ prompts: ["Price?"], commands: [{ name: "price", hint: "Ask the price" }] })).toEqual({
      prompts: ["Price?"],
      commands: [{ command_name: "price", command_description: "Ask the price" }],
    });
    expect(iceBreakersBody({ prompts: [], commands: [] })).toEqual({ prompts: [], commands: [] });
  });

  it("reads what Meta returns and ignores malformed parts", () => {
    const raw = {
      prompts: ["Price?", 5, "  ", "Delivery?"],
      commands: [{ command_name: "price", command_description: "Ask the price" }, { command_description: "no name" }, "x"],
    };
    expect(readIceBreakers(raw)).toEqual({
      prompts: ["Price?", "Delivery?"],
      commands: [{ name: "price", hint: "Ask the price" }],
    });
    expect(readIceBreakers(undefined)).toEqual({ prompts: [], commands: [] });
  });
});

describe("copy", () => {
  it("has the same keys in ckb, ar and en", () => {
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(waIceBreakerAr)).toEqual(keys(waIceBreakerCkb));
    expect(keys(waIceBreakerEn)).toEqual(keys(waIceBreakerCkb));
    expect(keys(waIceBreakerAr.reasons)).toEqual(keys(waIceBreakerCkb.reasons));
    expect(keys(waIceBreakerEn.reasons)).toEqual(keys(waIceBreakerCkb.reasons));
  });

  it("turns a refusal into its own sentence and appends WhatsApp's detail on a failure", () => {
    expect(waIceBreakerError({ reason: "too_many_prompts" }, waIceBreakerEn)).toBe(waIceBreakerEn.reasons.too_many_prompts);
    expect(waIceBreakerError({ reason: "failed", error: "400 100 bad" }, waIceBreakerEn)).toBe(`${waIceBreakerEn.reasons.failed} (400 100 bad)`);
    expect(waIceBreakerError({ reason: "unknown_thing" }, waIceBreakerEn)).toBe(waIceBreakerEn.reasons.failed);
  });
});
