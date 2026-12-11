import { describe, expect, it } from "vitest";

import { AUTO_CHEAP, AUTO_MODEL, AUTO_STRONG, autoEscalationFor, autoModelFor, autoTierOf, isSorani } from "@/lib/ai/auto";
import type { ModelAccess } from "@/lib/ai/catalog";
import { chooseChatModel, keptChoice, pickerDtoOf } from "@/lib/chat/model-choice";
import { pickResult } from "@/app/app/assistant/chat-model";

const NONE: ModelAccess = { plan: null, hasCredit: false };
const CREDIT: ModelAccess = { plan: null, hasCredit: true };
const TRIAL: ModelAccess = { plan: null, hasCredit: false, trial: true };
const BASIC: ModelAccess = { plan: "BASIC", hasCredit: false };
const PRO: ModelAccess = { plan: "PRO", hasCredit: true };
const MAX: ModelAccess = { plan: "MAX", hasCredit: true };

const DEEPSEEK = "deepseek/deepseek-v4.1-flash";
const SORANI_LONG = "ئەمڕۆ دەمەوێت پۆستێکی درێژ بنووسم دەربارەی کاڵاکانم و ئەو شتانەی ڕۆژانە دەیانفرۆشم، چۆنیان بفرۆشم و چۆن کڕیارەکان بەدەست بهێنم، هەروەها دەمەوێت بزانم چۆن نرخەکان دابنێم و چۆن گەیاندن ڕێکبخەم بۆ هەموو شارەکان، لەگەڵ ئەوەی چۆن وەڵامی کڕیارەکان بدەمەوە لە پەیامەکانیان دا و چۆن ئەو کڕیارانە بهێڵمەوە، هەروەها دەمەوێت هەموو ئەمانە لە یەک نووسینی ڕێکوپێکدا کۆبکرێنەوە بۆ ئەوەی هەموو هاوکارەکانم بیخوێننەوە و لێی تێبگەن";

describe("autoTierOf: the routing table", () => {
  const cases: [string, Parameters<typeof autoTierOf>[0], "cheap" | "strong"][] = [
    ["a short question", { kind: "chat", text: "how many orders today?" }, "cheap"],
    ["a greeting", { kind: "chat", text: "hi" }, "cheap"],
    ["no text at all", {}, "cheap"],
    ["a comment reply", { kind: "reply", text: "plan a whole strategy" }, "cheap"],
    ["a caption", { kind: "caption" }, "cheap"],
    ["a video script", { kind: "video" }, "strong"],
    ["a strategy", { kind: "strategy" }, "strong"],
    ["a plan", { kind: "plan" }, "strong"],
    ["the make_video tool", { tool: "make_video", text: "ok" }, "strong"],
    ["the reply_to_comments tool", { tool: "reply_to_comments", text: "write a strategy" }, "cheap"],
    ["multi-step tool use", { kind: "chat", text: "ok", toolSteps: 3 }, "strong"],
    ["two tool steps", { kind: "chat", text: "ok", toolSteps: 2 }, "cheap"],
    ["a long brief", { kind: "chat", text: "x ".repeat(400) }, "strong"],
    ["an English strategy request", { text: "Make me a content strategy for next month" }, "strong"],
    ["an English plan request", { text: "plan my week of posts" }, "strong"],
    ["a word that only contains plan", { text: "my planet is red" }, "cheap"],
    ["an Arabic plan request", { text: "اعمل لي خطة للحملة القادمة" }, "strong"],
    ["a Sorani plan request", { text: "پلانێکم بۆ مانگی داهاتوو دروست بکە" }, "strong"],
    ["long Sorani writing", { text: SORANI_LONG }, "strong"],
    ["short Sorani chat", { text: "ئەمڕۆ چەند ئۆردەر هەیە؟" }, "cheap"],
    ["a long article request", { text: "write an article about how our new shoes are made, with a friendly tone, a short story at the start, and a few quotes from the people who sew them" }, "strong"],
    ["a short article request", { text: "write an article" }, "cheap"],
  ];
  it.each(cases)("%s", (_name, task, tier) => {
    expect(autoTierOf(task).tier).toBe(tier);
  });
  it("a tool beats the kind, the kind beats the words", () => {
    expect(autoTierOf({ tool: "make_video", kind: "reply" }).why).toBe("tool:make_video");
    expect(autoTierOf({ kind: "caption", text: "x ".repeat(500) }).why).toBe("kind:caption");
  });
  it("tells Sorani from Arabic by its own letters", () => {
    expect(isSorani("ئەمڕۆ")).toBe(true);
    expect(isSorani("اليوم")).toBe(false);
  });
});

