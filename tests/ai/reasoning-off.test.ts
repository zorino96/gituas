import { describe, expect, it } from "vitest";

import { openrouterExtra, reasoningFor } from "@/lib/ai/openrouter";

// DeepSeek V4 spent the whole max_tokens on thinking and answered nothing ("empty reply"): product research failed for a real shop
// five times in two days (December 2026). Its reasoning is switched off; every other model keeps its own default.
describe("reasoning switched off for DeepSeek on OpenRouter", () => {
  it("only for DeepSeek models", () => {
    expect(reasoningFor("deepseek/deepseek-v4.1-flash")).toEqual({ reasoning: { enabled: false } });
    expect(reasoningFor("anthropic/claude-haiku-5.5")).toEqual({});
    expect(reasoningFor("google/gemini-3.8-flash")).toEqual({});
    expect(reasoningFor(undefined)).toEqual({});
  });
  it("goes into the request body with the usage accounting", () => {
    expect(openrouterExtra("t1", "deepseek/deepseek-v4-flash")).toMatchObject({ usage: { include: true }, reasoning: { enabled: false } });
    expect(openrouterExtra("t1", "openai/gpt-6-luna")).not.toHaveProperty("reasoning");
  });
});
