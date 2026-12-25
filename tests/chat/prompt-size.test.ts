// Claude Haiku 5.5 costs five times more over 100,000 prompt tokens: near that line a turn reads its oldest tool results in short.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const store = vi.hoisted(() => ({
  loadMessages: vi.fn(),
  runsOfThread: vi.fn(),
  appendMessage: vi.fn(),
  updateMessage: vi.fn(),
  setTaintedSeq: vi.fn(),
}));
vi.mock("@/lib/chat/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/store")>()), ...store }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/chat/confirm", () => ({ currentAccounts: () => ({}), executeClaimedRun: vi.fn(), toolCtx: () => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 100_000 }) }));
vi.mock("@/lib/ai/attachments", () => ({ turnContent: async (text: string) => ({ content: text, untrusted: false, unseen: [] }) }));
vi.mock("@/lib/chat/system", () => ({ systemPrompt: () => "system", hasProfileState: () => false }));

import { messagesTokens } from "@/lib/ai/chat";
import type { ChatMsg, ChatStepResult } from "@/lib/ai/chat";
import { runTurn, type TurnDeps } from "@/lib/chat/loop";
import { PROMPT_TARGET_TOKENS, SHORTENED_MARK, shortenToolResults } from "@/lib/chat/prompt-size";
import { defineRead, type ChatEvent } from "@/lib/chat/types";
import type { ChatThread } from "@/lib/chat/store";

const long = (c: string) => c.repeat(20_000);
const short = (c: string) => `${c.repeat(1_500)}\n${SHORTENED_MARK}`;
const call = (id: string): ChatMsg => ({ role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "ping", arguments: "{}" } }] });
const result = (id: string, content: string): ChatMsg => ({ role: "tool", tool_call_id: id, content });
/** system, the owner's message, then three steps of one long result each. */
const turnOf = (): ChatMsg[] => [{ role: "system", content: long("s") }, { role: "user", content: long("u") }, call("1"), result("1", long("a")), call("2"), result("2", long("b")), call("3"), result("3", long("c"))];
const contents = (m: ChatMsg[]) => m.map((x) => x.content);

describe("shortenToolResults", () => {
  it("changes nothing for a prompt up to the line: the very same list", () => {
    const m = turnOf();
    const bytes = JSON.stringify(m);
    expect(PROMPT_TARGET_TOKENS).toBe(90_000);
    expect(shortenToolResults(m, PROMPT_TARGET_TOKENS)).toBe(m);
    expect(JSON.stringify(m)).toBe(bytes);
  });

  it("cuts the oldest result first, and only as many as needed", () => {
    const m = turnOf();
    const out = shortenToolResults(m, PROMPT_TARGET_TOKENS + 100);
    expect(out[3].content).toBe(short("a"));
    expect(out[5]).toBe(m[5]);
    expect(out[7]).toBe(m[7]);
    // The list given is not changed.
    expect(m[3].content).toBe(long("a"));
  });

  it("never cuts the last step's results, the system prompt or the owner's message, even when it still does not fit", () => {
    const m = turnOf();
    const out = shortenToolResults(m, 500_000);
    expect(contents(out)).toEqual([long("s"), long("u"), null, short("a"), null, short("b"), null, long("c")]);
  });

  it("keeps all the results of a last step with several calls", () => {
    const m: ChatMsg[] = [...turnOf(), result("3b", long("d"))];
    const out = shortenToolResults(m, 500_000);
    expect(out[7].content).toBe(long("c"));
    expect(out[8].content).toBe(long("d"));
  });

  it("leaves a short result and an already shortened one as they are, and never cuts an emoji in half", () => {
    const m: ChatMsg[] = [call("1"), result("1", "ok"), call("2"), result("2", `${"a".repeat(1_499)}😀${"a".repeat(5_000)}`), call("3"), result("3", "ok")];
    const out = shortenToolResults(m, 500_000);
    expect(out[1]).toBe(m[1]);
    expect(out[3].content).toBe(`${"a".repeat(1_499)}\n${SHORTENED_MARK}`);
    expect(shortenToolResults(out, 500_000)[3]).toBe(out[3]);
  });
});

