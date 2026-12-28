import { beforeEach, describe, expect, it, vi } from "vitest";

// Owner, 2026-12-29: with a live MCP Unlimited the standing rules answer comments on ALL posts, not only the plan's newest ones and not
// only the young ones. Only the rules: no reply of the shop's own, no AI answer, no like, no order. Every line of that decision is
// pinned here, and the confirm card's and the log's side of it.

const db = vi.hoisted(() => ({
  store: { findUnique: vi.fn() }, postAutomation: { findFirst: vi.fn(), count: vi.fn() }, tenant: { findUnique: vi.fn() },
  shopRule: { findMany: vi.fn() }, ruleRun: { create: vi.fn() },
}));
const slots = vi.hoisted(() => ({ takeDaily: vi.fn(), baghdadDay: vi.fn(() => "2026-12-29") }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/ai/slots", () => slots);

import { NOTE } from "@/lib/chat/tools/rules-words";
import type { GateInput } from "@/lib/shop/gate";
import { hasMcpUnlimited, postGap, postScope } from "@/lib/shop/rules/db";
import { couldAct, isPostLimit, pastLimit, type PastComment } from "@/lib/shop/past-limit";
import { noteUnrun, rulesFor } from "@/lib/shop/rules/pipeline-hook";
import { infoRule } from "./rules-fixtures";

const NOW = new Date("2026-12-29T09:00:00Z");
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const live = days(-20);
const gone = days(1);

const gateInput = (over: Partial<GateInput> = {}): GateInput => ({
  now: NOW,
  store: { automationEnabled: true, commentRepliesOff: false, pausedReason: null, stopBefore: null },
  self: { ids: ["page1"], username: "shop" },
  author: { id: "u1", name: "Ali" },
  post: { enabled: true, activeUntil: days(-25), postCreatedAt: days(5) },
  newerAutomatedPosts: 0,
  postSlots: 3,
  repliedToAuthorOnPostToday: false,
  threadPaused: false,
  sentToday: 0,
  dailyCap: 100,
  ...over,
});
const fourth = (over: Partial<GateInput> = {}) => gateInput({ newerAutomatedPosts: 3, ...over });
const old = (over: Partial<GateInput> = {}) => gateInput({ post: { enabled: true, activeUntil: days(1), postCreatedAt: days(31) }, ...over });

describe("pastLimit: what a post limit means for a comment", () => {
  it("lets only the rules act on a 4th newest post and on an old one, with MCP Unlimited", () => {
    expect(pastLimit(fourth(), true)).toEqual({ do: "rules", reason: "post_slots", limited: false });
    expect(pastLimit(old(), true)).toEqual({ do: "rules", reason: "post_expired", limited: false });
    expect(pastLimit(old({ newerAutomatedPosts: 9 }), true)).toEqual({ do: "rules", reason: "post_expired", limited: false });
  });

  it("only notes it without MCP Unlimited", () => {
    expect(pastLimit(fourth(), false)).toEqual({ do: "note", reason: "post_slots" });
    expect(pastLimit(old(), false)).toEqual({ do: "note", reason: "post_expired" });
  });

  it("has nothing to say about a comment inside the limits, or one something else stops first", () => {
    expect(pastLimit(gateInput(), true)).toEqual({ do: "stop" });
    for (const over of [
      { author: { id: "page1", name: "x" } },
      { store: { automationEnabled: false, pausedReason: null, stopBefore: null } },
      { store: { automationEnabled: true, commentRepliesOff: true, pausedReason: null, stopBefore: null } },
      { store: { automationEnabled: true, pausedReason: "token", stopBefore: null } },
      { post: null },
      { post: { enabled: false, activeUntil: days(1), postCreatedAt: days(31) } },
    ] satisfies Partial<GateInput>[]) expect(pastLimit(fourth(over), true)).toEqual({ do: "stop" });
  });

  it("keeps the shop's stop date, the 30 minute rest and the day's cap, which the gate looks at after the limits", () => {
    const stopped = { automationEnabled: true, pausedReason: null, stopBefore: days(2) };
    for (const make of [fourth, old]) {
      for (const over of [{ store: stopped }, { threadPaused: true }, { sentToday: 100 }]) {
        expect(pastLimit(make(over), true)).toEqual({ do: "stop" });
        expect(pastLimit(make(over), false)).toEqual({ do: "stop" });
      }
    }
  });

  it("marks an author already answered on the post today, as the gate's author_limit does", () => {
    expect(pastLimit(fourth({ repliedToAuthorOnPostToday: true }), true)).toEqual({ do: "rules", reason: "post_slots", limited: true });
  });

  it("knows the two limits and no other reason", () => {
    expect(["post_slots", "post_expired"].every((r) => isPostLimit(r as never))).toBe(true);
    expect(["post_off", "post_before_stop", "thread_paused", "daily_cap", "author_limit"].some((r) => isPostLimit(r as never))).toBe(false);
  });
});

describe("couldAct: the check that costs nothing, before any AI label", () => {
  const post = { post: "https://www.facebook.com/111/posts/222", platform: "META_FACEBOOK" as const, id: "111_222" };
  const c = (over: Partial<PastComment> = {}): PastComment => ({ platform: "META_FACEBOOK", postIds: ["111_222"], text: "info please", limited: false, ...over });
  const trigger = (over: Record<string, unknown>) => ({ spec: { ...infoRule(), trigger: { ...infoRule().trigger, ...over } } });

  it("takes a rule for all posts, or one that names this post, when the owner's words are there", () => {
    expect(couldAct({ spec: infoRule() }, c())).toBe(true);
    expect(couldAct(trigger({ posts: [post] }), c())).toBe(true);
  });

  it("refuses another post, another platform, a chat rule, and words that are not there", () => {
    expect(couldAct(trigger({ posts: [post] }), c({ postIds: ["111_999"] }))).toBe(false);
    expect(couldAct(trigger({ platforms: ["META_INSTAGRAM"] }), c())).toBe(false);
    expect(couldAct(trigger({ channel: "dm" }), c())).toBe(false);
    expect(couldAct({ spec: infoRule() }, c({ text: "nice colour" }))).toBe(false);
  });

  it("for an author already answered, only a rule that flags is left", () => {
    expect(couldAct({ spec: infoRule() }, c({ limited: true }))).toBe(false);
    expect(couldAct({ spec: { ...infoRule(), actions: [{ do: "flag_owner" }] } }, c({ limited: true }))).toBe(true);
  });
});

const row = (spec: unknown = infoRule()) => ({ id: "r1", version: 2, priority: 100, createdAt: days(40), spec });
const note = { storeId: "s1", messageId: "m1", buyerKey: "u1", postId: "p9", reason: "post_slots" as const };

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.RULES_DRY_RUN;
  process.env.SHOP_RULES_ENABLED = "1";
  slots.takeDaily.mockResolvedValue(1);
  db.ruleRun.create.mockResolvedValue({ id: "run1" });
});

