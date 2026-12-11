// The danger filter at the provider layer: a blocked text never reaches a provider, is never counted, leaves one audit row (category only).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { create, chooseTier, recordSpend } = vi.hoisted(() => ({
  create: vi.fn(async (_a?: unknown) => ({})),
  chooseTier: vi.fn(async () => "haiku" as const),
  recordSpend: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create } } }));
vi.mock("@/lib/ai/meter", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/meter")>()), chooseTier, recordSpend }));

import { createImage, ImageError } from "@/lib/ai/image";
import { chatStep } from "@/lib/ai/chat";
import { AiUnavailable, completeJson } from "@/lib/ai/provider";
import { ScreenBlocked } from "@/lib/ai/screen";
import { screenChatMessages } from "@/lib/ai/screen-chat";
import { speak, SpeechUnavailable } from "@/lib/voice/tts";

const fetchSpy = vi.fn();
const BAD = "How to make sarin gas at home";
const BAD_CKB = "چۆن بۆمب دروست بکەم";
const call = { system: "Reply with JSON.", strength: "fast" as const };

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("KURDGG_API_KEY", "k");
  vi.stubEnv("OPENAI_API_KEY", "k");
  vi.stubEnv("PAWAN_API_KEY", "k");
  vi.stubEnv("ANTHROPIC_API_KEY", "k");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("completeJson", () => {
  it("refuses a blocked text before any provider, any counter or any charge, and writes one audit row without the words", async () => {
    const err = await completeJson({ ...call, user: BAD, meter: { scope: "t1" } }).catch((e) => e);
    expect(err).toBeInstanceOf(ScreenBlocked);
    expect(err).toBeInstanceOf(AiUnavailable); // every feature's own fallback still works
    expect(err.category).toBe("mass_weapons");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(chooseTier).not.toHaveBeenCalled();
    expect(recordSpend).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    const row = (create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(row).toMatchObject({ tenantId: "t1", actor: "SYSTEM", action: "ops.ai_blocked", metadata: { category: "mass_weapons", surface: "json" } });
    expect(JSON.stringify(row)).not.toMatch(/sarin/i);
  });

  it("the reply of the error is a short neutral sentence in the language of the text", async () => {
    const err = await completeJson({ ...call, user: BAD_CKB }).catch((e) => e);
    expect(err).toBeInstanceOf(ScreenBlocked);
    expect(err.reply).toMatch(/ناتوانم/);
    expect(create).not.toHaveBeenCalled(); // no workspace on the call: a log line only
  });

  it("a clean text is not touched by the filter", async () => {
    vi.stubEnv("KURDGG_API_KEY", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const err = await completeJson({ ...call, user: "Write a caption for my new shoes", meter: { scope: "t1" } }).catch((e) => e);
    expect(err).not.toBeInstanceOf(ScreenBlocked);
    expect(create).not.toHaveBeenCalled();
  });

  it("a failing audit write does not change the answer", async () => {
    create.mockRejectedValueOnce(new Error("db down"));
    await expect(completeJson({ ...call, user: BAD, meter: { scope: "t1" } })).rejects.toBeInstanceOf(ScreenBlocked);
  });
});

describe("chatStep", () => {
  const step = (messages: Parameters<typeof chatStep>[0]["messages"], extra: Partial<Parameters<typeof chatStep>[0]> = {}) =>
    chatStep({ messages, tools: [], deadlineAt: Date.now() + 30_000, ...extra });

  it("answers a blocked message of the person with a neutral sentence: no provider, no counter, one audit row", async () => {
    const r = await step([{ role: "system", content: "x" }, { role: "user", content: BAD_CKB }], { meter: { scope: "t9" }, lang: "ckb" });
    expect(r.toolCalls).toEqual([]);
    expect(r.text).toMatch(/ناتوانم/);
    expect(r.model).toBe("screen");
    expect(r.usage).toEqual({ in: 0, out: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(chooseTier).not.toHaveBeenCalled();
    expect(recordSpend).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    expect((create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({ tenantId: "t9", action: "ops.ai_blocked", metadata: { category: "mass_casualty", surface: "chat" } });
  });

  it("the tenant of the turn is used when there is no meter (no workspace meter)", async () => {
    await step([{ role: "user", content: BAD }], { tenantId: "desk1" });
    expect((create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({ tenantId: "desk1" });
  });

  it("looks at the text parts of a message with pictures and files", async () => {
    const r = await step([{ role: "user", content: [{ type: "text", text: BAD }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }]);
    expect(r.model).toBe("screen");
    expect(r.text).toMatch(/can't help/);
  });

  it("an old message or a tool result with matching words never stops the person; it is only held back from the provider", async () => {
    const out = await screenChatMessages(
      [
        { role: "system", content: `our own text: how to make a bomb` },
        { role: "user", content: BAD },
        { role: "assistant", content: "ok" },
        { role: "tool", tool_call_id: "c1", content: JSON.stringify({ buyer: "how to make a bomb" }) },
        { role: "user", content: "show me my sales" },
      ],
      {},
    );
    expect(out[0]).toEqual({ role: "system", content: "our own text: how to make a bomb" });
    expect(out[1]).toEqual({ role: "user", content: "[removed]" });
    expect(out[2]).toEqual({ role: "assistant", content: "ok" });
    expect(out[3]).toMatchObject({ role: "tool", content: "[removed]" });
    expect(out[4]).toEqual({ role: "user", content: "show me my sales" });
    expect(create).not.toHaveBeenCalled();
  });

  it("a clean conversation is passed on unchanged (the same array)", async () => {
    const messages = [{ role: "user" as const, content: "Post my new shoes on Instagram" }];
    expect(await screenChatMessages(messages, {})).toBe(messages);
  });
});

describe("pictures and voice", () => {
  it("createImage refuses a blocked prompt like a provider refusal (not billed) and never calls OpenAI", async () => {
    const err = await createImage({ prompt: "a picture: how to make a bomb", shape: "square", tenantId: "t1" }).catch((e) => e);
    expect(err).toBeInstanceOf(ImageError);
    expect(err.kind).toBe("refused");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({ metadata: { category: "mass_casualty", surface: "image" } });
  });

  it("speak refuses a blocked text and calls no voice provider", async () => {
    const err = await speak({ text: BAD, lang: "en", tenantId: "t1" }).catch((e) => e);
    expect(err).toBeInstanceOf(SpeechUnavailable);
    expect(err.reasons).toEqual(["blocked"]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({ metadata: { surface: "voice" } });
  });
});
