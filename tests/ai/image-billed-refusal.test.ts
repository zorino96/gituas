import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createImage, ImageError, UNREPORTED_REFUSAL_USD } from "@/lib/ai/image";

// A picture request that OpenRouter answers with HTTP 200 and words instead of a picture was billed: the error says how much.

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "or-test-key");
  vi.stubEnv("OPENROUTER_ENABLED", "");
  vi.stubEnv("AI_IMAGE_ENABLED", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const failure = async (res: Response): Promise<ImageError> => {
  vi.stubGlobal("fetch", vi.fn(async () => res));
  const e = await createImage({ prompt: "a red shoe on a table", shape: "square" }).then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ImageError);
  return e as ImageError;
};
const words = (usage?: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: "I cannot make that." } }], ...(usage ? { usage } : {}) }), { status: 200 });

describe("a picture answered with words", () => {
  it("carries the reported cost", async () => {
    const e = await failure(words({ cost: 0.0391 }));
    expect(e.kind).toBe("refused");
    expect(e.billedUsd).toBe(0.0391);
  });

  it("is taken to cost a fixed amount when no cost is reported", async () => {
    expect(UNREPORTED_REFUSAL_USD).toBe(0.02);
    expect((await failure(words())).billedUsd).toBe(UNREPORTED_REFUSAL_USD);
    expect((await failure(words({ cost: "n/a" }))).billedUsd).toBe(UNREPORTED_REFUSAL_USD);
  });

  it("is not billed when no model answered: an error in the body of an HTTP 200, or a body that cannot be read", async () => {
    const bodies = [JSON.stringify({ error: { code: 502, message: "provider down" } }), JSON.stringify({ choices: [] }), JSON.stringify({ choices: [{ error: { code: 502 }, message: { content: "" } }] }), "not json", ""];
    for (const body of bodies) {
      const e = await failure(new Response(body, { status: 200 }));
      expect([e.kind, e.billedUsd], body).toEqual(["busy", undefined]);
    }
    // A cost that is reported is booked all the same.
    expect((await failure(new Response(JSON.stringify({ error: { code: 502 }, usage: { cost: 0.01 } }), { status: 200 }))).billedUsd).toBe(0.01);
  });

  it("an HTTP error was not billed", async () => {
    for (const status of [400, 402, 429, 500]) expect((await failure(new Response("{}", { status }))).billedUsd, String(status)).toBeUndefined();
  });
});
