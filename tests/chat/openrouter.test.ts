import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  usage: new Map<string, number>(),
  tenant: { kind: "MERCHANT", aiCreditUsd: 0 as number | null, aiStarterGrantedAt: new Date() as Date | null, gituasPlan: null as string | null, gituasPaidUntil: null as Date | null },
}));

vi.mock("@/lib/db", () => ({
  db: {
    usage: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string; month: string; metric: { in: string[] } } }) =>
        where.metric.in.filter((m) => st.usage.has(`${where.tenantId}|${where.month}|${m}`)).map((metric) => ({ metric, count: st.usage.get(`${where.tenantId}|${where.month}|${metric}`)! })),
      ),
      upsert: vi.fn(async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
        const w = where.tenantId_month_metric;
        const k = `${w.tenantId}|${w.month}|${w.metric}`;
        st.usage.set(k, st.usage.has(k) ? st.usage.get(k)! + update.count.increment : create.count);
      }),
    },
    store: { findMany: vi.fn(async () => []) },
    tenant: { findUnique: vi.fn(async () => ({ ...st.tenant })) },
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
      const q = strings.join("?");
      if (q.includes("GREATEST")) {
        st.tenant.aiCreditUsd = Math.max(0, (st.tenant.aiCreditUsd ?? 0) - (v[0] as number));
        return 1;
      }
      return 0;
    }),
  },
}));

import { chatStep, chatTargets, isFreeModel, parseChatReply, stepCostMicro } from "@/lib/ai/chat";
import { TOTAL } from "@/lib/ai/meter";
import { cleanModel, mayUseOpenrouter, openrouterConfigured, openrouterDefaultModel, openrouterExtra, openrouterHeaders, openrouterUser } from "@/lib/ai/openrouter";
import { resetAiCooling } from "@/lib/ai/provider";
import { monthKey } from "@/lib/billing/month";
import { TOPUP_MARGIN } from "@/lib/billing/prices";

const TOOL = [{ type: "function" as const, function: { name: "get_orders_count", description: "x", parameters: { type: "object", properties: {} } } }];
const MODEL = "openai/gpt-5-mini";
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const spent = () => st.usage.get(`t1|${monthKey()}|${TOTAL}`) ?? 0;
const ask = (extra: Record<string, unknown> = {}) =>
  chatStep({ messages: [{ role: "user", content: "hi" }], tools: TOOL, deadlineAt: Date.now() + 30_000, meter: { scope: "t1" }, model: MODEL, ...extra });

const env = { ...process.env };
beforeEach(() => {
  resetAiCooling();
  st.usage.clear();
  st.tenant = { kind: "MERCHANT", aiCreditUsd: 0, aiStarterGrantedAt: new Date(), gituasPlan: "BASIC", gituasPaidUntil: new Date(Date.now() + 86_400_000) };
  process.env.KURDGG_API_KEY = "k";
  process.env.KURDGG_BASE_URL = "https://gw.example/v1";
  process.env.OPENROUTER_API_KEY = "sk-or-secret";
  delete process.env.OPENROUTER_ENABLED;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.ALT_AI_BASE_URL;
  delete process.env.ALT_AI_API_KEY;
  delete process.env.ALT_AI_MODELS;
  process.env.AI_ORDER = "main";
});
afterEach(() => {
  process.env = { ...env };
  vi.unstubAllGlobals();
});

describe("parseChatReply cost", () => {
  it("reads usage.cost from a JSON body and from the last streamed chunk, else null", () => {
    expect(parseChatReply(JSON.stringify({ usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.0123 }, choices: [{ message: { content: "a" } }] })).costUsd).toBe(0.0123);
    const sse = [": OPENROUTER PROCESSING", 'data: {"choices":[{"delta":{"content":"a"}}]}', 'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"cost":0.5}}', "data: [DONE]"].join("\n");
    expect(parseChatReply(sse)).toMatchObject({ text: "a", costUsd: 0.5 });
    expect(parseChatReply(JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 }, choices: [{ message: { content: "a" } }] })).costUsd).toBeNull();
    expect(parseChatReply(JSON.stringify({ usage: { cost: 0 }, choices: [{ message: { content: "a" } }] })).costUsd).toBeNull();
  });
});

