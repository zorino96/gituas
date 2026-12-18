import { describe, expect, it } from "vitest";

import { youTubeLanguage, youTubeMetadata } from "@/lib/publishers/youtube";

// A Sorani video sent with language "ckb" was refused whole by YouTube (400 INVALID_REQUEST_METADATA, December 2026): YouTube has
// no Kurdish code, so the label is left out and the upload goes through.
describe("the video language YouTube is given", () => {
  it("leaves out a language YouTube does not have, Kurdish among them", () => {
    for (const l of ["ckb", "ku", "kmr", "sdh", "xx"]) expect(youTubeLanguage(l)).toBeNull();
    const meta = youTubeMetadata({ title: "t", description: "d", privacy: "public", madeForKids: false, defaultLanguage: "ckb", defaultAudioLanguage: "ckb" });
    expect(meta.resource.snippet).not.toHaveProperty("defaultLanguage");
    expect(meta.resource.snippet).not.toHaveProperty("defaultAudioLanguage");
  });
  it("keeps the ones it has, also by their first part", () => {
    expect(youTubeLanguage("ar")).toBe("ar");
    expect(youTubeLanguage("en-US")).toBe("en");
    expect(youTubeLanguage("en-GB")).toBe("en-GB");
    expect(youTubeLanguage("he")).toBe("iw");
    expect(youTubeMetadata({ title: "t", description: "d", privacy: "public", madeForKids: false, defaultLanguage: "ar" }).resource.snippet).toMatchObject({ defaultLanguage: "ar" });
  });
});
