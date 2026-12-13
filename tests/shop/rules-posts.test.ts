import { beforeEach, describe, expect, it, vi } from "vitest";

// A rule for named posts ("whoever comments on THIS post"): the spec, the matcher, the engine, the lint, the sentence and the backtest.
// The promises: a rule stored before posts existed keeps its exact form, a comment whose post is not known matches no such rule, every
// limit still holds, and the post's own rule goes before a general one without a second reply.

const db = vi.hoisted(() => ({ store: { findUnique: vi.fn() }, postAutomation: { findFirst: vi.fn(), count: vi.fn() }, conversationMessage: { findMany: vi.fn() }, tenant: { findUnique: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));

import { postGap, recentInbound } from "@/lib/shop/rules/db";
import { pickRule, type PickInput, type RuleRecord } from "@/lib/shop/rules/engine";
import { lintRule } from "@/lib/shop/rules/lint";
import { matchTrigger } from "@/lib/shop/rules/match";
import { backtestRule, previewRule } from "@/lib/shop/rules/preview";
import { ruleSentence } from "@/lib/shop/rules/render";
import { parseRuleSpec, specHash, type RuleSpecT } from "@/lib/shop/rules/spec";
import { addressRule, flagRule, infoRule } from "./rules-fixtures";

const FB_POST = { post: "https://www.facebook.com/111/posts/222", platform: "META_FACEBOOK", id: "111_222", also: ["111_333", "333"], caption: "New winter coats" };
const IG_POST = { post: "https://www.instagram.com/p/DAbCdEfGh12/", platform: "META_INSTAGRAM", id: "17895695668004550", caption: "کۆتی زستانە" };
const TEXT = "سڵاو گیان 🌹\nئەدرەسمان: هەولێر، شەقامی گوڵان";

const input = (over: Record<string, unknown> = {}) => ({
  v: 1,
  name: "Coats post",
  trigger: { channel: "comment", platforms: ["META_FACEBOOK", "META_INSTAGRAM"], posts: [FB_POST] },
  actions: [{ do: "reply", texts: { default: TEXT } }],
  limits: { perDay: 200 },
  examples: [{ text: "جوانە", match: true }],
  ...over,
});
const must = (x: unknown): RuleSpecT => {
  const r = parseRuleSpec(x);
  if (!r.ok) throw new Error(r.issues.join("; "));
  return r.spec;
};
const postRule = (over: Record<string, unknown> = {}) => must(input(over));
const issues = (x: unknown) => {
  const r = parseRuleSpec(x);
  return r.ok ? "" : r.issues.join("\n");
};
const rec = (id: string, spec: RuleSpecT, createdAt = "2026-10-01T00:00:00Z"): RuleRecord => ({ id, version: 1, priority: 100, createdAt: new Date(createdAt), spec });
const pick = (over: Partial<PickInput> = {}): PickInput => ({
  channel: "comment", platform: "META_FACEBOOK", postIds: ["111_222"], text: "wow", viaVoice: false, c: { type: "OTHER", intent: "none", language: "en", confidence: 0.4 },
  canPrivateReply: true, privateReplyUsed: false, limited: false, hasProductCard: false, orderInProgress: false, usage: {}, senderRepliesLastHour: 0, ...over,
});

beforeEach(() => vi.resetAllMocks());

describe("the spec", () => {
  it("keeps the exact form and hash of the rules stored before posts existed", () => {
    expect(specHash(infoRule())).toBe("53420ad810ab46354e5783c68ddfbc05b6d84c91062dfa45631dd22b946150b9");
    expect(specHash(addressRule())).toBe("9a15394034f233148c77ac72b87947c92d411702d4b1176f512b9fdb61b8f3c1");
    expect(specHash(flagRule())).toBe("e28cab7f29e945b92986708cdc45f800e46a5c93fdc03b805ee7108980767fd9");
    expect(Object.keys(infoRule().trigger)).not.toContain("posts");
  });

  it("takes a post with no words, kind or topic, and one matching example is enough; the owner's text is untouched", () => {
    const s = postRule();
    expect(s.trigger.posts).toEqual([FB_POST]);
    expect(s.trigger.platforms).toEqual(["META_FACEBOOK"]); // the platforms are those of the posts
    expect(s.actions[0]).toMatchObject({ texts: { default: TEXT } });
    expect(must(JSON.parse(JSON.stringify(s)))).toEqual(s); // read back from the database it is the same rule
  });

  it("still needs a condition without posts, and both kinds of example with one", () => {
    expect(issues(input({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"] } }))).toMatch(/needs keywords, intents or types/);
    expect(issues(input({ examples: [{ text: "x", match: false }] }))).toMatch(/should match/);
    expect(issues(input({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [FB_POST], keywords: { any: ["info"] } }, examples: [{ text: "info", match: true }] }))).toMatch(/should NOT match/);
  });

  it("is for comments only, 1 to 5 posts, each post once, in one order", () => {
    expect(issues(input({ trigger: { channel: "dm", platforms: ["META_FACEBOOK"], posts: [FB_POST] } }))).toMatch(/use channel comment/);
    expect(issues(input({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [] } }))).toMatch(/posts/);
    expect(issues(input({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: Array.from({ length: 6 }, (_, i) => ({ ...FB_POST, id: `111_22${i}` })) } }))).toMatch(/posts/);
    const t = (posts: unknown[]) => postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts } });
    expect(specHash(t([IG_POST, FB_POST, FB_POST]))).toBe(specHash(t([FB_POST, IG_POST])));
    expect(t([IG_POST, FB_POST]).trigger.platforms).toEqual(["META_FACEBOOK", "META_INSTAGRAM"]);
  });

  it("holds Instagram's 1000 bytes to the posts that are on Instagram", () => {
    const long = [{ do: "reply", texts: { default: "ئ".repeat(600) } }];
    expect(issues(input({ actions: long }))).toBe(""); // the post is on Facebook
    expect(issues(input({ actions: long, trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [IG_POST] } }))).toMatch(/1000 bytes/);
    expect(issues(input({ actions: long, trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ post: IG_POST.post }] } }))).toMatch(/1000 bytes/);
  });
});

