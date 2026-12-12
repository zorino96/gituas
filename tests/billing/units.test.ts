import { afterEach, describe, expect, it } from "vitest";

import { RENDER_USD } from "@/lib/billing/economics";
import { costPerReply, costPerVideo, REPLY_TOKENS, replyCostMicro, SCRIPT_TOKENS, unitsFor, videoCostMicro } from "@/lib/billing/units";
import { LIST_PRICE_PER_MTOK } from "@/lib/ai/models";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

describe("what one reply and one video cost", () => {
  it("are the list prices times the tokens (Haiku 5.5: a tenth of the economics note's $1 / $5)", () => {
    expect(costPerReply()).toBeCloseTo(0.00024, 10);
    expect(costPerVideo()).toBeCloseTo(RENDER_USD.video + 0.00133, 10);
    expect(costPerVideo()).toBeGreaterThan(0.105);
    expect(costPerVideo()).toBeLessThan(0.115);
  });

  describe("move with the prices they are built on", () => {
    const saved = { ...LIST_PRICE_PER_MTOK.haiku };
    afterEach(() => {
      LIST_PRICE_PER_MTOK.haiku.in = saved.in;
      LIST_PRICE_PER_MTOK.haiku.out = saved.out;
    });

    it("a dearer model gives fewer units for the same credit", () => {
      const before = unitsFor(4);
      LIST_PRICE_PER_MTOK.haiku.out = saved.out * 2;
      const after = unitsFor(4);
      expect(replyCostMicro()).toBeGreaterThan(REPLY_TOKENS.in * saved.in + REPLY_TOKENS.out * saved.out);
      expect(after.replies).toBeLessThan(before.replies);
      expect(after.videos).toBeLessThanOrEqual(before.videos);
    });

    it("the render cost in economics.ts is part of a video", () => {
      expect(videoCostMicro()).toBe(Math.round(RENDER_USD.video * 1e6) + SCRIPT_TOKENS.in * saved.in + SCRIPT_TOKENS.out * saved.out);
    });
  });
});

describe("units of credit", () => {
  it("are rounded DOWN, never up", () => {
    // 4 / 0.00024 = 16,666.67, 4 / 0.1103 = 36.3.
    expect(unitsFor(4)).toEqual({ replies: 16_666, videos: 36 });
    expect(unitsFor(1)).toEqual({ replies: 4166, videos: 9 });
  });

  it("are exact on a round number (no 37,499.999 from float noise)", () => {
    expect(unitsFor(9).replies).toBe(37_500);
    expect(unitsFor(0).replies).toBe(0);
    expect(unitsFor(-3)).toEqual({ replies: 0, videos: 0 });
  });

  it("grow with the plan", () => {
    const basic = unitsFor(AI_PLAN_LIMITS.BASIC.aiUsd);
    const pro = unitsFor(AI_PLAN_LIMITS.PRO.aiUsd);
    const max = unitsFor(AI_PLAN_LIMITS.MAX.aiUsd);
    expect(pro.replies).toBeGreaterThan(basic.replies);
    expect(max.videos).toBeGreaterThan(pro.videos);
  });
});
