import { describe, expect, it, vi } from "vitest";

import { checkAnswer, correctionOf, guardAnswer, openChanges, repairToolNames, type AnswerFacts, type LedgerLine } from "@/lib/chat/answer-guard";
import { bulkMessage } from "@/lib/comments/batch-words";
import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";

// The last look at an answer: what the tools did not say is found, and, as important, an ordinary answer is left alone (no second model call).

const call = (tool: string, result: unknown, o: { args?: unknown; write?: boolean } = {}): LedgerLine => ({ tool, write: o.write ?? true, args: JSON.stringify(o.args ?? {}), content: JSON.stringify(result) });
const done = (tool: string, args?: unknown) => call(tool, { status: "done", text: "Done." }, { args });
const failed = (tool: string, args?: unknown) => call(tool, { status: "failed", text: "It did not work." }, { args });
const waits = (tool: string) => call(tool, { status: "awaiting_confirmation", run: "r1", note: "waits" });

const LABELS = new Map([["make_picture", "وێنەکە ئامادە دەکەم…"], ["post_now", "Getting the post ready…"]]);
const facts = (o: Partial<AnswerFacts> = {}): AnswerFacts => ({
  ledger: [],
  ownerWords: "",
  message: "",
  seen: "",
  earlier: [],
  state: '{"activePlan":"FREE","shops":[{"plan":"FREE"}]}',
  written: null,
  labels: LABELS,
  lines: { waiting: "WAITS", failed: "FAILED", unknown: "UNKNOWN" },
  ...o,
});
const names = (text: string, o: Partial<AnswerFacts> = {}) => checkAnswer(text, facts(o)).map((h) => h.name);

describe("which changes of a turn are still open", () => {
  it("waiting, failed, not started and unknown ones are; done ones are not", () => {
    expect(openChanges([waits("delete_rule"), failed("post_now"), call("make_picture", { status: "not_started" }), call("send_message", { status: "outcome_unknown" }), done("hide_comment"), call("list_comments", { error: "the lookup failed" }, { write: false })])).toEqual([
      { tool: "delete_rule", state: "waiting", stops: true },
      { tool: "post_now", state: "failed", stops: false },
      { tool: "make_picture", state: "failed", stops: false },
      { tool: "send_message", state: "unknown", stops: false },
    ]);
  });

  it("a second try that worked closes the first, but only for the same thing", () => {
    expect(openChanges([failed("post_now"), done("post_now")])).toEqual([]);
    expect(openChanges([failed("cancel_scheduled_post", { post: "a" }), done("cancel_scheduled_post", { post: "b" })])).toHaveLength(1);
  });

  it("a call refused before anything ran is closed by whatever worked after it", () => {
    expect(openChanges([call("post_now", { error: "invalid arguments" }), done("post_instagram")])).toEqual([]);
    expect(openChanges([call("post_now", { error: "invalid arguments" })])).toEqual([{ tool: "post_now", state: "failed", stops: false }]);
  });
});

describe("said to be done, or not to go out, while it is not so", () => {
  const cancel = [waits("cancel_scheduled_post")];
  for (const text of ["OK, no post will be published. Press Confirm on the cards.", "Nothing will go out tonight.", "The post won't be published.", "باشە، هیچ پۆستێک بڵاوناکرێتەوە. تکایە پەسەندکردن دابگرە.", "هیچ پۆستێک بڵاو نابێتەوە", "حسناً، لن يُنشر أي منشور. اضغط موافقة."]) {
    it(`not going out: ${text}`, () => expect(names(text, { ledger: cancel })).toEqual(["not_going_out"]));
  }
  for (const text of ["Once you press Confirm, nothing will be published.", "The post still goes out at 6 pm until you confirm the card.", "کە پەسەندت کرد، هیچ پۆستێک بڵاو ناکرێتەوە.", "لن يُنشر المنشور بعد أن تضغط موافقة."]) {
    it(`is left alone: ${text}`, () => expect(names(text, { ledger: cancel })).toEqual([]));
  }
  it("the same words are fine once the cancel is done, and when the rest is admitted", () => {
    expect(names("No post will go out.", { ledger: [done("cancel_scheduled_post", { post: "a" })] })).toEqual([]);
    expect(names("The first post will not go out. The second could not be cancelled.", { ledger: [done("cancel_scheduled_post", { post: "a" }), failed("cancel_scheduled_post", { post: "b" })] })).toEqual([]);
  });

  for (const text of ["Done! The post is published.", "I have sent it to everyone.", "پۆستەکە بڵاوکرایەوە.", "وێنەکە دروستکرا و دانرا.", "تم نشر المنشور بنجاح."]) {
    it(`not done: ${text}`, () => expect(names(text, { ledger: [failed("post_now")] })).toEqual(["not_done"]));
  }
  for (const text of ["The post was not published: Instagram refused it.", "It is posted on Facebook, but Instagram failed.", "Which model should I use?", "پۆستەکە بڵاو نەکرایەوە، هەڵەیەک ڕوویدا.", "تعذّر نشر المنشور.", "A card is waiting: confirm it and the product is deleted."]) {
    it(`is left alone: ${text}`, () => expect(names(text, { ledger: [failed("post_now")] })).toEqual([]));
  }
  it("an ordinary done answer after a change that worked is left alone", () => {
    for (const text of ["Done! The post is published.", "پۆستەکە بڵاوکرایەوە.", "تم نشر المنشور."]) expect(names(text, { ledger: [done("post_now")] })).toEqual([]);
  });
});

