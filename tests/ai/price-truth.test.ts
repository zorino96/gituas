// What is booked must be what is paid: Haiku 5.5's dearer price for a long prompt, DeepSeek at its own price, OpenRouter's fee on the
// costs it reports, and the tool definitions in the guess for a chat call that timed out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => (await import("./fake-billing-db")).fakeDbModule());

import { chatStep, stepCostMicro, type ChatToolSpec } from "@/lib/ai/chat";
import { CREDIT_PAID, recordCostUsd, recordSpend, TOTAL } from "@/lib/ai/meter";
import { deepseekMicroUsd, HAIKU_LONG_PROMPT_TOKENS, microUsd, OPENROUTER_FEE, toolTokens } from "@/lib/ai/models";
import { completeJson, resetAiCooling } from "@/lib/ai/provider";
import { count, onPlan, reset } from "./fake-billing-db";

const meter = { scope: "t1" };
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const env = { ...process.env };

beforeEach(() => {
  reset(onPlan("BASIC"));
  resetAiCooling();
  for (const k of ["KURDGG_API_KEY", "ALT_AI_BASE_URL", "ALT_AI_API_KEY", "ALT_AI_MODELS", "OPENROUTER_API_KEY", "AI_PRICE_SCALE", "AI_ORDER", "DEEPSEEK_MODEL", "DEEPSEEK_MODEL_PRO", "AI_FALLBACK_ENABLED"]) delete process.env[k];
});
afterEach(() => {
  process.env = { ...env };
  vi.unstubAllGlobals();
});

describe("Claude Haiku 5.5 is priced by the length of the prompt", () => {
  it("books the low price up to 100,000 prompt tokens and the dearer one, for all tokens, above", () => {
    expect(HAIKU_LONG_PROMPT_TOKENS).toBe(100_000);
    expect(microUsd("haiku", 100_000, 1000)).toBe(100_000 * 0.1 + 1000 * 0.5);
    expect(microUsd("haiku", 100_001, 1000)).toBe(Math.ceil(100_001 * 0.5 + 1000 * 2.5));
  });

  it("leaves Opus at one price, and a long answer to a short prompt at the low one", () => {
    expect(microUsd("opus", 100_001, 1000)).toBe(100_001 * 5 + 1000 * 25);
    expect(microUsd("haiku", 1000, 200_000)).toBe(100 + 100_000);
  });

  it("is what a booked call and a chat step cost", async () => {
    expect(await recordSpend(meter, "haiku", 150_000, 1000)).toBe(77_500);
    expect(count(TOTAL)).toBe(77_500);
    expect(stepCostMicro({ usage: { in: 150_000, out: 1000 }, model: "main/claude-haiku-5-5" })).toBe(77_500);
  });
});

describe("DeepSeek is booked at its own peak price", () => {
  it("flash and pro, and a name that is not flash as the pro one", () => {
    expect(deepseekMicroUsd("deepseek-flash", 10_000, 1000)).toBe(3000 + 1200);
    expect(deepseekMicroUsd("deepseek-v4-pro", 10_000, 1000)).toBe(13_200 + 3960);
    expect(deepseekMicroUsd("deepseek-next", 10_000, 1000)).toBe(13_200 + 3960);
    expect(deepseekMicroUsd("deepseek/deepseek-flash", 10_000, 1000)).toBe(4200);
    // No long-prompt price of its own, and a discount meant for the gateway's rates never lowers it.
    expect(deepseekMicroUsd("deepseek-flash", 200_000, 0)).toBe(60_000);
    process.env.AI_PRICE_SCALE = "0.6";
    expect(deepseekMicroUsd("deepseek-flash", 10_000, 1000)).toBe(4200);
  });

  it("counts on the workspace's rows as a Haiku call, never as Opus", async () => {
    await recordSpend(meter, "haiku", 10_000, 1000, "deepseek-flash");
    expect(count(TOTAL)).toBe(4200);
    expect(count("ai_micro_opus")).toBe(0);
  });

  it("in a JSON call", async () => {
    process.env.DEEPSEEK_API_KEY = "k";
    vi.stubGlobal("fetch", vi.fn(async () => ok({ choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 10_000, completion_tokens: 1000 } })));
    await completeJson({ system: "s", user: "u", strength: "fast", meter });
    expect(count(TOTAL)).toBe(4200);
  });

  it("in a chat call", async () => {
    process.env.DEEPSEEK_API_KEY = "k";
    process.env.AI_ORDER = "deepseek";
    vi.stubGlobal("fetch", vi.fn(async () => ok({ choices: [{ message: { content: "x" } }], usage: { prompt_tokens: 10_000, completion_tokens: 1000 } })));
    const r = await chatStep({ messages: [{ role: "user", content: "hi" }], tools: [], deadlineAt: Date.now() + 30_000, meter });
    expect(count(TOTAL)).toBe(4200);
    expect(stepCostMicro(r)).toBe(4200);
  });
});

describe("OpenRouter's fee on a cost it reported", () => {
  it("is added when the cost is OpenRouter's and only then, rounded up without float noise", async () => {
    expect(OPENROUTER_FEE).toBe(0.055);
    expect(await recordCostUsd(meter, 0.01, { openrouter: true })).toBe(10_550);
    expect(await recordCostUsd(meter, 0.1, { openrouter: true })).toBe(105_500);
    expect(await recordCostUsd(meter, 0.01)).toBe(10_000);
    expect(count(TOTAL)).toBe(126_050);
    expect(count(CREDIT_PAID)).toBe(0);
    expect(await recordCostUsd(meter, 0, { openrouter: true })).toBe(1);
  });
});

describe("a chat call that timed out", () => {
  it("is guessed with the tool definitions, at 4 characters a token", async () => {
    process.env.KURDGG_API_KEY = "k";
    process.env.AI_ORDER = "main";
    const tools: ChatToolSpec[] = [{ type: "function", function: { name: "a", description: "d".repeat(400_000), parameters: {} } }];
    expect(toolTokens(tools)).toBe(Math.ceil(JSON.stringify(tools).length / 4));
    expect(toolTokens([])).toBe(0);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }),
    );
    await expect(chatStep({ messages: [{ role: "user", content: "hi" }], tools, deadlineAt: Date.now() + 60_000, meter })).rejects.toThrow(/timeout/);
    // Over 100,000 prompt tokens by the tools alone: the dearer price, for the prompt and the 800 guessed output tokens.
    expect(count(TOTAL)).toBeGreaterThan(toolTokens(tools) * 0.5 + 800 * 2.5);
    expect(count(TOTAL)).toBeLessThan((toolTokens(tools) + 100) * 0.5 + 800 * 2.5);
  });
});
