import { afterEach, describe, expect, it } from "vitest";

import { LIST_PRICE_PER_MTOK } from "@/lib/ai/models";
import { OPTIONAL_SHARE as METER_SHARE } from "@/lib/ai/meter";
import { OPTIONAL_SHARE } from "@/lib/ai/optional-share";
import { RENDER_USD } from "@/lib/billing/economics";
import { TOPUP_MARGIN } from "@/lib/billing/prices";
import { ANSWER_USD, costPerVideo, planUnits, SCRIPT_TOKENS, topUpUnits, videoCostMicro } from "@/lib/billing/units";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

describe("what one reply and one video cost", () => {
  it("is the measured cost of an answered message, never under the measured $0.00083", () => {
    expect(ANSWER_USD).toBe(0.00085);
    expect(ANSWER_USD).toBeGreaterThanOrEqual(0.00083);
  });

  it("is the script at the list price plus the render for a video", () => {
    expect(costPerVideo()).toBeCloseTo(RENDER_USD.video + 0.00133, 10);
    expect(costPerVideo()).toBeGreaterThan(0.105);
    expect(costPerVideo()).toBeLessThan(0.115);
  });

  describe("moves a video with the prices it is built on", () => {
    const saved = { ...LIST_PRICE_PER_MTOK.haiku };
    afterEach(() => {
      LIST_PRICE_PER_MTOK.haiku.in = saved.in;
      LIST_PRICE_PER_MTOK.haiku.out = saved.out;
    });

    it("the render cost in economics.ts and the script's tokens are both part of it", () => {
      expect(videoCostMicro()).toBe(Math.round(RENDER_USD.video * 1e6) + SCRIPT_TOKENS.in * saved.in + SCRIPT_TOKENS.out * saved.out);
      const before = videoCostMicro();
      LIST_PRICE_PER_MTOK.haiku.out = saved.out * 2;
      expect(videoCostMicro()).toBeGreaterThan(before);
    });
  });

  it("uses the same share as the meter that refuses the calls", () => {
    expect(OPTIONAL_SHARE).toBe(0.7);
    expect(METER_SHARE).toBe(OPTIONAL_SHARE);
  });
});

describe("what a plan's credit and a top-up buy", () => {
  it("are these numbers (the pricing page's)", () => {
    expect(planUnits(4)).toEqual({ replies: 3000, videos: 25 });
    expect(planUnits(10)).toEqual({ replies: 8000, videos: 60 });
    expect(planUnits(25)).toEqual({ replies: 20_000, videos: 150 });
    expect(topUpUnits(1)).toEqual({ replies: 900, videos: 6 });
    expect(topUpUnits(5)).toEqual({ replies: 4500, videos: 30 });
    expect(topUpUnits(10)).toEqual({ replies: 9000, videos: 60 });
    expect(topUpUnits(20)).toEqual({ replies: 18_000, videos: 130 });
  });

  it("are never more than the money really pays for", () => {
    for (let cents = 0; cents <= 6000; cents += 7) {
      const usd = cents / 100;
      const plan = planUnits(usd);
      expect(plan.replies * ANSWER_USD, `plan ${usd}`).toBeLessThanOrEqual(usd * OPTIONAL_SHARE + 1e-9);
      expect(plan.videos * costPerVideo(), `plan ${usd}`).toBeLessThanOrEqual(usd * OPTIONAL_SHARE + 1e-9);
      const top = topUpUnits(usd);
      expect(top.replies * ANSWER_USD * (1 + TOPUP_MARGIN), `top-up ${usd}`).toBeLessThanOrEqual(usd + 1e-9);
      expect(top.videos * costPerVideo() * (1 + TOPUP_MARGIN), `top-up ${usd}`).toBeLessThanOrEqual(usd + 1e-9);
    }
  });

  it("do not fall a step short on float noise: exactly 1,000 replies' money says 1,000", () => {
    expect(planUnits((1000 * ANSWER_USD) / OPTIONAL_SHARE).replies).toBe(1000);
    expect(topUpUnits(3000 * ANSWER_USD * (1 + TOPUP_MARGIN)).replies).toBe(3000);
    expect(topUpUnits(10 * costPerVideo() * (1 + TOPUP_MARGIN)).videos).toBe(10);
  });

  it("say small numbers whole", () => {
    expect(planUnits((7 * ANSWER_USD) / OPTIONAL_SHARE).replies).toBe(7);
    expect(topUpUnits(3 * costPerVideo() * (1 + TOPUP_MARGIN)).videos).toBe(3);
  });

  it("fall as the plan is used, to nothing at the share that replies and videos may use", () => {
    const all = planUnits(4);
    const half = planUnits(4, 1.4);
    expect(half.replies).toBeGreaterThan(0);
    expect(half.replies).toBeLessThan(all.replies);
    expect(half.videos).toBeLessThan(all.videos);
    expect(planUnits(4, 2.8)).toEqual({ replies: 0, videos: 0 });
    expect(planUnits(4, 3.9)).toEqual({ replies: 0, videos: 0 });
  });

  it("are nothing for nothing and for less than nothing", () => {
    for (const u of [planUnits(0), planUnits(-3), topUpUnits(0), topUpUnits(-3)]) expect(u).toEqual({ replies: 0, videos: 0 });
  });

  it("grow with the plan", () => {
    const basic = planUnits(AI_PLAN_LIMITS.BASIC.aiUsd);
    const pro = planUnits(AI_PLAN_LIMITS.PRO.aiUsd);
    const max = planUnits(AI_PLAN_LIMITS.MAX.aiUsd);
    expect(pro.replies).toBeGreaterThan(basic.replies);
    expect(max.videos).toBeGreaterThan(pro.videos);
  });
});
