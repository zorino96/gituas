import { describe, expect, it } from "vitest";

import { compareVersion, isNewerVersion, isUnstableId, parseId } from "@/lib/ai/newest-best/family";

describe("model families and versions", () => {
  it("reads dotted versions in every id style the catalog uses", () => {
    expect(parseId("anthropic/claude-opus-5.5")).toMatchObject({ family: "anthropic/claude-opus-#", version: [5, 5] });
    expect(parseId("deepseek/deepseek-v4.1-flash")).toMatchObject({ family: "deepseek/deepseek-v#-flash", version: [4, 1] });
    expect(parseId("deepseek/deepseek-v4-flash")).toMatchObject({ family: "deepseek/deepseek-v#-flash", version: [4] });
    expect(parseId("qwen/qwen3.7-flash")).toMatchObject({ family: "qwen/qwen#-flash", version: [3, 7] });
    expect(parseId("openai/gpt-6.2-sol")).toMatchObject({ family: "openai/gpt-#-sol", version: [6, 2] });
    expect(parseId("google/gemini-nano-banana-2.1")).toMatchObject({ family: "google/gemini-nano-banana-#", version: [2, 1] });
    expect(parseId("google/gemini-3.8-flash")).toMatchObject({ family: "google/gemini-#-flash", version: [3, 8] });
    expect(parseId("google/gemini-2.5-flash-lite")).toMatchObject({ family: "google/gemini-#-flash-lite", version: [2, 5] });
    expect(parseId("openai/gpt-6-luna")).toMatchObject({ family: "openai/gpt-#-luna", version: [6] });
  });

  it("gives no family to variants, dated snapshots and unversioned ids", () => {
    expect(parseId("deepseek/deepseek-v4-flash:free").family).toBe("");
    expect(parseId("openai/gpt-6-20260101").family).toBe("");
    expect(parseId("openai/gpt-oss").family).toBe("");
    expect(parseId("nobody").family).toBe("");
  });

  it("compares versions numerically, not as text", () => {
    expect(compareVersion([4, 10], [4, 9])).toBeGreaterThan(0);
    expect(compareVersion([5], [5, 0])).toBe(0);
    expect(compareVersion([4, 1], [4])).toBeGreaterThan(0);
  });

  it("calls only a newer version of the SAME family newer", () => {
    expect(isNewerVersion("deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4.2-flash")).toBe(true);
    expect(isNewerVersion("deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4.1-flash")).toBe(false);
    expect(isNewerVersion("deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4-flash")).toBe(false);
    expect(isNewerVersion("deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v5-pro")).toBe(false);
    expect(isNewerVersion("anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.6")).toBe(false);
    expect(isNewerVersion("anthropic/claude-opus-5.5", "anthropic/claude-opus-5.10")).toBe(true);
  });

  it("flags unfinished builds", () => {
    expect(isUnstableId("google/gemini-4-flash-preview")).toBe(true);
    expect(isUnstableId("openai/gpt-7-exp")).toBe(true);
    expect(isUnstableId("anthropic/claude-opus-5.6")).toBe(false);
  });
});
