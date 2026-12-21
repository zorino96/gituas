// TP24: owner rules (automatic replies on keywords) can name Telegram. Telegram has private chats only, so the channel is dm.
// Everything that was accepted before must still be accepted, word for word, and a rule saved before keeps its hash.
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { RULE_READ_TOOLS } from "@/lib/chat/tools/reads-rules";
import { RULE_WRITE_TOOLS } from "@/lib/chat/tools/writes-rules";
import { pickRule, type PickInput, type RuleRecord } from "@/lib/shop/rules/engine";
import { lintRule } from "@/lib/shop/rules/lint";
import { matchTrigger, prepareText } from "@/lib/shop/rules/match";
import { isStopRequest } from "@/lib/shop/rules/optout";
import { previewRule } from "@/lib/shop/rules/preview";
import { lintText, ruleSentence } from "@/lib/shop/rules/render";
import { parseRuleSpec, platformsFor, RuleSpec, specHash } from "@/lib/shop/rules/spec";
import { PLATFORMS } from "@/lib/shop/rules/types";

const GOOD = [{ text: "price", match: true }, { text: "hello there", match: false }];

function raw(platforms: string[], channel: "comment" | "dm" = "dm", over: Record<string, unknown> = {}) {
  return {
    v: 1,
    name: "price",
    trigger: { channel, platforms, keywords: { any: ["price"] } },
    actions: [{ do: "reply", texts: { default: "Rates are listed on our channel." } }],
    examples: GOOD,
    ...over,
  };
}
const spec = (platforms: string[], channel: "comment" | "dm" = "dm", over: Record<string, unknown> = {}) => RuleSpec.parse(raw(platforms, channel, over));

const input = (over: Partial<PickInput> = {}): PickInput => ({
  channel: "dm", platform: "TELEGRAM", text: "what is the price?", viaVoice: false, c: { type: "QUESTION", intent: "price", language: "en", confidence: 0.9 },
  canPrivateReply: true, privateReplyUsed: false, limited: false, hasProductCard: false, orderInProgress: false, usage: {}, senderRepliesLastHour: 0, ...over,
});
const record = (s: ReturnType<typeof spec>): RuleRecord => ({ id: "r1", version: 1, priority: 100, createdAt: new Date(2026, 0, 1), spec: s });

