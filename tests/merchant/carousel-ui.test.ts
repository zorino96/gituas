import { describe, expect, it } from "vitest";

import { carouselBlock, moveItem, roomFor, withoutCarouselBlocked } from "@/app/app/publish/carousel-ui";
import { dict } from "@/lib/i18n";

const pic = { type: "IMAGE" as const };
const vid = { type: "VIDEO" as const };

describe("carousel rules of the publish page", () => {
  it("a single file or none is a normal post: no platform is blocked", () => {
    for (const tg of ["FB", "IG", "TT", "YT"] as const) {
      expect(carouselBlock(tg, [])).toBeNull();
      expect(carouselBlock(tg, [vid])).toBeNull();
      expect(carouselBlock(tg, [pic])).toBeNull();
    }
  });

  it("pictures go to Facebook, Instagram and TikTok; YouTube takes one video, so a list is never for it", () => {
    expect(carouselBlock("FB", [pic, pic])).toBeNull();
    expect(carouselBlock("IG", [pic, pic])).toBeNull();
    expect(carouselBlock("TT", [pic, pic])).toBeNull();
    expect(carouselBlock("YT", [pic, pic])).toBe("carouselNoYoutube");
    expect(carouselBlock("YT", [vid, vid])).toBe("carouselNoYoutube");
  });

  it("a video in the list blocks Facebook and TikTok but not Instagram", () => {
    expect(carouselBlock("FB", [pic, vid])).toBe("carouselFbPhotosOnly");
    expect(carouselBlock("TT", [vid, pic])).toBe("carouselTtPhotosOnly");
    expect(carouselBlock("IG", [pic, vid])).toBeNull();
  });

  it("the reasons exist as sentences in every language", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const w = dict(lang).actions.publish;
      for (const key of ["carouselNoYoutube", "carouselFbPhotosOnly", "carouselTtPhotosOnly"] as const) expect(w[key].length).toBeGreaterThan(10);
    }
  });

  it("switches off only the platforms that cannot take the list", () => {
    const on = { FB: true, IG: true, TT: true, YT: true };
    expect(withoutCarouselBlocked(on, [pic, vid])).toEqual({ FB: false, IG: true, TT: false, YT: false });
    expect(withoutCarouselBlocked(on, [pic, pic])).toEqual({ FB: true, IG: true, TT: true, YT: false });
    expect(withoutCarouselBlocked(on, [vid])).toEqual(on);
  });

  it("room: ten in a carousel, one in a story", () => {
    expect(roomFor(0, false)).toBe(10);
    expect(roomFor(3, false)).toBe(7);
    expect(roomFor(10, false)).toBe(0);
    expect(roomFor(0, true)).toBe(1);
    expect(roomFor(1, true)).toBe(0);
    expect(roomFor(3, true)).toBe(0);
  });

  it("moves a file earlier or later without changing the others, and ignores a move off the ends", () => {
    expect(moveItem(["a", "b", "c"], 1, 0)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 1, 2)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveItem(["a", "b", "c"], 2, 3)).toEqual(["a", "b", "c"]);
    const list = ["a", "b"];
    moveItem(list, 0, 1);
    expect(list).toEqual(["a", "b"]);
  });
});
