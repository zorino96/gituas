import { describe, expect, it } from "vitest";
import { readReelStatus, reelFit, reelRefusal } from "@/lib/publishers/reel-rules";
import { fbVideoHint } from "@/app/app/publish/reel-ui";

describe("reelFit", () => {
  it("accepts a 9:16 video of 3 to 90 seconds", () => {
    expect(reelFit({ width: 1080, height: 1920, durationSec: 30 })).toEqual({ fits: true });
    expect(reelFit({ width: 540, height: 960, durationSec: 3 })).toEqual({ fits: true });
    expect(reelFit({ width: 1080, height: 1920, durationSec: 90 })).toEqual({ fits: true });
    expect(reelFit({ width: 1080, height: 1920 })).toEqual({ fits: true });
  });
  it("refuses landscape, square and 4:5 videos", () => {
    for (const [w, h] of [[1920, 1080], [1080, 1080], [1080, 1350]]) expect(reelFit({ width: w, height: h, durationSec: 20 })).toEqual({ fits: false, reason: "shape" });
  });
  it("refuses too short, too long and too small", () => {
    expect(reelFit({ width: 1080, height: 1920, durationSec: 2 })).toEqual({ fits: false, reason: "short" });
    expect(reelFit({ width: 1080, height: 1920, durationSec: 91 })).toEqual({ fits: false, reason: "long" });
    expect(reelFit({ width: 360, height: 640, durationSec: 20 })).toEqual({ fits: false, reason: "small" });
    expect(reelRefusal("long")).toContain("90");
  });
});

describe("readReelStatus", () => {
  it("reads published, scheduled and draft as live", () => {
    for (const p of ["published", "scheduled", "draft"]) expect(readReelStatus({ status: { video_status: "ready", publishing_phase: { publish_status: p } } }).state).toBe("live");
  });
  it("reads a processing or publishing error as an error", () => {
    expect(readReelStatus({ status: { video_status: "error", processing_phase: { status: "error", error: { message: "bad codec" } } } })).toMatchObject({ state: "error" });
    expect(readReelStatus({ status: { publishing_phase: { publish_status: "error" } } }).state).toBe("error");
  });
  it("treats anything unclear as still working, never as a failure", () => {
    expect(readReelStatus({ status: { video_status: "processing" } }).state).toBe("working");
    expect(readReelStatus(null).state).toBe("working");
    expect(readReelStatus({ error: {} }).state).toBe("working");
  });
});

describe("fbVideoHint (the publish page)", () => {
  it("tells what Auto will do from the size the browser read", () => {
    expect(fbVideoHint("AUTO", { width: 1080, height: 1920 }, 30)).toBe("reel");
    expect(fbVideoHint("AUTO", { width: 1920, height: 1080 }, 30)).toBe("plain");
    expect(fbVideoHint("AUTO", undefined, 30)).toBe("unknown");
  });
  it("warns when a Reel was chosen for a video that cannot be one", () => {
    expect(fbVideoHint("REEL", { width: 1920, height: 1080 }, 30)).toBe("bad");
    expect(fbVideoHint("REEL", { width: 1080, height: 1920 }, 120)).toBe("bad");
    expect(fbVideoHint("VIDEO", { width: 1080, height: 1920 }, 30)).toBe("plain");
  });
});
