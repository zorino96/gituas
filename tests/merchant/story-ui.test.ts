import { describe, expect, it } from "vitest";

import { STORY_MAX_SEC, STORY_MIN_SEC, storyVideoOutOfRange, withoutStoryBlocked } from "@/app/app/publish/story-ui";

describe("story rules of the publish page", () => {
  it("warns only for a story video of known length outside 3 to 60 seconds", () => {
    expect(STORY_MIN_SEC).toBe(3);
    expect(STORY_MAX_SEC).toBe(60);
    expect(storyVideoOutOfRange({ type: "VIDEO", durationSec: 2 })).toBe(true);
    expect(storyVideoOutOfRange({ type: "VIDEO", durationSec: 61 })).toBe(true);
    expect(storyVideoOutOfRange({ type: "VIDEO", durationSec: 3 })).toBe(false);
    expect(storyVideoOutOfRange({ type: "VIDEO", durationSec: 60 })).toBe(false);
    // Unknown length, a picture, or no media: nothing to warn about.
    expect(storyVideoOutOfRange({ type: "VIDEO" })).toBe(false);
    expect(storyVideoOutOfRange({ type: "IMAGE" })).toBe(false);
    expect(storyVideoOutOfRange(null)).toBe(false);
  });

  it("switches TikTok and YouTube off and leaves Facebook and Instagram as they were", () => {
    expect(withoutStoryBlocked({ FB: true, IG: false, TT: true, YT: true })).toEqual({ FB: true, IG: false, TT: false, YT: false });
  });
});
