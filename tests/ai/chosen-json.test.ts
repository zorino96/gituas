import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChosenReplyError, chosenAllows, chosenJson } from "@/lib/ai/chosen";

const MODEL = "deepseek/deepseek-v4-flash";
const call = { system: "write", user: "a video", strength: "strong" as const, maxTokens: 900 };
const reply = (content: string, extra: object = {}) => new Response(JSON.stringify({ model: "deepseek/deepseek-v4-flash-20260101", choices: [{ message: { content } }], usage: { prompt_tokens: 1200, completion_tokens: 300, cost: 0.00042 }, ...extra }), { status: 200 });

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("chosenJson", () => {
  it("asks OpenRouter for the chosen model with the usage cost switched on and returns the JSON and the reply's own cost", async () => {
    const fetchMock = vi.fn(async () => reply('{"a":1}'));
    vi.stubGlobal("fetch", fetchMock);
    const out = await chosenJson(call, 10_000, MODEL, "t1");
    expect(out).toMatchObject({ data: { a: 1 }, usage: { in: 1200, out: 300 }, costUsd: 0.00042 });
    expect(out.model).toBe("or/deepseek/deepseek-v4-flash-20260101");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer sk-or-test");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: MODEL, stream: false, usage: { include: true } });
    expect(body.user).toMatch(/^gt_/);
    expect(body.messages[0].content).toContain("Reply with one JSON object only.");
  });

  it("sends the reference pictures as image parts", async () => {
    const fetchMock = vi.fn(async () => reply("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await chosenJson({ ...call, images: ["data:image/png;base64,AAAA"] }, 10_000, "qwen/qwen3.7-flash", "t1");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.messages[1].content).toEqual([{ type: "text", text: "a video" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }]);
  });

  it("reports an HTTP failure by its status only", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { type: "rate_limit", message: "echo of the prompt" } }), { status: 429 })));
    await expect(chosenJson(call, 10_000, MODEL, "t1")).rejects.toThrow(/^HTTP 429 rate_limit$/);
  });

  it("an unusable reply carries what it cost, so it can be booked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply("sorry, I cannot")));
    const e = await chosenJson(call, 10_000, MODEL, "t1").catch((x) => x);
    expect(e).toBeInstanceOf(ChosenReplyError);
    expect(e).toMatchObject({ usage: { in: 1200, out: 300 }, costUsd: 0.00042 });
    vi.stubGlobal("fetch", vi.fn(async () => reply("")));
    await expect(chosenJson(call, 10_000, MODEL, "t1")).rejects.toBeInstanceOf(ChosenReplyError);
  });
});

describe("chosenAllows", () => {
  it("needs a catalog model, and one that can see for a call with pictures", () => {
    expect(chosenAllows({}, MODEL)).toBe(true);
    expect(chosenAllows({}, undefined)).toBe(false);
    expect(chosenAllows({}, "nope/unknown")).toBe(false);
    expect(chosenAllows({ images: ["x"] }, MODEL)).toBe(false);
    expect(chosenAllows({ images: ["x"] }, "qwen/qwen3.7-flash")).toBe(true);
  });
});
