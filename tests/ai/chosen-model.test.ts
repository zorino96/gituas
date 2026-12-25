import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/kurdgg", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/kurdgg")>()), kurdggConfigured: vi.fn(), kurdggJson: vi.fn() }));
vi.mock("@/lib/ai/meter", () => ({ chooseTier: vi.fn(), recordSpend: vi.fn(), recordCostUsd: vi.fn() }));
vi.mock("@/lib/ai/deepseek", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/deepseek")>()), deepseekAllows: vi.fn(), deepseekJson: vi.fn() }));
vi.mock("@/lib/ai/alt", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/alt")>()), altAllows: vi.fn(), altJson: vi.fn(), altModels: vi.fn() }));
vi.mock("@/lib/ai/openrouter", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/openrouter")>()), openrouterConfigured: vi.fn(), mayUseOpenrouter: vi.fn() }));
vi.mock("@/lib/ai/chosen", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/chosen")>()), chosenJson: vi.fn() }));

import { completeJson, resetAiCooling } from "@/lib/ai/provider";
import { ChosenReplyError, chosenJson } from "@/lib/ai/chosen";
import * as kg from "@/lib/ai/kurdgg";
import * as meter from "@/lib/ai/meter";
import * as ds from "@/lib/ai/deepseek";
import * as alt from "@/lib/ai/alt";
import * as or from "@/lib/ai/openrouter";

const MODEL = "deepseek/deepseek-v4-flash";
const m = { scope: "t1" };
const call = { system: "s", user: "u", strength: "strong" as const, prefer: "video" as const, meter: m, chosenModel: MODEL };
const mine = (data: unknown = { from: "chosen" }, costUsd: number | null = 0.0004) => ({ data, model: `or/${MODEL}`, usage: { in: 1200, out: 300 }, costUsd });
const dsOk = { data: { from: "deepseek" }, model: "deepseek-flash", usage: { in: 400, out: 50 } };
const haikuOk = { data: { from: "haiku" }, model: "kurdgg/claude-haiku-5-5", usage: { in: 1000, out: 100 } };

beforeEach(() => {
  vi.unstubAllEnvs();
  resetAiCooling();
  vi.resetAllMocks();
  vi.mocked(kg.kurdggConfigured).mockReturnValue(true);
  vi.mocked(kg.kurdggJson).mockResolvedValue(haikuOk);
  vi.mocked(ds.deepseekAllows).mockReturnValue(true);
  vi.mocked(ds.deepseekJson).mockResolvedValue(dsOk);
  vi.mocked(alt.altAllows).mockReturnValue(false);
  vi.mocked(alt.altModels).mockReturnValue([]);
  vi.mocked(meter.chooseTier).mockResolvedValue("haiku");
  vi.mocked(or.openrouterConfigured).mockReturnValue(true);
  vi.mocked(or.mayUseOpenrouter).mockResolvedValue(true);
});

describe("completeJson with a chosen model (AI-video writers)", () => {
  it("asks the chosen model first, and nothing else when it answers", async () => {
    vi.mocked(chosenJson).mockResolvedValue(mine());
    const out = await completeJson(call);
    expect(out).toEqual({ data: { from: "chosen" }, model: `or/${MODEL}` });
    expect(vi.mocked(chosenJson).mock.calls[0][2]).toBe(MODEL);
    expect(ds.deepseekJson).not.toHaveBeenCalled();
    expect(kg.kurdggJson).not.toHaveBeenCalled();
  });

  it("books the reply's own cost against the workspace, like a chat turn (never as a free call)", async () => {
    vi.mocked(chosenJson).mockResolvedValue(mine({ from: "chosen" }, 0.0004));
    await completeJson(call);
    expect(meter.recordCostUsd).toHaveBeenCalledWith(m, 0.0004, { openrouter: true });
    expect(meter.recordSpend).not.toHaveBeenCalled();
  });

  it("books the catalog list price when the reply states no cost", async () => {
    vi.mocked(chosenJson).mockResolvedValue(mine({ from: "chosen" }, null));
    await completeJson(call);
    // 1200 in * 0.09 + 300 out * 0.18 per million tokens
    const booked = vi.mocked(meter.recordCostUsd).mock.calls[0][1];
    expect(booked).toBeCloseTo((1200 * 0.09 + 300 * 0.18) / 1e6, 10);
  });

  it("falls through to today's order when the chosen model fails", async () => {
    vi.mocked(chosenJson).mockRejectedValue(new Error("HTTP 502 unknown"));
    const out = await completeJson(call);
    expect(out.data).toEqual({ from: "deepseek" });
    expect(ds.deepseekJson).toHaveBeenCalledTimes(1);
    expect(meter.recordCostUsd).not.toHaveBeenCalled();
  });

  it("falls through, and still pays, when the reply was unusable or has the wrong shape", async () => {
    vi.mocked(chosenJson).mockRejectedValueOnce(new ChosenReplyError("the reply was not JSON", { in: 900, out: 200 }, 0.0003));
    expect((await completeJson(call)).data).toEqual({ from: "deepseek" });
    expect(meter.recordCostUsd).toHaveBeenLastCalledWith(m, 0.0003, { openrouter: true });

    vi.mocked(chosenJson).mockResolvedValue(mine({ nope: true }));
    resetAiCooling();
    const out = await completeJson(call, (d) => ((d as { from?: string }).from ? (d as { from: string }) : null));
    expect(out.data).toEqual({ from: "deepseek" });
    expect(meter.recordCostUsd).toHaveBeenCalledTimes(2);
  });

  it("guesses a cost for a timeout and falls through", async () => {
    const e = new Error("timed out");
    e.name = "TimeoutError";
    vi.mocked(chosenJson).mockRejectedValue(e);
    const out = await completeJson(call);
    expect(out.data).toEqual({ from: "deepseek" });
    expect(meter.recordCostUsd).toHaveBeenCalledTimes(1);
    expect(vi.mocked(meter.recordCostUsd).mock.calls[0][1]).toBeGreaterThan(0);
  });

  it("leaves a model that just failed alone for a while", async () => {
    vi.mocked(chosenJson).mockRejectedValue(new Error("HTTP 502 unknown"));
    await completeJson(call);
    await completeJson(call);
    expect(chosenJson).toHaveBeenCalledTimes(1);
  });

  it("no chosen model = the order exactly as before", async () => {
    const { chosenModel: _drop, ...plain } = call;
    void _drop;
    const out = await completeJson(plain);
    expect(out.data).toEqual({ from: "deepseek" });
    expect(chosenJson).not.toHaveBeenCalled();
    expect(or.mayUseOpenrouter).not.toHaveBeenCalled();
    expect(meter.recordCostUsd).not.toHaveBeenCalled();
  });

  it("skips a model the workspace may not pay for, one that is not in the catalog, a call with no workspace, and OpenRouter being off", async () => {
    vi.mocked(or.mayUseOpenrouter).mockResolvedValue(false);
    expect((await completeJson(call)).data).toEqual({ from: "deepseek" });

    vi.mocked(or.mayUseOpenrouter).mockResolvedValue(true);
    expect((await completeJson({ ...call, chosenModel: "nope/not-in-catalog" })).data).toEqual({ from: "deepseek" });
    const { meter: _m, ...noMeter } = call;
    void _m;
    expect((await completeJson(noMeter)).data).toEqual({ from: "deepseek" });
    vi.mocked(or.openrouterConfigured).mockReturnValue(false);
    expect((await completeJson(call)).data).toEqual({ from: "deepseek" });
    expect(chosenJson).not.toHaveBeenCalled();
  });

  it("skips a text-only model for a call that carries pictures", async () => {
    vi.mocked(ds.deepseekAllows).mockReturnValue(false); // as the real one: it cannot look at pictures
    const out = await completeJson({ ...call, images: ["data:image/png;base64,AAAA"] });
    expect(chosenJson).not.toHaveBeenCalled();
    expect(out.data).toEqual({ from: "haiku" });
  });

  it("is refused with the allowance, as every other call (nothing is asked of the chosen model)", async () => {
    vi.mocked(meter.chooseTier).mockResolvedValue(null);
    await expect(completeJson(call)).rejects.toThrow(/allowance/);
    expect(chosenJson).not.toHaveBeenCalled();
  });
});