describe("the rule language names Telegram", () => {
  it("PLATFORMS ends with TELEGRAM, so every rule saved before keeps its platform order and its hash", () => {
    expect(PLATFORMS).toEqual(["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP", "TELEGRAM"]);
    const old = spec(["WHATSAPP", "META_FACEBOOK"]);
    expect(specHash(old)).toBe(specHash(spec(["META_FACEBOOK", "WHATSAPP"])));
    // The hash of a rule that never heard of Telegram, pinned from before this task.
    expect(specHash(spec(["META_FACEBOOK", "META_INSTAGRAM"], "comment"))).toBe("4af87cc7401ba6ff765ecf18ccb0dd19f7e619471b2aa224035c883a60904f6f");
  });

  it("accepts a dm rule for Telegram, alone or with the other platforms", () => {
    for (const platforms of [["TELEGRAM"], ["WHATSAPP", "TELEGRAM"], ["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP", "TELEGRAM"]]) {
      expect(parseRuleSpec(raw(platforms)).ok, platforms.join()).toBe(true);
    }
  });

  it("refuses a comment rule for Telegram, in words", () => {
    for (const platforms of [["TELEGRAM"], ["META_FACEBOOK", "TELEGRAM"]]) {
      const r = parseRuleSpec(raw(platforms, "comment"));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.issues.join(" ")).toMatch(/Telegram has no comments: use channel dm/);
    }
    const wa = parseRuleSpec(raw(["WHATSAPP"], "comment"));
    expect(wa.ok).toBe(false);
    if (!wa.ok) expect(wa.issues.join(" ")).toMatch(/WhatsApp has no comments: use channel dm/);
  });

  it("every old input is still valid exactly as before: the same platforms, the same limit of three", () => {
    for (const platforms of [["META_FACEBOOK"], ["META_INSTAGRAM"], ["WHATSAPP"], ["META_FACEBOOK", "META_INSTAGRAM"], ["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP"]]) {
      expect(parseRuleSpec(raw(platforms, platforms.includes("WHATSAPP") ? "dm" : "comment")).ok, platforms.join()).toBe(true);
    }
    expect(parseRuleSpec(raw(["VIBER"])).ok).toBe(false);
  });

  it("the published schema only gained a value: the old values stay in their order, TELEGRAM comes last, nothing else moved", () => {
    const json = z.toJSONSchema(RuleSpec, { target: "openapi-3.0", io: "input", unrepresentable: "any" }) as unknown as { properties: { trigger: { properties: { platforms: { items: { enum: string[] }; maxItems: number; minItems: number } } } } };
    const platforms = json.properties.trigger.properties.platforms;
    expect(platforms.items.enum).toEqual(["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP", "TELEGRAM"]);
    expect(platforms.minItems).toBe(1);
    expect(platforms.maxItems).toBe(4);
  });

  it("the create_rule and preview_rule tools take a Telegram rule, and every old call (an older connection's) still validates", () => {
    const tools = [...RULE_WRITE_TOOLS, ...RULE_READ_TOOLS].filter((t) => t.name === "create_rule" || t.name === "preview_rule");
    expect(tools.map((t) => t.name).sort()).toEqual(["create_rule", "preview_rule"]);
    for (const t of tools) {
      const call = (platforms: string[], channel: "comment" | "dm") => t.schema.safeParse({ spec: raw(platforms, channel) }).success;
      expect(call(["TELEGRAM"], "dm"), t.name).toBe(true);
      // what an old connection sends today
      expect(call(["META_FACEBOOK", "META_INSTAGRAM"], "comment"), t.name).toBe(true);
      expect(call(["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP"], "dm"), t.name).toBe(true);
      // refused with words, not by a crash
      expect(call(["TELEGRAM"], "comment"), t.name).toBe(false);
      expect(call(["VIBER"], "dm"), t.name).toBe(false);
    }
  });

  it("platformsFor: comments never offer WhatsApp or Telegram, private messages offer all four", () => {
    expect(platformsFor("comment")).toEqual(["META_FACEBOOK", "META_INSTAGRAM"]);
    expect(platformsFor("dm")).toEqual(["META_FACEBOOK", "META_INSTAGRAM", "WHATSAPP", "TELEGRAM"]);
  });
});

describe("lint and words", () => {
  it("a good Telegram rule has nothing to say, and a comment rule for Telegram is a problem with its own sentence in three languages", () => {
    expect(lintRule(spec(["TELEGRAM"]))).toEqual({ problems: [], warnings: [], ok: true });
    const bad = { ...spec(["TELEGRAM"]), trigger: { ...spec(["TELEGRAM"]).trigger, channel: "comment" } } as ReturnType<typeof spec>;
    const issue = lintRule(bad).problems.find((p) => p.code === "platform_channel")!;
    expect(issue).toBeTruthy();
    expect(lintText(issue, "en")).toBe("Telegram has no comments; pick private messages.");
    expect(lintText(issue, "ar")).toContain("تيليغرام");
    expect(lintText(issue, "ckb")).toContain("تێلێگرام");
  });

  it("the WhatsApp sentence is the old one, and a rule with both says both", () => {
    const base = spec(["WHATSAPP"]);
    const wa = lintRule({ ...base, trigger: { ...base.trigger, channel: "comment" } } as typeof base).problems.find((p) => p.code === "platform_channel")!;
    expect(wa).toEqual({ code: "platform_channel", level: "problem" });
    expect(lintText(wa, "en")).toBe("WhatsApp has no comments; pick private messages.");
    const both = lintRule({ ...base, trigger: { ...base.trigger, channel: "comment", platforms: ["WHATSAPP", "TELEGRAM"] } } as typeof base).problems.find((p) => p.code === "platform_channel")!;
    expect(lintText(both, "en")).toBe("WhatsApp and Telegram have no comments; pick private messages.");
  });

  it("the sentence of a rule names Telegram in the three languages", () => {
    const s = spec(["TELEGRAM"]);
    expect(ruleSentence(s, "en")).toContain("Telegram");
    expect(ruleSentence(s, "ar")).toContain("تيليغرام");
    expect(ruleSentence(s, "ckb")).toContain("تێلێگرام");
  });

  it("the try-out runs on Telegram: the rule's own examples pass and the reply goes to the chat", () => {
    const r = previewRule(spec(["TELEGRAM"]));
    expect(r.rows.every((x) => x.ok)).toBe(true);
    expect(r.rows[0].sends).toMatchObject({ channel: "dm", publicLine: "none", text: "Rates are listed on our channel." });
  });
});

