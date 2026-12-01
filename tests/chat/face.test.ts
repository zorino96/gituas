import { describe, expect, it } from "vitest";
import { opensOnChat } from "@/app/app/face";

const base = { merchant: true, canConfigure: true, chatOn: true, cookie: undefined as string | undefined, ui: undefined as string | undefined };

describe("opensOnChat under CHAT_ONLY", () => {
  it("ignores cookie and ?ui=classic", () => {
    expect(opensOnChat({ ...base, chatOnly: true, cookie: "classic", ui: "classic" })).toBe(true);
    expect(opensOnChat({ ...base, chatOnly: true })).toBe(true);
  });
  it("keeps Today for non-configure roles, news workspaces and chat off", () => {
    expect(opensOnChat({ ...base, chatOnly: true, canConfigure: false })).toBe(false);
    expect(opensOnChat({ ...base, chatOnly: true, merchant: false })).toBe(false);
    expect(opensOnChat({ ...base, chatOnly: true, chatOn: false })).toBe(false);
  });
  it("unset behaves as before", () => {
    expect(opensOnChat({ ...base, cookie: "classic" })).toBe(false);
    expect(opensOnChat({ ...base, cookie: "chat", ui: "classic" })).toBe(false);
    expect(opensOnChat({ ...base, cookie: "chat" })).toBe(true);
  });
});
