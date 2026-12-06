import { describe, expect, it } from "vitest";
import { isShortsFit, videoInfoFromFile, withShortsTag, SHORTS_MAX_SEC } from "@/lib/publishers/youtube-shorts";
import { ytShortHint } from "@/app/app/publish/short-ui";
import { youtubeShortAr, youtubeShortCkb, youtubeShortCopy, youtubeShortEn } from "@/lib/i18n/youtube-short";
import { YT_DESCRIPTION_MAX } from "@/lib/merchant/caption";
import { mp4Header } from "./mp4-fixture";

describe("isShortsFit", () => {
  it("accepts a vertical or square video of at most 180 seconds", () => {
    expect(isShortsFit({ width: 1080, height: 1920, durationSec: 60 })).toBe(true);
    expect(isShortsFit({ width: 1080, height: 1080, durationSec: 60 })).toBe(true);
    expect(isShortsFit({ width: 1080, height: 1920, durationSec: SHORTS_MAX_SEC })).toBe(true);
  });
  it("refuses a landscape video, a video over 3 minutes, and one with no known length or size", () => {
    expect(isShortsFit({ width: 1920, height: 1080, durationSec: 60 })).toBe(false);
    expect(isShortsFit({ width: 1080, height: 1920, durationSec: 181 })).toBe(false);
    expect(isShortsFit({ width: 1080, height: 1920 })).toBe(false);
    expect(isShortsFit({ width: 1080, height: 1920, durationSec: 0 })).toBe(false);
    expect(isShortsFit(null)).toBe(false);
    expect(isShortsFit(undefined)).toBe(false);
  });
});

describe("withShortsTag", () => {
  it("adds #Shorts once, on its own line at the end", () => {
    expect(withShortsTag("New cardigan, 20% off")).toBe("New cardigan, 20% off\n\n#Shorts");
    expect(withShortsTag("New cardigan   \n")).toBe("New cardigan\n\n#Shorts");
  });
  it("makes an empty description the tag alone", () => {
    expect(withShortsTag("")).toBe("#Shorts");
    expect(withShortsTag("   ")).toBe("#Shorts");
  });
  it("does not add the tag twice, whatever its capitals", () => {
    const d = "Summer sale #shorts";
    expect(withShortsTag(d)).toBe(d);
    expect(withShortsTag(withShortsTag("x"))).toBe("x\n\n#Shorts");
  });
  it("does not mistake a longer hashtag for the tag", () => {
    expect(withShortsTag("#Shortsy")).toBe("#Shortsy\n\n#Shorts");
  });
  it("leaves the description alone when the tag would pass YouTube's 5000-byte limit", () => {
    // "\n\n#Shorts" is 9 bytes: 4991 + 9 = 5000 is the last size that still takes the tag.
    const fits = "a".repeat(YT_DESCRIPTION_MAX - 9);
    expect(withShortsTag(fits)).toBe(`${fits}\n\n#Shorts`);
    const tooLong = "a".repeat(YT_DESCRIPTION_MAX - 8);
    expect(withShortsTag(tooLong)).toBe(tooLong);
  });
});

describe("videoInfoFromFile", () => {
  it("reads the size and length of a vertical MP4 from its header", () => {
    expect(videoInfoFromFile(mp4Header(1080, 1920, 60))).toEqual({ width: 1080, height: 1920, durationSec: 60 });
  });
  it("reads a moov box that comes after the media data", () => {
    // The fixture is ftyp then moov. Put an mdat box between them: ftyp, mdat (64 bytes of media), moov.
    const head = mp4Header(1920, 1080, 12);
    const ftypSize = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
    const mdat = new Uint8Array(8 + 64);
    mdat.set([0, 0, 0, 72, 0x6d, 0x64, 0x61, 0x74], 0);
    const file = new Uint8Array(head.length + mdat.length);
    file.set(head.subarray(0, ftypSize), 0);
    file.set(mdat, ftypSize);
    file.set(head.subarray(ftypSize), ftypSize + mdat.length);
    expect(videoInfoFromFile(file)).toEqual({ width: 1920, height: 1080, durationSec: 12 });
  });
  it("answers null for a file with no moov, a truncated box, or too few bytes", () => {
    const whole = mp4Header(1080, 1920, 60);
    expect(videoInfoFromFile(whole.subarray(0, whole.length - 10))).toBeNull();
    expect(videoInfoFromFile(new Uint8Array(4))).toBeNull();
    expect(videoInfoFromFile(new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]))).toBeNull();
  });
  it("makes a short vertical file a Short end to end", () => {
    expect(isShortsFit(videoInfoFromFile(mp4Header(720, 1280, 45)))).toBe(true);
    expect(isShortsFit(videoInfoFromFile(mp4Header(1280, 720, 45)))).toBe(false);
  });
});

describe("ytShortHint (the publish page mirror)", () => {
  it("says short, not short, or unknown from what the browser read", () => {
    expect(ytShortHint({ width: 1080, height: 1920 }, 30)).toBe("short");
    expect(ytShortHint({ width: 1920, height: 1080 }, 30)).toBe("notShort");
    expect(ytShortHint({ width: 1080, height: 1920 }, 200)).toBe("notShort");
    expect(ytShortHint(undefined, 30)).toBe("unknown");
    expect(ytShortHint({ width: 1080, height: 1920 }, undefined)).toBe("unknown");
  });
});

describe("youtubeShortCopy", () => {
  it("has the same keys in Sorani, Arabic and English, and picks by language", () => {
    expect(Object.keys(youtubeShortCkb).sort()).toEqual(Object.keys(youtubeShortEn).sort());
    expect(Object.keys(youtubeShortAr).sort()).toEqual(Object.keys(youtubeShortEn).sort());
    expect(youtubeShortCopy("en").willBeShort).toBe(youtubeShortEn.willBeShort);
    expect(youtubeShortCopy("ar").posted).toBe(youtubeShortAr.posted);
    expect(youtubeShortCopy("ckb").notShort).toBe(youtubeShortCkb.notShort);
  });
});