describe("matching", () => {
  const t = postRule().trigger;
  const on = (platform: "META_FACEBOOK" | "META_INSTAGRAM", postIds?: string[]) => matchTrigger(t, { channel: "comment", platform, postIds, text: "anything", viaVoice: false, c: null });

  it("matches any comment on the post, under each id Meta uses for it", () => {
    for (const ids of [["111_222"], ["111_333"], ["333"], ["999", "111_222"]]) expect(on("META_FACEBOOK", ids)).toEqual({ ok: true, matched: "post:111_222" });
  });

  it("fails closed: another post, a part of an id, no id, the other platform, a post that was never found", () => {
    for (const ids of [["111_2222"], ["222"], [""], [], undefined]) expect(on("META_FACEBOOK", ids)).toEqual({ ok: false, reason: "wrong_post" });
    expect(on("META_INSTAGRAM", ["111_222"])).toEqual({ ok: false, reason: "wrong_platform" });
    const unfound = postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ post: FB_POST.post }] } }).trigger;
    expect(matchTrigger(unfound, { channel: "comment", platform: "META_FACEBOOK", postIds: ["111_222"], text: "x", viaVoice: false, c: null })).toEqual({ ok: false, reason: "wrong_post" });
  });

  it("still asks for the words when the rule has some", () => {
    const k = postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [FB_POST], keywords: { any: ["info"] } }, examples: [{ text: "info", match: true }, { text: "hello", match: false }] }).trigger;
    expect(matchTrigger(k, { channel: "comment", platform: "META_FACEBOOK", postIds: ["111_222"], text: "nice", viaVoice: false, c: null })).toEqual({ ok: false, reason: "no_keyword" });
    expect(matchTrigger(k, { channel: "comment", platform: "META_FACEBOOK", postIds: ["1"], text: "info", viaVoice: false, c: null })).toEqual({ ok: false, reason: "wrong_post" });
  });
});