describe("OpenRouter target", () => {
  it("is absent without a key or a chosen model, so the list is unchanged", () => {
    const base = chatTargets().map((t) => t.key);
    expect(chatTargets(undefined, true, { model: MODEL, scope: "t1" }).map((t) => t.key)).toEqual([`or:${MODEL}`, ...base]);
    expect(chatTargets(undefined, true, { scope: "t1" }).map((t) => t.key)).toEqual(base);
    delete process.env.OPENROUTER_API_KEY;
    expect(chatTargets(undefined, true, { model: MODEL, scope: "t1" }).map((t) => t.key)).toEqual(base);
    process.env.OPENROUTER_API_KEY = "k";
    process.env.OPENROUTER_ENABLED = "0";
    expect(chatTargets(undefined, true, { model: MODEL, scope: "t1" }).map((t) => t.key)).toEqual(base);
  });

  it("treats :free models as free and refuses odd model names", () => {
    expect(isFreeModel("meta-llama/llama-3.3-70b-instruct:free")).toBe(true);
    expect(isFreeModel(MODEL)).toBe(false);
    expect(chatTargets(undefined, false, { model: "meta-llama/x:free", scope: "t1" }).some((t) => t.key.startsWith("or:"))).toBe(false);
    expect(cleanModel("../etc")).toBeNull();
    expect(cleanModel("a/b c")).toBeNull();
    expect(cleanModel(MODEL)).toBe(MODEL);
  });

  it("sends a hash, never the workspace id", () => {
    const u = openrouterUser("t1")!;
    expect(u).toMatch(/^gt_[0-9a-f]{24}$/);
    expect(u).not.toContain("t1");
    expect(openrouterUser(undefined)).toBeUndefined();
  });
});