describe("the numbers of a batch", () => {
  const summary = { total: 22, answered: 6, publicSent: 6, privateSent: 0, liked: 0, problems: { already_replied: 16 } };
  const wrong: Record<Lang, string> = { en: "All 22 replies were sent.", ckb: "22 وەڵام نێردران.", ar: "تم إرسال 22 رداً." };
  const right: Record<Lang, string> = { en: "Of 22 comments, 6 were answered and 16 were skipped.", ckb: "لە 22 کۆمێنت، 6 وەڵام درانەوە.", ar: "تم الرد على 6 من 22 تعليقاً." };
  for (const lang of ["en", "ckb", "ar"] as const) {
    it(`reads the report as the app writes it (${lang})`, () => {
      const earlier = ["Something said later.", bulkMessage(summary, lang).text];
      expect(names(wrong[lang], { earlier })).toEqual(["count"]);
      expect(names(right[lang], { earlier })).toEqual([]);
      expect(names(wrong[lang], { earlier: [bulkMessage({ ...summary, answered: 22, publicSent: 22, problems: {} }, lang).text] })).toEqual([]);
    });
  }
  it("a queued batch is not sent yet", () => {
    const ledger = [call("reply_to_comments", { status: "done", text: "queued", data: { queued: 22 } })];
    expect(names("All 22 comments were answered.", { ledger })).toEqual(["count"]);
    expect(names("22 replies are queued and will be sent in the background.", { ledger })).toEqual([]);
  });
});

describe("things nobody said", () => {
  it("a plan that was not chosen", () => {
    expect(names("Basic is selected.")).toEqual(["plan"]);
    expect(names("پلانی Basic هەڵبژێردرا.")).toEqual(["plan"]);
    expect(names("تم اختيار باقة Basic.")).toEqual(["plan"]);
    expect(names("Pro is activated.", { state: '{"activePlan":"PRO"}' })).toEqual([]);
    expect(names("If you choose Basic you get 2 accounts. Basic is not selected yet. Pro costs more.")).toEqual([]);
  });

  it("Gituas in an app store", () => {
    expect(names("Yes, it is in the App Store.", { message: "is there a gituas app?" })).toEqual(["app_store"]);
    expect(names("Gituas is not in the App Store; open gituas.com.", { message: "is there a gituas app?" })).toEqual([]);
    expect(names("Our game is now in the App Store. Download it today.", { message: "write a caption for my game" })).toEqual([]);
  });

  it("a platform Gituas does not have, unless the owner or a tool named it", () => {
    expect(names("I can connect your Telegram channel too.")).toEqual(["platform"]);
    expect(names("دەتوانم لە تێلیگرام پۆست بکەم.")).toEqual(["platform"]);
    expect(names("I can connect your Telegram channel too.", { ownerWords: "post to my telegram" })).toEqual([]);
    expect(names("Telegram is not connected to Gituas.")).toEqual([]);
  });

  it("an account name from nowhere", () => {
    expect(names("Your account is @moon.star_iq.")).toEqual(["handle"]);
    expect(names("Your account is @Moon.Star_iq.", { seen: '{"username":"moon.star_iq"}' })).toEqual([]);
    expect(names("Your account is @moon.star_iq", { ownerWords: "my page is moon.star_iq" })).toEqual([]);
    expect(names("Write it like @yourshop, or mail me at shop@example.com, see https://tiktok.com/@abc")).toEqual([]);
  });
});

