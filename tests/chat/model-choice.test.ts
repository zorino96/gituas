import { describe, expect, it } from "vitest";

import { autoOnly, chooseChatModel, modelPickerOn } from "@/lib/chat/model-choice";

const paid = { plan: "PRO" as const, hasCredit: false };
const none = { plan: null, hasCredit: false };

describe("chooseChatModel", () => {
  it("thread beats user beats workspace", () => {
    expect(chooseChatModel({ thread: "openai/gpt-6-luna", user: "qwen/qwen3.7-flash", workspace: "deepseek/deepseek-v4-flash" }, paid)).toBe("openai/gpt-6-luna");
    expect(chooseChatModel({ user: "qwen/qwen3.7-flash", workspace: "deepseek/deepseek-v4-flash" }, paid)).toBe("qwen/qwen3.7-flash");
    expect(chooseChatModel({ workspace: "deepseek/deepseek-v4-flash" }, paid)).toBe("deepseek/deepseek-v4-flash");
  });
  it("skips unknown and forbidden ids and falls back", () => {
    expect(chooseChatModel({ thread: "nope/unknown", user: "anthropic/claude-sonnet-5.5", workspace: "qwen/qwen3.7-flash" }, { plan: "BASIC", hasCredit: false })).toBe("qwen/qwen3.7-flash");
  });
  it("null when nothing is chosen or the workspace has no plan and no credit", () => {
    expect(chooseChatModel({}, paid)).toBeNull();
    expect(chooseChatModel({ thread: "qwen/qwen3.7-flash" }, none)).toBeNull();
  });
});

describe("autoOnly", () => {
  it("AI_MODEL_PICKER=auto hides the picker and runs Auto in the background", () => {
    expect(autoOnly({ AI_MODEL_PICKER: "auto" })).toBe(true);
    expect(modelPickerOn({ AI_MODEL_PICKER: "auto" })).toBe(false);
    expect(autoOnly({})).toBe(false);
  });
});

describe("modelPickerOn", () => {
  it("AI_MODEL_PICKER=0 switches every person's choice off; anything else leaves it on", () => {
    expect(modelPickerOn({ AI_MODEL_PICKER: "0" })).toBe(false);
    expect(modelPickerOn({})).toBe(true);
    expect(modelPickerOn({ AI_MODEL_PICKER: "1" })).toBe(true);
  });
});
