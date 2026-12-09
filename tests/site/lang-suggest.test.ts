import { describe, expect, it } from "vitest";

import { looksIraqi } from "@/app/(site)/_components/lang-suggest";

describe("the Iraq language suggestion", () => {
  it("shows for the Baghdad time zone, or a browser that lists Kurdish or Arabic", () => {
    expect(looksIraqi("Asia/Baghdad", ["en-US"])).toBe(true);
    expect(looksIraqi("Europe/Berlin", ["en-US", "ckb"])).toBe(true);
    expect(looksIraqi("Europe/Berlin", ["ku-Arab-IQ"])).toBe(true);
    expect(looksIraqi(undefined, ["ar-EG", "en"])).toBe(true);
  });
  it("stays hidden for everyone else", () => {
    expect(looksIraqi("America/New_York", ["en-US", "es"])).toBe(false);
    expect(looksIraqi("Europe/Berlin", ["de-DE", "fa-IR"])).toBe(false);
    expect(looksIraqi(undefined, [])).toBe(false);
  });
});
