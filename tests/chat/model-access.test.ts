import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  aiPlan: null as "BASIC" | "PRO" | "MAX" | null,
  credit: 0,
  plans: ["FREE"] as string[],
  trial: "none" as "none" | "active" | "used",
  updated: [] as unknown[],
}));

vi.mock("@/lib/db", () => ({
  db: { chatThread: { updateMany: vi.fn(async (a: unknown) => (st.updated.push(a), { count: 1 })) } },
}));
vi.mock("@/lib/shop/tenant-plans", () => ({ aiPlanOf: async () => st.aiPlan, plansOf: async () => st.plans, subscribedOf: async () => !!st.aiPlan || st.plans.some((p) => p !== "FREE") }));
vi.mock("@/lib/ai/credit", () => ({ creditOf: async () => st.credit }));
vi.mock("@/lib/billing/free-trial", () => ({ trialOf: async () => ({ kind: st.trial === "none" ? "none" : st.trial, orders: 0, replies: 0 }) }));

import { MODEL_CATALOG } from "@/lib/ai/catalog";
import { allowedModelOf, modelAccessOf, pickerDtoOf, setThreadModel } from "@/lib/chat/model-choice";
import { mayUseOpenrouter } from "@/lib/ai/openrouter";
import { pickResult } from "@/app/app/assistant/chat-model";

const who = { tenantId: "t1", userId: "u1" };

beforeEach(() => {
  st.aiPlan = null;
  st.credit = 0;
  st.plans = ["FREE"];
  st.trial = "none";
  st.updated = [];
  delete process.env.AI_OPUS_ENABLED;
});

describe("picker for every user", () => {
  it("is enabled and lists every model even when the workspace may use none", async () => {
    const dto = pickerDtoOf(await modelAccessOf("t1"), null);
    expect(dto.enabled).toBe(true);
    expect(dto.models.length).toBe(MODEL_CATALOG.length);
    expect(dto.models.every((m) => m.needs)).toBe(true);
  });

  it("locked entries carry the plan that opens them (a credit-only model names the lowest paid plan)", async () => {
    const byId = Object.fromEntries(pickerDtoOf(await modelAccessOf("t1"), null).models.map((m) => [m.id, m.needs]));
    expect(byId["qwen/qwen3.7-flash"]).toBe("BASIC");
    expect(byId["meta-llama/llama-4-maverick"]).toBe("BASIC");
    expect(byId["anthropic/claude-sonnet-5.5"]).toBe("PRO");
    expect(byId["anthropic/claude-opus-5.5"]).toBe("MAX");
    expect(byId["anthropic/claude-fable-5.2"]).toBe("MAX");
    expect(byId["openai/gpt-6.2-astra"]).toBe("MAX");
  });

  it("a paid plan unlocks what it covers and leaves the rest locked", async () => {
    st.aiPlan = "PRO";
    const dto = pickerDtoOf(await modelAccessOf("t1"), "anthropic/claude-sonnet-5.5");
    expect(dto.current).toBe("anthropic/claude-sonnet-5.5");
    expect(dto.models.find((m) => m.id === "anthropic/claude-sonnet-5.5")?.needs).toBeUndefined();
    expect(dto.models.find((m) => m.id === "anthropic/claude-opus-5.5")?.needs).toBe("MAX");
  });

  it("still lists Opus when AI_OPUS_ENABLED=0 (a pick goes through OpenRouter)", async () => {
    process.env.AI_OPUS_ENABLED = "0";
    const dto = pickerDtoOf(await modelAccessOf("t1"), null);
    expect(dto.models.some((m) => m.id === "anthropic/claude-opus-5.5")).toBe(true);
  });

  it("an UNLIMITED (test code) workspace may use every model", async () => {
    st.plans = ["UNLIMITED"];
    const dto = pickerDtoOf(await modelAccessOf("t1"), null);
    expect(dto.models.length).toBe(MODEL_CATALOG.length);
    expect(dto.models.every((m) => !m.needs)).toBe(true);
  });

  it("Free opens nothing but the standard model, also with gift credit or inside its trial", async () => {
    st.trial = "active";
    st.credit = 5;
    expect(pickerDtoOf(await modelAccessOf("t1"), null).models.every((m) => m.needs)).toBe(true);
  });

  it("a shop plan opens the FREE-tier models", async () => {
    st.plans = ["PRO"];
    const open = pickerDtoOf(await modelAccessOf("t1"), null).models.filter((m) => !m.needs).map((m) => m.id);
    expect(open.sort()).toEqual(MODEL_CATALOG.filter((m) => m.minPlan === "FREE").map((m) => m.id).sort());
  });

  it("a used-up trial opens nothing", async () => {
    st.trial = "used";
    expect(pickerDtoOf(await modelAccessOf("t1"), null).models.every((m) => m.needs)).toBe(true);
  });
});

describe("a pick", () => {
  it("a locked entry does not switch the model and names its plan; the standard and usable ones switch", async () => {
    st.aiPlan = "BASIC";
    const { models } = pickerDtoOf(await modelAccessOf("t1"), null);
    expect(pickResult(models, "anthropic/claude-sonnet-5.5")).toEqual({ kind: "upgrade", needs: "PRO" });
    expect(pickResult(models, "qwen/qwen3.7-flash")).toEqual({ kind: "set", id: "qwen/qwen3.7-flash" });
    expect(pickResult(models, null)).toEqual({ kind: "set", id: null });
    expect(pickResult(models, "made/up")).toEqual({ kind: "set", id: null });
  });

  it("the server refuses a model the workspace may not use and writes nothing", async () => {
    expect(await setThreadModel("th1", who, "anthropic/claude-sonnet-5.5")).toBe(false);
    expect(await setThreadModel("th1", who, "made/up")).toBe(false);
    st.trial = "active";
    expect(await setThreadModel("th1", who, "anthropic/claude-sonnet-5.5")).toBe(false);
    expect(st.updated).toEqual([]);
    expect(await allowedModelOf("t1", "anthropic/claude-sonnet-5.5")).toBeNull();
  });

  it("the model can be switched in the middle of a chat, and back to the standard", async () => {
    st.aiPlan = "PRO";
    expect(await setThreadModel("th1", who, "openai/gpt-6-luna")).toBe(true);
    expect(await setThreadModel("th1", who, "anthropic/claude-sonnet-5.5")).toBe(true);
    expect(await setThreadModel("th1", who, null)).toBe(true);
    expect(st.updated.map((u) => (u as { data: { model: string | null } }).data.model)).toEqual(["openai/gpt-6-luna", "anthropic/claude-sonnet-5.5", null]);
    expect(await allowedModelOf("t1", "openai/gpt-6-luna")).toBe("openai/gpt-6-luna");
  });

  it("only a workspace on a plan reaches OpenRouter: gift credit and a running trial do not", async () => {
    st.trial = "active";
    st.credit = 5;
    expect(await mayUseOpenrouter("t1")).toBe(false);
    st.aiPlan = "BASIC";
    expect(await mayUseOpenrouter("t1")).toBe(true);
  });
});
