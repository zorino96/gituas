import { afterEach, describe, expect, it } from "vitest";

import { RENDER_USD } from "@/lib/billing/economics";
import { iqdLabel, priceLabel, usdLabel } from "@/lib/billing/price-label";
import { AI_USD, MCP_USD, priceFor, TOPUP_USD, usdToIqd } from "@/lib/billing/prices";
import { costPerReply, costPerVideo, iqdFor, REPLY_TOKENS, replyCostMicro, SCRIPT_TOKENS, unitsFor, videoCostMicro } from "@/lib/billing/units";
import { LIST_PRICE_PER_MTOK } from "@/lib/ai/models";
import { AI_PLAN_LIMITS } from "@/lib/shop/plans";

const RATES = [1530, 1400, 1480];

describe("what one reply and one video cost", () => {
  it("are the assumed list prices times the tokens, as in the economics note", () => {
    expect(costPerReply()).toBeCloseTo(0.0024, 10);
    expect(costPerVideo()).toBeCloseTo(RENDER_USD.video + 0.0133, 10);
    expect(costPerVideo()).toBeGreaterThan(0.12);
    expect(costPerVideo()).toBeLessThan(0.125);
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
    // 4 / 0.0024 = 1666.67, 4 / 0.1223 = 32.7.
    expect(unitsFor(4)).toEqual({ replies: 1666, videos: 32 });
    expect(unitsFor(1)).toEqual({ replies: 416, videos: 8 });
  });

  it("are exact on a round number (no 3,749.999 from float noise)", () => {
    expect(unitsFor(9).replies).toBe(3750);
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

describe("the dinar shown is the dinar charged", () => {
  it("is usdToIqd (rounded UP to the next 250), at every rate", () => {
    for (const rate of RATES) {
      for (const usd of [4, 5, 9, 10, 16, 19, 25, 39]) expect(iqdFor(usd, rate)).toBe(usdToIqd(usd, rate));
    }
    expect(iqdFor(19, 1530)).toBe(29250);
    expect(iqdFor(19, 1400)).toBe(26750);
  });

  it("equals priceFor() for every AI plan, the MCP plan and every top-up pack", () => {
    for (const rate of RATES) {
      for (const [code, usd] of Object.entries(AI_USD)) expect(iqdFor(usd, rate), `${code}@${rate}`).toBe(priceFor("AI", code, rate));
      for (const [code, usd] of Object.entries(TOPUP_USD)) expect(iqdFor(usd, rate), `${code}@${rate}`).toBe(priceFor("CREDITS", code, rate));
      expect(iqdFor(MCP_USD.UNLIMITED, rate)).toBe(priceFor("MCP", "UNLIMITED", rate));
    }
  });
});

describe("the app's price line", () => {
  it("is the dinar first with the dollar price beside it", () => {
    expect(priceLabel(19, 1530, "en")).toBe("29,250 IQD ($19)");
    expect(iqdLabel(9, 1530, "en")).toBe("14,000 IQD");
    expect(usdLabel(19, "en")).toBe("$19");
    expect(usdLabel(0.25, "en")).toBe("$0.25");
  });

  it("follows the rate and writes the digits of the language", () => {
    expect(priceLabel(19, 1400, "en")).toBe("26,750 IQD ($19)");
    const ckb = priceLabel(19, 1530, "ckb");
    expect(ckb).toContain("٢٩٬٢٥٠");
    expect(ckb).toContain("١٩");
    expect(priceLabel(19, 1530, "ar")).toContain("٢٩٬٢٥٠");
  });
});