describe("the rules of a comment outside the limits", () => {
  const c: PastComment = { platform: "META_FACEBOOK", postIds: ["p9"], text: "info", limited: false };

  it("reads the ones that could act, none when rules are off, and none when the database fails", async () => {
    db.shopRule.findMany.mockResolvedValue([row()]);
    expect((await rulesFor("s1", c)).map((r) => r.id)).toEqual(["r1"]);
    expect(await rulesFor("s1", { ...c, text: "  " })).toEqual([]);
    delete process.env.SHOP_RULES_ENABLED;
    expect(await rulesFor("s1", c)).toEqual([]);
    expect(db.shopRule.findMany).toHaveBeenCalledTimes(1);
    process.env.SHOP_RULES_ENABLED = "1";
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.shopRule.findMany.mockRejectedValue(new Error("down"));
    expect(await rulesFor("s1", c)).toEqual([]);
  });

  it("says why in the rule's log, once per rule and post a day", async () => {
    await noteUnrun([row() as never], note);
    expect(slots.takeDaily).toHaveBeenCalledWith("rule:r1:post:p9", "rule_post_note", 1, 1);
    expect(db.ruleRun.create.mock.calls[0][0].data).toEqual({
      ruleId: "r1", ruleVersion: 2, storeId: "s1", messageId: "m1", buyerKey: "u1", status: "SKIPPED", reason: "post_slots", matched: null, actions: [], dueAt: null,
    });
    slots.takeDaily.mockResolvedValue(0);
    await noteUnrun([row() as never], { ...note, messageId: "m2" });
    expect(db.ruleRun.create).toHaveBeenCalledTimes(1);
  });

  it("writes a test row in a test run, and a failure stops nothing", async () => {
    process.env.RULES_DRY_RUN = "1";
    await noteUnrun([row() as never], note);
    expect(db.ruleRun.create.mock.calls[0][0].data.status).toBe("DRY");
    vi.spyOn(console, "error").mockImplementation(() => {});
    slots.takeDaily.mockRejectedValue(new Error("down"));
    await expect(noteUnrun([row() as never], note)).resolves.toBeUndefined();
  });
});