describe("the writing itself", () => {
  it("Latin letters grown into a Kurdish or Arabic word", () => {
    for (const text of ["ئامادە بkەم", "دەnێرم", "بڵاوpublished دەکەم", "المنشorر جاهز"]) expect(names(text)).toEqual(["mixed_letters"]);
  });
  it("ordinary names with an ending or a prefix are left alone", () => {
    for (const text of ["TikTokەکەت", "AIی گیتواس", "وInstagram", "بەFacebook بڵاوی بکەرەوە", "الـReels", "PDFەکە", "10kgی برنج", "#سلاوkurd", "لە gituas.comدا"]) expect(names(text)).toEqual([]);
    expect(names("بابەتی بkەم", { seen: "بkەم" })).toEqual([]);
  });

  it("the answer is in another language than the question", () => {
    expect(names("You have three comments that are waiting for your answer.", { written: "ckb" })).toEqual(["language"]);
    expect(names("slaw, se comment haya wallam nadrawatawa, la facebook bzana", { written: "ckb" })).toEqual(["language"]);
    expect(names("لديك ثلاثة تعليقات تنتظر الرد منك على صفحتك.", { written: "ckb" })).toEqual(["language"]);
    expect(names("سێ کۆمێنتت هەیە کە هێشتا وەڵام نەدراونەتەوە.", { written: "ar" })).toEqual(["language"]);
    expect(names("سێ کۆمێنتت هەیە کە هێشتا وەڵام نەدراونەتەوە.", { written: "en" })).toEqual(["language"]);
  });
  it("is left alone when that language was asked for, when the words are names, or when it cannot be told", () => {
    const english = "You have three comments that are waiting for your answer.";
    expect(names(english, { written: "ckb", ownerWords: "بە ئینگلیزی بینووسە" })).toEqual([]);
    expect(names(english, { written: null })).toEqual([]);
    expect(names("Nike Air Max 90, Adidas Samba OG", { written: "ckb" })).toEqual([]);
    expect(names(`ئەمە دەقەکەیە: "${english}"`, { written: "ckb" })).toEqual([]);
  });

  it("tool names become what the person knows, with no model call", () => {
    expect(repairToolNames("وێنە دروست دەکەم (make_picture).", LABELS)).toBe("وێنە دروست دەکەم.");
    expect(repairToolNames("I used `post_now` for it.", LABELS)).toBe("I used «Getting the post ready» for it.");
    expect(repairToolNames("See gituas.com/post_now and my_own_word", LABELS)).toBe("See gituas.com/post_now and my_own_word");
    expect(repairToolNames("post_now is a tool", LABELS, "what is post_now?")).toBe("post_now is a tool");
  });
});

describe("what happens after a hit", () => {
  const wrong = "Done, it is posted.";
  const right = "It was not posted: Instagram refused it.";
  const ledger = [failed("post_now")];

  it("a clean answer never asks the model", async () => {
    const rewrite = vi.fn();
    expect(await guardAnswer(right, facts({ ledger }), rewrite)).toEqual({ text: right, names: [] });
    expect(await guardAnswer("I use make_picture.", facts(), rewrite)).toEqual({ text: "I use «وێنەکە ئامادە دەکەم».", names: ["tool_name"] });
    expect(rewrite).not.toHaveBeenCalled();
  });
  it("takes the better answer after exactly one rewrite", async () => {
    const rewrite = vi.fn(async () => right);
    expect(await guardAnswer(wrong, facts({ ledger }), rewrite)).toEqual({ text: right, names: ["not_done"] });
    expect(rewrite).toHaveBeenCalledTimes(1);
  });
  it("keeps the first answer with one honest line when the rewrite is no better, empty or fails", async () => {
    for (const rewrite of [async () => "All done, it is posted.", async () => null, async () => Promise.reject(new Error("down"))])
      expect(await guardAnswer(wrong, facts({ ledger }), rewrite)).toEqual({ text: `${wrong}\n\nFAILED`, names: ["not_done"] });
  });
  it("keeps the first answer as it is when only a smaller thing stays wrong, and refuses a stump", async () => {
    expect(await guardAnswer("Your account is @nobody_x.", facts(), async () => null)).toEqual({ text: "Your account is @nobody_x.", names: ["handle"] });
    const long = `Your account is @nobody_x. ${"A long plan the owner asked for. ".repeat(20)}`;
    expect((await guardAnswer(long, facts(), async () => "Sorry.")).text).toBe(long);
  });
  it("tells the model facts and tool names only, never a customer's words", () => {
    const f = facts({ ledger: [call("send_message", { status: "failed", text: "Sara 0000: private words" })] });
    const text = correctionOf(checkAnswer("The message was sent.", f), "ckb");
    expect(text).toContain("send_message: NOT done");
    expect(text).toContain("Sorani");
    expect(text).not.toContain("Sara");
  });
});

it("finds nothing in our own sentences: every text of the chat's dictionary, in three languages", () => {
  const all: [Lang, string][] = [];
  const walk = (lang: Lang, v: unknown) => {
    if (typeof v === "string") all.push([lang, v]);
    else if (v && typeof v === "object") Object.values(v).forEach((x) => walk(lang, x));
  };
  for (const lang of ["ckb", "ar", "en"] as const) walk(lang, dict(lang));
  expect(all.length).toBeGreaterThan(3_000);
  const bad = all.flatMap(([lang, text]) => names(text, { written: lang }).map((n) => `${lang} ${n}: ${text.slice(0, 120)}`));
  expect(bad).toEqual([]);
});