describe("the engine", () => {
  const rule = rec("post", postRule(), "2026-12-01T00:00:00Z");
  const general = rec("general", infoRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"], none: ["zzz"] }, intents: ["delivery"] }, examples: [{ text: "info", match: true, as: { type: "QUESTION", intent: "delivery" } }, { text: "hello there", match: false }] }));

  it("sends the owner's text to whoever comments, whatever the kind of comment and however sure the label is", () => {
    for (const type of ["OTHER", "PRAISE", "QUESTION", "NEGOTIATION", "ORDER"] as const) {
      expect(pickRule(pick({ c: { type, intent: "none", language: "ar", confidence: 0.4 } }), [rule]).reply).toMatchObject({ text: TEXT, channel: "private", matched: "post:111_222" });
    }
  });

  it("keeps every protection", () => {
    const why = (over: Partial<PickInput>) => {
      const r = pickRule(pick(over), [rule]);
      expect(r.reply).toBeNull();
      return r.trace[0].reasons[0];
    };
    for (const type of ["COMPLAINT", "ABUSE", "SPAM"] as const) expect(why({ c: { type, intent: "none", language: "en", confidence: 0.9 } })).toBe("never_answered");
    expect(why({ c: null })).toBe("reply_needs_label");
    expect(why({ text: "stop messaging me" })).toBe("opt_out");
    expect(why({ limited: true })).toBe("limited");
    expect(why({ canPrivateReply: false })).toBe("private_window");
    expect(why({ privateReplyUsed: true })).toBe("private_reply_used");
    expect(why({ senderRepliesLastHour: 3 })).toBe("cap_sender_hour");
    expect(why({ usage: { post: { today: 200, personToday: 0 } } })).toBe("cap_rule_day");
    expect(why({ usage: { post: { today: 1, personToday: 1 } } })).toBe("cap_person");
    expect(why({ hasProductCard: true })).toBe("product_card");
    expect(why({ postIds: undefined })).toBe("wrong_post");
  });

  it("an order stays with Gituas when the rule has words of its own, and with the card when the rule keeps the card", () => {
    const order = { type: "ORDER", intent: "none", language: "en", confidence: 0.9 } as const;
    const worded = rec("w", postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [FB_POST], keywords: { any: ["info"] } }, examples: [{ text: "info", match: true }, { text: "hello", match: false }] }));
    expect(pickRule(pick({ c: order, text: "info" }), [worded]).trace[0].reasons).toEqual(["order_flow"]);
    expect(pickRule(pick({ c: order, hasProductCard: true }), [rule]).trace[0].reasons).toEqual(["product_card"]);
    const replacing = rec("r", postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [FB_POST], productCard: "replace" } }));
    expect(pickRule(pick({ c: order, hasProductCard: true }), [replacing]).reply?.text).toBe(TEXT);
  });

  it("goes before a general rule with more conditions and an older date, and only one reply is sent", () => {
    const c = { type: "QUESTION", intent: "delivery", language: "en", confidence: 0.9 } as const;
    const r = pickRule(pick({ text: "info", c }), [general, rule]);
    expect(r.reply?.ruleId).toBe("post");
    expect(r.trace.map((x) => [x.ruleId, x.outcome, x.reasons[0]])).toEqual([["post", "fired", undefined], ["general", "skipped", "reply_taken"]]);
    expect(pickRule(pick({ text: "info", c, postIds: ["111_999"] }), [general, rule]).reply?.ruleId).toBe("general"); // another post: nothing changed there
  });
});

describe("lint, preview and backtest", () => {
  const codes = (spec: RuleSpecT, others: { name: string; spec: RuleSpecT }[] = []) => {
    const r = lintRule(spec, others);
    return [...r.problems, ...r.warnings].map((x) => x.code);
  };

  it("passes the real rule, and its examples are tried as comments on the post", () => {
    expect(lintRule(postRule()).ok).toBe(true);
    expect(codes(postRule())).toEqual([]);
    expect(previewRule(postRule()).rows[0]).toMatchObject({ matches: true, sends: { text: TEXT } });
  });

  it("lets a short or everyday word stand on a named post, and not without one", () => {
    const on = (posts?: unknown[]) => postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], ...(posts ? { posts } : {}), keywords: { any: ["بەڵێ"] } }, examples: [{ text: "بەڵێ", match: true }, { text: "hello", match: false }] });
    expect(codes(on([FB_POST]))).not.toContain("keyword_common");
    expect(codes(on())).toContain("keyword_common");
  });

  it("says which rule answers when a general rule meets it, and nothing for a rule on another post", () => {
    const r = lintRule(postRule(), [{ name: "Delivery info", spec: infoRule() }]);
    expect(r.ok).toBe(true);
    expect(r.warnings).toContainEqual({ code: "post_first", level: "warning", params: { post: "Coats post", general: "Delivery info" } });
    expect(lintRule(infoRule(), [{ name: "Coats post", spec: postRule() }]).warnings).toContainEqual(expect.objectContaining({ code: "post_first", params: { post: "Coats post", general: "Delivery info" } }));
    const other = postRule({ name: "Other post", trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ ...FB_POST, id: "111_555", also: undefined }] } });
    expect(codes(postRule(), [{ name: "Other post", spec: other }])).toEqual([]);
    expect(codes(postRule(), [{ name: "Same post", spec: postRule({ name: "Same post" }) }])).toEqual(["overlap"]);
  });

  it("judges the rule on the comments of its post only", () => {
    const m = (id: string, postId: string | null) => ({ id, text: `c${id}`, channel: "comment" as const, platform: "META_FACEBOOK" as const, postId, type: "OTHER", intent: "none", language: "en", confidence: 0.9 });
    const b = backtestRule(postRule(), [m("1", "111_222"), m("2", "111_333"), m("3", "111_999"), m("4", null)]);
    expect(b).toMatchObject({ total: 4, considered: 2, matched: 2 });
  });

  it("reads only those comments from the database, and reads as before for a general rule", async () => {
    db.conversationMessage.findMany.mockResolvedValue([{ id: "1", content: "hi", platform: "META_FACEBOOK", externalThreadId: "111_222", commentType: null, intent: null, language: null, confidence: null }]);
    expect((await recentInbound("s1", postRule(), 14))[0].postId).toBe("111_222");
    expect(db.conversationMessage.findMany.mock.calls[0][0].where.externalThreadId).toEqual({ in: ["111_222", "111_333", "333"] });
    await recentInbound("s1", infoRule(), 14);
    expect(db.conversationMessage.findMany.mock.calls[1][0].where).not.toHaveProperty("externalThreadId");
  });
});