describe("chatStep with attachment parts", () => {
  const withImage = [{ role: "user" as const, content: [{ type: "text" as const, text: "look" }, { type: "image_url" as const, image_url: { url: "data:image/jpeg;base64,AAAA" } }] }];
  it("sends the parts to the chosen OpenRouter model and only the text to the default chain", async () => {
    const fetchMock = vi.fn(async () => ok({ model: MODEL, usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.01 }, choices: [{ message: { content: "ok" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    await ask({ messages: withImage });
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).messages[0].content).toEqual(withImage[0].content);
    fetchMock.mockClear();
    await ask({ messages: withImage, model: undefined });
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).messages[0].content).toBe("look");
  });
});

describe("chatStep through OpenRouter", () => {
  it("posts the right body and headers, parses text and tool calls, and books usage.cost", async () => {
    const fetchMock = vi.fn(async () => ok({ model: MODEL, usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.01 }, choices: [{ finish_reason: "tool_calls", message: { tool_calls: [{ id: "c1", function: { name: "get_orders_count", arguments: "{}" } }] } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await ask();
    expect(r.toolCalls).toEqual([{ id: "c1", name: "get_orders_count", args: "{}" }]);
    expect(r.costUsd).toBe(0.01);
    expect(r.model.startsWith(`or:${MODEL}/`)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-or-secret");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: MODEL, usage: { include: true }, tool_choice: "auto", stream: false });
    expect(body.user).toBe(openrouterUser("t1"));
    expect(body.tools).toEqual(TOOL);
    expect(spent()).toBe(10_550); // the reported 0.01 USD and OpenRouter's 5.5 % on the credit
  });

  it("spends the allowance up to the optional share first, then top-up credit at cost +30 % (the reserve is kept), never below zero", async () => {
    st.tenant.aiCreditUsd = 1;
    st.usage.set(`t1|${monthKey()}|${TOTAL}`, 2_790_000); // just under the 70 % optional share of the $4 allowance
    vi.stubGlobal("fetch", vi.fn(async () => ok({ usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.1 }, choices: [{ message: { content: "x" } }] })));
    await ask();
    // 105,500 micro (0.1 USD and the 5.5 % fee): 10,000 from the allowance (up to the share), 95,500 from credit at +30 %, not from the reserve
    expect(spent()).toBe(2_800_000);
    expect(st.tenant.aiCreditUsd).toBeCloseTo(1 - 0.0955 * (1 + TOPUP_MARGIN), 6);
    // the whole allowance is spent: credit pays, and stops at zero
    st.usage.set(`t1|${monthKey()}|${TOTAL}`, 4_000_000);
    st.tenant.aiCreditUsd = 0.001;
    vi.stubGlobal("fetch", vi.fn(async () => ok({ usage: { prompt_tokens: 1, completion_tokens: 1, cost: 5 }, choices: [{ message: { content: "x" } }] })));
    await ask();
    expect(st.tenant.aiCreditUsd).toBe(0);
  });

  it("books a cautious non-zero estimate when the reply carries no cost", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ usage: { prompt_tokens: 1000, completion_tokens: 100 }, choices: [{ message: { content: "x" } }] })));
    await ask();
    expect(spent()).toBeGreaterThan(0);
  });

  it("keeps the 70 % reserve: an optional call stops at the optional share", async () => {
    st.usage.set(`t1|${monthKey()}|${TOTAL}`, 3_000_000); // 75 % of $4
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(ask()).rejects.toThrow(/allowance/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the default chain on a failure, books the fallback's list price and cools only OpenRouter", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.startsWith("https://openrouter.ai") ? new Response('{"error":{"code":503,"message":"secret echo"}}', { status: 503 }) : ok({ usage: { prompt_tokens: 100, completion_tokens: 10 }, choices: [{ message: { content: "from main" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    const r = await ask();
    expect(r.text).toBe("from main");
    expect(r.model.startsWith("main/")).toBe(true);
    expect(r.costUsd).toBeUndefined();
    expect(spent()).toBe(15); // 100 x $0.10 + 10 x $0.50 per million tokens, in micro-dollars
    await ask();
    expect(fetchMock.mock.calls.filter((c) => (c as unknown as [string])[0].startsWith("https://openrouter.ai"))).toHaveLength(1);
  });

  it("never echoes the provider's error text or the key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":{"message":"bad key sk-or-secret"}}', { status: 401 })));
    delete process.env.KURDGG_API_KEY;
    const err = await ask().catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain("sk-or-secret");
    expect(String((err as Error).message)).not.toContain("bad key");
  });

  it("uses only the default chain when no model is chosen, there is no meter, or the workspace has no plan and no credit", async () => {
    const fetchMock = vi.fn(async () => ok({ choices: [{ message: { content: "x" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    await ask({ model: undefined });
    await ask({ meter: undefined });
    st.tenant.gituasPlan = null;
    expect(await mayUseOpenrouter("t1")).toBe(false);
    await expect(ask()).rejects.toThrow(/allowance/); // no plan, no credit: nothing at all
    expect(fetchMock.mock.calls.every((c) => !(c as unknown as [string])[0].startsWith("https://openrouter.ai"))).toBe(true);
    st.tenant.aiCreditUsd = 0.5; // gift or top-up credit buys Haiku only (owner, 2026-12-12)
    expect(await mayUseOpenrouter("t1")).toBe(false);
  });
});

describe("C-fix: calls that did not answer", () => {
  it("books a timed-out OpenRouter call at the chosen model's list price, not the Haiku price", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("https://openrouter.ai")) throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      return ok({ usage: { prompt_tokens: 100, completion_tokens: 10 }, choices: [{ message: { content: "from main" } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await ask({ model: "openai/gpt-6.2-sol" }); // $2 in / $10 out per million tokens
    expect(r.text).toBe("from main");
    // 800 guessed output tokens x $10 per million alone is 8,000 micro-USD (Haiku's $0.50 would be 400), plus the fallback's own 15
    expect(spent()).toBeGreaterThanOrEqual(8_000 + 15);
    expect(spent()).toBeLessThan(9_000 + 15);
  });

  it("books nothing for an empty reply that carried no usage and no cost (a failure the provider did not bill)", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("https://openrouter.ai") ? ok({ choices: [{ message: { content: "" } }] }) : ok({ usage: { prompt_tokens: 100, completion_tokens: 10 }, choices: [{ message: { content: "from main" } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await ask();
    expect(r.text).toBe("from main");
    expect(spent()).toBe(15);
  });

  it("still books an empty reply that did report its cost", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("https://openrouter.ai") ? ok({ usage: { prompt_tokens: 50, completion_tokens: 0, cost: 0.002 }, choices: [{ message: { content: "" } }] }) : ok({ usage: { prompt_tokens: 100, completion_tokens: 10 }, choices: [{ message: { content: "from main" } }] }),
      ),
    );
    await ask();
    expect(spent()).toBe(2_110 + 15);
  });
});

describe("turn cost cap uses the recorded cost", () => {
  it("counts a billed reply at its usage.cost, a billed reply without one at a non-zero list estimate, others at Haiku list price", () => {
    expect(stepCostMicro({ usage: { in: 10, out: 10 }, costUsd: 0.05 })).toBe(50_000);
    expect(stepCostMicro({ usage: { in: 1000, out: 100 }, costUsd: null })).toBeGreaterThan(0);
    const haiku = stepCostMicro({ usage: { in: 9000, out: 500 } });
    expect(haiku).toBeGreaterThan(0);
    expect(stepCostMicro({ usage: { in: 9000, out: 500 }, costUsd: null })).toBeGreaterThan(haiku);
  });

  it("without usage.cost, books a catalog model at its own list price (Fable and Astra are dearer than Opus)", () => {
    const usage = { in: 1_000_000, out: 100_000 };
    expect(stepCostMicro({ usage, costUsd: null, model: "anthropic/claude-fable-5.2" })).toBe(12_000_000);
    expect(stepCostMicro({ usage, costUsd: null, model: "openrouter/openai/gpt-6.2-astra" })).toBe(12_000_000);
    expect(stepCostMicro({ usage, costUsd: null, model: "anthropic/claude-opus-5.5" })).toBe(6_000_000);
    expect(stepCostMicro({ usage, costUsd: null, model: "unknown/model" })).toBe(7_500_000);
    expect(stepCostMicro({ usage, costUsd: 0.5, model: "anthropic/claude-fable-5.2" })).toBe(500_000);
  });
});

describe("OpenRouter configuration (C9)", () => {
  it("is off without a key, off when OPENROUTER_ENABLED=0, and on with a key", () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(openrouterConfigured()).toBe(false);
    process.env.OPENROUTER_API_KEY = "sk-or-secret";
    expect(openrouterConfigured()).toBe(true);
    process.env.OPENROUTER_ENABLED = "0";
    expect(openrouterConfigured()).toBe(false);
  });

  it("with no key, a chosen model falls back to the default chain and nothing is sent to OpenRouter", async () => {
    delete process.env.OPENROUTER_API_KEY;
    const fetchMock = vi.fn(async () => ok({ usage: { prompt_tokens: 1, completion_tokens: 1 }, choices: [{ message: { content: "main" } }] }));
    vi.stubGlobal("fetch", fetchMock);
    st.tenant.gituasPlan = "BASIC";
    const r = await ask();
    expect(r.model.startsWith("main/")).toBe(true);
    expect(fetchMock.mock.calls.some((c) => (c as unknown as [string])[0].startsWith("https://openrouter.ai"))).toBe(false);
  });

  it("reads the default model from OPENROUTER_DEFAULT_MODEL and ignores a malformed value", () => {
    process.env.OPENROUTER_DEFAULT_MODEL = MODEL;
    expect(openrouterDefaultModel()).toBe(MODEL);
    process.env.OPENROUTER_DEFAULT_MODEL = "../../bad";
    expect(openrouterDefaultModel()).toBe("");
    delete process.env.OPENROUTER_DEFAULT_MODEL;
    expect(openrouterDefaultModel()).toBe("");
  });

  it("never puts the key into the extra body, and the headers carry it only as a Bearer token", () => {
    expect(JSON.stringify(openrouterExtra("t1"))).not.toContain("sk-or-secret");
    expect(openrouterHeaders().Authorization).toBe("Bearer sk-or-secret");
    expect(openrouterHeaders()["HTTP-Referer"]).toBe("https://gituas.com");
  });
});
