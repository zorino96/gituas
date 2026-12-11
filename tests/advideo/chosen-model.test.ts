import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ aiPlan: null as "BASIC" | "PRO" | "MAX" | null, credit: 0, tenantModel: null as string | null, userModel: null as string | null, threadModel: null as string | null }));

vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findUnique: vi.fn(async () => ({ aiModel: st.tenantModel })) },
    user: { findUnique: vi.fn(async () => ({ aiModel: st.userModel })) },
    chatThread: { findFirst: vi.fn(async () => ({ model: st.threadModel })) },
  },
}));
vi.mock("@/lib/shop/tenant-plans", () => ({ aiPlanOf: async () => st.aiPlan, plansOf: async () => ["FREE"] }));
vi.mock("@/lib/ai/credit", () => ({ creditOf: async () => st.credit }));
vi.mock("@/lib/billing/free-trial", () => ({ trialOf: async () => ({ kind: "none", orders: 0, replies: 0 }) }));
vi.mock("@/lib/ai/provider", () => ({ completeJson: vi.fn(), writesSorani: (c: { system?: string }) => /sorani|central kurdish/i.test(c.system ?? "") }));

import { videoModelFor } from "@/lib/chat/model-choice";
import { writeAdSpec, type DirectorCall } from "@/lib/advideo/write";
import type { AdBrief } from "@/lib/advideo/brief";

beforeEach(() => {
  st.aiPlan = null;
  st.credit = 0;
  st.tenantModel = null;
  st.userModel = null;
  st.threadModel = null;
});

describe("videoModelFor (who chose, and may they)", () => {
  it("is the chat's own choice: thread, then person, then workspace", async () => {
    st.aiPlan = "PRO";
    st.tenantModel = "deepseek/deepseek-v4-flash";
    expect(await videoModelFor({ tenantId: "t1" })).toBe("deepseek/deepseek-v4-flash");
    st.userModel = "qwen/qwen3.7-flash";
    expect(await videoModelFor({ tenantId: "t1", userId: "u1" })).toBe("qwen/qwen3.7-flash");
    st.threadModel = "openai/gpt-6-luna";
    expect(await videoModelFor({ tenantId: "t1", userId: "u1", threadId: "th1" })).toBe("openai/gpt-6-luna");
    expect(await videoModelFor({ tenantId: "t1", userId: "u1", threadModel: "google/gemini-3.8-flash" })).toBe("google/gemini-3.8-flash");
  });

  it("none chosen = undefined: the order stays as it was", async () => {
    st.aiPlan = "PRO";
    expect(await videoModelFor({ tenantId: "t1", userId: "u1", threadId: "th1" })).toBeUndefined();
  });

  it("skips a model the plan or credit does not allow, and takes the next choice", async () => {
    st.aiPlan = "BASIC";
    st.threadModel = "anthropic/claude-opus-5.5"; // MAX only
    st.tenantModel = "qwen/qwen3.7-flash";
    expect(await videoModelFor({ tenantId: "t1", threadId: "th1" })).toBe("qwen/qwen3.7-flash");
    st.tenantModel = "anthropic/claude-opus-5.5";
    expect(await videoModelFor({ tenantId: "t1", threadId: "th1" })).toBeUndefined();
    st.aiPlan = null; // no plan and no credit: nothing is allowed
    st.tenantModel = "qwen/qwen3.7-flash";
    expect(await videoModelFor({ tenantId: "t1" })).toBeUndefined();
    st.credit = 2; // credit opens the cheap FREE-tier models
    expect(await videoModelFor({ tenantId: "t1" })).toBe("qwen/qwen3.7-flash");
  });
});

const brief: AdBrief = {
  name: "بوتۆلیۆ", tagline: null, deliveryNote: null, deliveryLine: null, primary: "#0B2545", accent: "#E0A526", logoUrl: null, handle: null, phone: null,
  product: null, catalog: [], photos: [], refPhotos: 0, refIndices: [], clips: [],
};
const MODEL = "deepseek/deepseek-v4-flash";
const bad = async () => ({ data: { scenes: [] }, model: "m" });

describe("the script writer and the chosen model", () => {
  it("asks for the chosen model on the first go", async () => {
    const call = vi.fn<DirectorCall>(bad);
    await writeAdSpec({ tier: "LITE", brief, topic: null, call, chosenModel: MODEL });
    expect(call.mock.calls[0][0].chosenModel).toBe(MODEL);
  });

  it("a Sorani script that fails its checks is written again by the ordinary order", async () => {
    const call = vi.fn<DirectorCall>(bad);
    const w = await writeAdSpec({ tier: "LITE", brief, topic: null, call, chosenModel: MODEL });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[0][0].chosenModel).toBe(MODEL);
    expect(call.mock.calls[1][0].chosenModel).toBeUndefined();
    expect(w.fallback).toBe(true);
  });

  it("outside Sorani the corrections go to the chosen model too", async () => {
    const call = vi.fn<DirectorCall>(bad);
    await writeAdSpec({ tier: "LITE", brief, topic: null, lang: "en", call, chosenModel: MODEL });
    expect(call.mock.calls.map((c) => c[0].chosenModel)).toEqual([MODEL, MODEL]);
  });

  it("no chosen model: the call is exactly as it was", async () => {
    const call = vi.fn<DirectorCall>(bad);
    await writeAdSpec({ tier: "LITE", brief, topic: null, call });
    expect(call.mock.calls.every((c) => !("chosenModel" in c[0]))).toBe(true);
  });
});