describe("the confirm card and list_rules agree", () => {
  const post = { post: "https://www.facebook.com/111/posts/222", platform: "META_FACEBOOK" as const, id: "111_222", at: days(5).toISOString() };
  const shop = (over: Record<string, unknown> = {}) => db.store.findUnique.mockResolvedValue({ tenantId: "t1", plan: "FREE", planPaidUntil: null, expiryDays: 30, stopBefore: null, ...over });
  const paying = (t: Record<string, unknown> | null) => db.tenant.findUnique.mockResolvedValue(t);
  beforeEach(() => {
    shop();
    db.postAutomation.findFirst.mockResolvedValue(null);
    db.postAutomation.count.mockResolvedValue(3);
  });

  it("is MCP Unlimited as the MCP's limits read it: paid or given, or inside Pro and Max, and not lapsed", async () => {
    for (const t of [{ mcpPlan: "UNLIMITED", mcpPaidUntil: live }, { gituasPlan: "PRO", gituasPaidUntil: live }, { gituasPlan: "MAX", gituasPaidUntil: live }]) {
      paying(t);
      expect(await hasMcpUnlimited("t1", NOW)).toBe(true);
    }
    for (const t of [null, { mcpPlan: "UNLIMITED", mcpPaidUntil: gone }, { gituasPlan: "BASIC", gituasPaidUntil: live }, { gituasPlan: "PRO", gituasPaidUntil: gone }]) {
      paying(t);
      expect(await hasMcpUnlimited("t1", NOW)).toBe(false);
    }
    db.tenant.findUnique.mockRejectedValue(new Error("down"));
    expect(await hasMcpUnlimited("t1", NOW)).toBe(false);
  });

  it("no longer warns about the number of posts or the age with MCP Unlimited, but still about the owner's own choices", async () => {
    paying({ mcpPlan: "UNLIMITED", mcpPaidUntil: live });
    expect(await postGap("s1", post, NOW)).toBeNull();
    expect(await postGap("s1", { ...post, at: days(90).toISOString() }, NOW)).toBeNull();
    shop({ stopBefore: days(2) });
    expect(await postGap("s1", { ...post, at: days(90).toISOString() }, NOW)).toBe("post_before_stop");
    db.postAutomation.findFirst.mockResolvedValue({ enabled: false, activeUntil: live, postCreatedAt: days(5) });
    expect(await postGap("s1", post, NOW)).toBe("post_off");
    paying(null);
    shop();
    db.postAutomation.findFirst.mockResolvedValue(null);
    expect(await postGap("s1", post, NOW)).toBe("post_slots");
    expect(await postGap("s1", { ...post, at: days(31).toISOString() }, NOW)).toBe("post_expired");
  });

  it("says where a comment rule answers, with the workspace's own numbers", async () => {
    paying(null);
    expect(await postScope("s1", NOW)).toEqual({ all: false, posts: 3, days: 30 });
    paying({ mcpPlan: "UNLIMITED", mcpPaidUntil: live });
    expect(await postScope("s1", NOW)).toEqual({ all: true });
    expect(NOTE.postLimit.en(3, 30)).toContain("3 newest posts");
    expect(NOTE.postLimit.en(3, 30)).toContain("30 days");
    expect(NOTE.postLimit.ckb(3, 30)).toContain("٣ نوێترین پۆست");
    expect(NOTE.postLimit.ckb(3, 30)).toContain("٣٠ ڕۆژ");
    expect(NOTE.postLimit.ar(3, 30)).toContain("أحدث ٣ منشورات");
    expect(NOTE.postLimit.ar(3, 30)).toContain("٣٠ يومًا");
    expect(NOTE.postLimit.en(null, 30)).not.toContain("newest");
    expect(NOTE.commentScopeAll.en()).toContain("all your posts");
  });
});