describe("autoModelFor: the model each tier gets, by plan", () => {
  const chat = { kind: "chat" as const, text: "how many orders today?" };
  const hard = { kind: "chat" as const, text: "make me a strategy for the month" };

  it("ordinary work goes to the cheap model once credit, a plan or the trial allows it", () => {
    for (const a of [CREDIT, TRIAL, BASIC, PRO, MAX]) expect(autoModelFor(chat, a)).toBe(DEEPSEEK);
  });
  it("no plan, no credit, no trial: the default chain (null), never a billed model", () => {
    expect(autoModelFor(chat, NONE)).toBeNull();
    expect(autoModelFor(hard, NONE)).toBeNull();
  });
  it("hard work gets Claude Opus 5.5 only where the plan opens it (the catalog's own gate)", () => {
    expect(autoModelFor(hard, MAX)).toBe(AUTO_STRONG);
    expect(autoModelFor({ kind: "video" }, MAX)).toBe("deepseek/deepseek-v4.1-flash");
  });
  it("hard work on a plan that does not open Opus falls to the cheap side: the standard Haiku (null), never a flash model for it", () => {
    for (const a of [CREDIT, TRIAL, BASIC, PRO]) expect(autoModelFor(hard, a)).toBeNull();
    expect(autoModelFor({ kind: "video" }, PRO)).toBe("deepseek/deepseek-v4.1-flash");
  });
  it("a Sorani turn stays on the standard Haiku on the cheap tier", () => {
    expect(autoModelFor({ text: "ئەمڕۆ چەند ئۆردەر هەیە؟" }, PRO)).toBeNull();
    expect(autoModelFor({ text: "hello", lang: "ckb" }, PRO)).toBeNull();
  });
  it("pictures and PDFs go to a cheap model that can read them", () => {
    expect(autoModelFor({ text: "what is this?", needs: ["image"] }, BASIC)).toBe("deepseek/deepseek-v4.1-flash");
    expect(autoModelFor({ text: "read this", needs: ["image", "file"] }, BASIC)).toBe("google/gemini-2.5-flash-lite");
    expect(autoModelFor({ text: "what is this?", needs: ["image"] }, NONE)).toBeNull();
  });
  it("Opus is used for hard work with files (it reads pictures and PDFs), not with a video it cannot read", () => {
    expect(autoModelFor({ text: "make a strategy from this", needs: ["file"] }, MAX)).toBe(AUTO_STRONG);
    expect(autoModelFor({ text: "make a strategy from this", needs: ["video"] }, MAX)).toBe("qwen/qwen3.7-flash");
  });
  it("only catalog models are ever returned", () => {
    for (const id of [...AUTO_CHEAP, AUTO_STRONG]) expect(id).toMatch(/\//);
  });
  it("a customer-text thread never gets a free model (none is chosen here)", () => {
    expect(autoModelFor(chat, { ...PRO, customerText: true })).toBe(DEEPSEEK);
  });
});

describe("autoEscalationFor: the model a cheap turn moves up to", () => {
  it("is Opus where the plan opens it, and nothing where it does not or the turn is on it already", () => {
    expect(autoEscalationFor(DEEPSEEK, {}, MAX)).toBe(AUTO_STRONG);
    expect(autoEscalationFor(null, {}, MAX)).toBe(AUTO_STRONG);
    expect(autoEscalationFor(AUTO_STRONG, {}, MAX)).toBeUndefined();
    expect(autoEscalationFor(DEEPSEEK, {}, PRO)).toBeUndefined();
    expect(autoEscalationFor(DEEPSEEK, {}, NONE)).toBeUndefined();
  });
});

describe("Auto in the choice: explicit choices win, the plan gate holds", () => {
  const chat = { kind: "chat" as const, text: "how many orders today?" };
  it("an explicit model of the thread beats the person's and the workspace's Auto", () => {
    expect(chooseChatModel({ thread: "openai/gpt-6-luna", user: AUTO_MODEL, workspace: AUTO_MODEL }, PRO, chat)).toBe("openai/gpt-6-luna");
  });
  it("an Auto thread beats the person's and the workspace's explicit model", () => {
    expect(chooseChatModel({ thread: AUTO_MODEL, user: "openai/gpt-6-luna", workspace: "qwen/qwen3.7-flash" }, PRO, chat)).toBe(DEEPSEEK);
  });
  it("the person's Auto beats the workspace's explicit model; the workspace's Auto is the last", () => {
    expect(chooseChatModel({ user: AUTO_MODEL, workspace: "qwen/qwen3.7-flash" }, PRO, chat)).toBe(DEEPSEEK);
    expect(chooseChatModel({ workspace: AUTO_MODEL }, PRO, chat)).toBe(DEEPSEEK);
  });
  it("a forbidden explicit model is skipped and the next choice, Auto, answers", () => {
    expect(chooseChatModel({ thread: "anthropic/claude-opus-5.5", workspace: AUTO_MODEL }, PRO, chat)).toBe(DEEPSEEK);
  });
  it("nothing chosen is still the default chain: Auto is never the default", () => {
    expect(chooseChatModel({}, MAX, chat)).toBeNull();
    expect(chooseChatModel({ thread: null, user: undefined, workspace: null }, MAX, { kind: "video" })).toBeNull();
  });
  it("Auto works the turn out: hard words reach Opus on Max, the cheap model on the same plan for a plain question", () => {
    expect(chooseChatModel({ thread: AUTO_MODEL }, MAX, { kind: "chat", text: "write me a strategy for ramadan" })).toBe(AUTO_STRONG);
    expect(chooseChatModel({ thread: AUTO_MODEL }, MAX, chat)).toBe(DEEPSEEK);
  });
  it("an AI video writer gets DeepSeek V4.1 Flash on every plan that allows it", () => {
    expect(chooseChatModel({ thread: AUTO_MODEL }, MAX, { kind: "video" })).toBe("deepseek/deepseek-v4.1-flash");
    expect(chooseChatModel({ thread: AUTO_MODEL }, PRO, { kind: "video" })).toBe("deepseek/deepseek-v4.1-flash");
  });
  it("Auto on a workspace with no plan and no credit is the default chain, not a failure", () => {
    expect(chooseChatModel({ thread: AUTO_MODEL }, NONE, chat)).toBeNull();
  });
  it("an Auto thread does not fall through to a later choice even when Auto itself ends on the default chain", () => {
    expect(chooseChatModel({ thread: AUTO_MODEL, workspace: "qwen/qwen3.7-flash" }, NONE, chat)).toBeNull();
  });
});

describe("Auto in the picker", () => {
  it("is kept as a thread choice for every workspace, a catalog id only when allowed, junk never", () => {
    expect(keptChoice(AUTO_MODEL, NONE)).toBe(AUTO_MODEL);
    expect(keptChoice("anthropic/claude-opus-5.5", PRO)).toBeNull();
    expect(keptChoice("nope", MAX)).toBeNull();
    expect(keptChoice(null, MAX)).toBeNull();
  });
  it("shows as the thread's current choice", () => {
    expect(pickerDtoOf(PRO, AUTO_MODEL).current).toBe(AUTO_MODEL);
    expect(pickerDtoOf(PRO, "qwen/qwen3.7-flash").current).toBe("qwen/qwen3.7-flash");
  });
  it("picking Auto sets it (no upgrade prompt); the list itself has no Auto model", () => {
    const dto = pickerDtoOf(NONE, null);
    expect(dto.models.some((m) => m.id === AUTO_MODEL)).toBe(false);
    expect(pickResult(dto.models, AUTO_MODEL)).toEqual({ kind: "set", id: AUTO_MODEL });
    expect(pickResult(dto.models, null)).toEqual({ kind: "set", id: null });
  });
});
