import { describe, expect, it } from "vitest";

import { replySwitches } from "@/lib/shop/reply-switches";

const sw = (automationEnabled: boolean, commentRepliesOff = false) => ({ automationEnabled, commentRepliesOff });

describe("replySwitches", () => {
  it("both (the default): on clears the comment switch, off leaves it", () => {
    expect(replySwitches(sw(false, true), { on: true })).toEqual(sw(true));
    expect(replySwitches(sw(true, true), { on: true, where: "both" })).toEqual(sw(true));
    expect(replySwitches(sw(true, true), { on: false })).toEqual(sw(false, true));
  });
  it("comments alone: off keeps the messages as they are, on needs the messages on", () => {
    expect(replySwitches(sw(true), { on: false, where: "comments" })).toEqual(sw(true, true));
    expect(replySwitches(sw(false), { on: false, where: "comments" })).toEqual(sw(false, true));
    expect(replySwitches(sw(true, true), { on: true, where: "comments" })).toEqual(sw(true));
    expect(replySwitches(sw(false), { on: true, where: "comments" })).toBeNull();
  });
  it("messages: on never starts comments that were silent, off is not possible while comments go on", () => {
    expect(replySwitches(sw(false), { on: true, where: "messages" })).toEqual(sw(true, true));
    expect(replySwitches(sw(true), { on: true, where: "messages" })).toEqual(sw(true));
    expect(replySwitches(sw(true), { on: false, where: "messages" })).toBeNull();
    expect(replySwitches(sw(true, true), { on: false, where: "messages" })).toEqual(sw(false, true));
  });
});