const doc = defineRead({
  name: "ping",
  description: "a read",
  schema: z.object({}).strict(),
  kinds: ["shop"],
  permission: "read",
  risk: "read",
  label: () => "reading",
  run: async () => ({ data: { one: "x".repeat(11_000), two: "y".repeat(11_000) }, document: true }),
});

/** A turn in which the model reads the long document `reads` times; the provider counts `counted[i]` prompt tokens for call i. */
async function turn(counted: number[], model?: string) {
  const sent: ChatMsg[][] = [];
  const events: ChatEvent[] = [];
  const step = async (o: { messages: ChatMsg[] }): Promise<ChatStepResult> => {
    const i = sent.length;
    sent.push(o.messages.slice());
    const more = i < counted.length - 1;
    return { text: more ? "" : "Done.", toolCalls: more ? [{ id: "c", name: "ping", args: "{}" }] : [], model: "main/haiku", usage: { in: counted[i], out: 10 }, finish: null };
  };
  const deps: TurnDeps = { step: step as never, tools: [doc], snapshot: async () => ({ state: {}, uiNames: {}, features: {} as never }), now: Date.now, ...(model ? { model } : {}) };
  await runTurn(
    { actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }, thread: { id: "th1", taintedSeq: 0 } as ChatThread, text: "read it", attachments: [], review: false, autonomy: "ASK", ownerFacts: [], emit: (e) => events.push(e) },
    deps,
  );
  return sent.map((m) => m.filter((x) => x.role === "tool").map((x) => x.content as string));
}

describe("the loop", () => {
  beforeEach(() => {
    let n = 0;
    store.loadMessages.mockResolvedValue([]);
    store.runsOfThread.mockResolvedValue([]);
    store.appendMessage.mockReset().mockImplementation(async (_t: string, m: { role: string; content: string; meta?: unknown }) => ({ id: `m${++n}`, seq: n, role: m.role, content: m.content ?? "", meta: m.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
    store.updateMessage.mockImplementation(async (id: string, patch: { meta?: unknown }) => ({ id, seq: 9, role: "assistant", content: "", meta: patch.meta ?? null, toolCalls: null, toolCallId: null, tainted: false, createdAt: new Date() }));
    store.setTaintedSeq.mockResolvedValue(undefined);
  });

  it("sends every result whole while the prompt stays under the line", async () => {
    const sent = await turn([20_000, 31_000, 42_000, 53_000]);
    expect(sent[3]).toHaveLength(3);
    expect(sent[3].every((c) => c.length > 22_000 && !c.includes(SHORTENED_MARK))).toBe(true);
  });

  it("goes by the tokens the provider counted: near the line the older results are read in short, the saved rows stay whole", async () => {
    const sent = await turn([70_000, 84_000, 95_000, 96_000]);
    // Call 2: 84,000 counted plus the last result (about 7,500) is over the line, so the older result is cut; the last one never is.
    expect(sent[2][0]).toContain(SHORTENED_MARK);
    expect(sent[2][0].length).toBeLessThan(1_600);
    expect(sent[2][1]).not.toContain(SHORTENED_MARK);
    expect(sent[3].map((c) => c.includes(SHORTENED_MARK))).toEqual([true, true, false]);
    const saved = store.appendMessage.mock.calls.map((c) => c[1] as { role: string; content: string }).filter((m) => m.role === "tool");
    expect(saved).toHaveLength(3);
    expect(saved.every((m) => m.content.length > 22_000)).toBe(true);
  });

  it("leaves everything whole for another model the person picked: only Haiku has the dearer price of a long prompt", async () => {
    const sent = await turn([70_000, 84_000, 95_000, 96_000], "openai/gpt-5");
    expect(sent.flat().some((c) => c.includes(SHORTENED_MARK))).toBe(false);
    expect((await turn([70_000, 84_000, 95_000, 96_000], "anthropic/claude-haiku-5.5"))[2][0]).toContain(SHORTENED_MARK);
  });

  it("guesses the length by the script: English and JSON at three characters a token, Kurdish higher", () => {
    const said = (content: string) => messagesTokens([{ role: "user", content }]);
    expect(said("x".repeat(30_000))).toBeLessThan(10_100);
    expect(said("ک".repeat(30_000))).toBeGreaterThan(13_000);
  });
});
