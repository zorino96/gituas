import { describe, expect, it } from "vitest";

import { aiNotInPlan, mediaNotInPlan, mediaNotInPlanNote } from "@/lib/ai/not-in-plan";
import { tenantLimits } from "@/lib/shop/plans";

// AI pictures and videos are "in the plan or not" (the plan's own monthly numbers); the words allowance is a separate, real thing.
describe("mediaNotInPlan, decided from the workspace's real limits", () => {
  it("a Free workspace has no pictures and no videos, though its allowance for words is above zero", () => {
    const free = tenantLimits(["FREE"]);
    expect(free.aiUsd).toBeGreaterThan(0);
    expect(aiNotInPlan({ totalUsd: free.aiUsd })).toBe(false);
    expect(mediaNotInPlan(free)).toEqual({ pictures: true, videos: true });
  });

  it("a paid shop plan, a Gituas AI plan and a test code all have both", () => {
    expect(mediaNotInPlan(tenantLimits(["MERCHANT"]))).toEqual({ pictures: false, videos: false });
    expect(mediaNotInPlan(tenantLimits(["PRO"]))).toEqual({ pictures: false, videos: false });
    expect(mediaNotInPlan(tenantLimits(["UNLIMITED"]))).toEqual({ pictures: false, videos: false });
    // A Free shop whose workspace holds a paid Gituas AI plan gets that plan's pictures and videos.
    expect(mediaNotInPlan(tenantLimits(["FREE"], "BASIC"))).toEqual({ pictures: false, videos: false });
    // One paid shop among free ones: the paid one counts.
    expect(mediaNotInPlan(tenantLimits(["FREE", "MERCHANT"]))).toEqual({ pictures: false, videos: false });
  });

  it("a workspace with no shop has none either (and no allowance for words)", () => {
    const none = tenantLimits([]);
    expect(mediaNotInPlan(none)).toEqual({ pictures: true, videos: true });
    expect(aiNotInPlan({ totalUsd: none.aiUsd })).toBe(true);
  });

  it("never claims anything about a number it does not have", () => {
    expect(mediaNotInPlan(null)).toEqual({ pictures: false, videos: false });
    expect(mediaNotInPlan({})).toEqual({ pictures: false, videos: false });
    expect(mediaNotInPlan({ images: 6 })).toEqual({ pictures: false, videos: false });
    expect(mediaNotInPlan({ videos: { LITE: 0, PRO: 0 } })).toEqual({ pictures: false, videos: true });
  });
});

describe("mediaNotInPlanNote", () => {
  it("says they come with a paid plan, that it is not used up and does not restart", () => {
    const note = mediaNotInPlanNote(tenantLimits(["FREE"]))!;
    expect(note).toMatch(/AI pictures and AI videos come with a paid plan/);
    expect(note).toMatch(/NOT used up/);
    expect(note).toMatch(/does NOT restart next month/);
  });

  it("is nothing for a paid plan, whatever it has used", () => {
    expect(mediaNotInPlanNote(tenantLimits(["MERCHANT"]))).toBeUndefined();
  });

  it("leaves out a kind the deployment has switched off", () => {
    const free = tenantLimits(["FREE"]);
    expect(mediaNotInPlanNote(free, { videos: false })).toMatch(/^AI pictures come with a paid plan/);
    expect(mediaNotInPlanNote(free, { pictures: false })).toMatch(/^AI videos come with a paid plan/);
    expect(mediaNotInPlanNote(free, { pictures: false, videos: false })).toBeUndefined();
  });
});
