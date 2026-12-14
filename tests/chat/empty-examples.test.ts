import { describe, expect, it } from "vitest";

import { emptyExamples } from "@/app/app/assistant/chat-frame-model";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

describe.each([["ckb", ckb], ["ar", ar], ["en", en]] as const)("the example buttons of an empty chat (%s)", (_, d) => {
  const e = d.chat.empty;
  const texts = (o: Partial<Parameters<typeof emptyExamples>[1]>) => emptyExamples(e, { creator: false, connectFirst: false, ...o }).map((x) => x.text);

  it("offers only things that work without an account while nothing is connected", () => {
    expect(texts({ connectFirst: true })).toEqual(e.connectExamples);
    expect(texts({ connectFirst: true, creator: true })).toEqual(e.connectExamples);
    expect(e.connectExamples).toHaveLength(4);
  });

  it("offers a picture or a video only when the plan has them", () => {
    expect(texts({})).toEqual(e.examples);
    expect(texts({ media: { pictures: true, videos: true } })).toEqual(e.examples);
    expect(texts({ media: { pictures: false, videos: false } })).toHaveLength(e.examples.length - 1);
    expect(texts({ creator: true, media: { pictures: false, videos: false } })).toHaveLength(e.creatorExamples.length - 2);
  });

  it("puts the post for tonight and the unfinished caption into the box, and sends the others", () => {
    const fills = (o: object) => emptyExamples(e, { creator: false, connectFirst: false, ...o }).filter((x) => x.fill).length;
    expect(fills({})).toBe(1);
    expect(fills({ creator: true })).toBe(1);
    expect(fills({ connectFirst: true })).toBe(1);
  });
});