describe("the sentence", () => {
  it("names the post in every language", () => {
    const s = postRule();
    expect(ruleSentence(s, "en")).toMatch(/^When anyone writes a comment on this Facebook post \(“New winter coats”\), whatever it says, we send them a private message: /);
    expect(ruleSentence(s, "ckb")).toMatch(/^کاتێک کەسێک لە کۆمێنتی ئەم پۆستەی فەیسبووک \(«New winter coats»\) هەر شتێک بنووسێت، /);
    expect(ruleSentence(s, "ar")).toMatch(/^عندما يكتب أي شخص أي شيء في تعليق على هذا المنشور على فيسبوك \(«New winter coats»\)، /);
  });
  it("says the words or the language when the rule has them, and counts several posts", () => {
    const two = postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [FB_POST, IG_POST], keywords: { any: ["info"] } }, examples: [{ text: "info", match: true }, { text: "hello", match: false }] });
    expect(ruleSentence(two, "en")).toContain("When a comment on one of these 2 Facebook or Instagram posts (“New winter coats” or “کۆتی زستانە”) says “info”, ");
    const arabic = postRule({ trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [FB_POST], languages: ["ar"] }, examples: [{ text: "مرحبا", match: true, as: { language: "ar" } }, { text: "hello", match: false, as: { language: "en" } }] });
    expect(ruleSentence(arabic, "en")).toContain("(“New winter coats”) is written in Arabic, ");
    for (const lang of ["ckb", "ar", "en"] as const) for (const r of [two, arabic]) expect(ruleSentence(r, lang)).not.toMatch(/undefined|null/);
  });
});

describe("a post that automatic replies leave alone", () => {
  const now = new Date("2026-12-13T09:00:00Z");
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  const shop = (over: Record<string, unknown> = {}) => db.store.findUnique.mockResolvedValue({ tenantId: "t1", plan: "FREE", expiryDays: 30, stopBefore: null, ...over });
  const post = { ...FB_POST, platform: "META_FACEBOOK" as const, at: days(5).toISOString() };
  beforeEach(() => {
    shop();
    db.postAutomation.findFirst.mockResolvedValue(null);
    db.postAutomation.count.mockResolvedValue(0);
    db.tenant.findUnique.mockResolvedValue(null);
  });

  it("is named by the same conditions as the pipeline's gate", async () => {
    expect(await postGap("s1", post, now)).toBeNull();
    expect(await postGap("s1", { ...post, at: days(31).toISOString() }, now)).toBe("post_expired");
    shop({ stopBefore: days(2) });
    expect(await postGap("s1", post, now)).toBe("post_before_stop");
    shop();
    db.postAutomation.count.mockResolvedValue(3); // Free answers the 3 newest posts
    expect(await postGap("s1", post, now)).toBe("post_slots");
    db.postAutomation.findFirst.mockResolvedValue({ enabled: false, activeUntil: days(-5), postCreatedAt: days(5) });
    expect(await postGap("s1", post, now)).toBe("post_off");
    db.postAutomation.findFirst.mockResolvedValue({ enabled: true, activeUntil: days(1), postCreatedAt: days(5) });
    expect(await postGap("s1", post, now)).toBe("post_expired");
  });
});