describe("the matcher and the engine on a Telegram chat", () => {
  it("a Telegram rule matches a Telegram DM", () => {
    const s = spec(["TELEGRAM"]);
    expect(matchTrigger(s.trigger, { channel: "dm", platform: "TELEGRAM", text: prepareText("what is the price?"), viaVoice: false, c: null }).ok).toBe(true);
  });

  it("it does not match the same words on another platform, and another platform's rule does not match Telegram", () => {
    const tg = spec(["TELEGRAM"]);
    const wa = spec(["WHATSAPP"]);
    const text = prepareText("what is the price?");
    expect(matchTrigger(tg.trigger, { channel: "dm", platform: "WHATSAPP", text, viaVoice: false, c: null })).toMatchObject({ ok: false, reason: "wrong_platform" });
    expect(matchTrigger(wa.trigger, { channel: "dm", platform: "TELEGRAM", text, viaVoice: false, c: null })).toMatchObject({ ok: false, reason: "wrong_platform" });
  });

  it("answers in the chat with the owner's text and no public line", () => {
    const out = pickRule(input(), [record(spec(["TELEGRAM"]))]);
    expect(out.reply).toMatchObject({ channel: "dm", publicLine: "none", text: "Rates are listed on our channel." });
  });

  it("stays silent on a comment-channel input: Telegram has none", () => {
    const out = pickRule(input({ channel: "comment" }), [record(spec(["TELEGRAM"]))]);
    expect(out.reply).toBeNull();
  });

  it("never answers a person who told the bot to stop: /stop and stop, as WhatsApp", () => {
    for (const text of ["/stop", "stop", "/stop messaging me about the price", "STOP"]) expect(isStopRequest(text), text).toBe(true);
    // A message that says stop and also holds the keyword gets no canned reply.
    const out = pickRule(input({ text: "stop messaging me about the price" }), [record(spec(["TELEGRAM"]))]);
    expect(out.reply).toBeNull();
    expect(out.trace[0].reasons).toContain("opt_out");
    const quiet = pickRule(input({ text: "/stop" }), [record(spec(["TELEGRAM"], "dm", { trigger: { channel: "dm", platforms: ["TELEGRAM"], keywords: { any: ["stop"] } }, examples: [{ text: "stop", match: true }, { text: "hello there", match: false }] }))]);
    expect(quiet.reply).toBeNull();
  });

  it("the daily limits and the hourly ceiling per sender are the same for Telegram", () => {
    const r = record(spec(["TELEGRAM"]));
    expect(pickRule(input({ senderRepliesLastHour: 3 }), [r]).reply).toBeNull();
    expect(pickRule(input({ usage: { r1: { today: 50, personToday: 0 } } }), [r]).reply).toBeNull();
    expect(pickRule(input({ usage: { r1: { today: 0, personToday: 1 } } }), [r]).reply).toBeNull();
    expect(pickRule(input(), [r]).reply).not.toBeNull();
  });
});
