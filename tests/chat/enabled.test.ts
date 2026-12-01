import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { chatEnabled, chatOnly } from "@/lib/chat/enabled";

const KEYS = ["CHAT_ENABLED", "CHAT_ONLY"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const set = (chat: string | undefined, only: string | undefined) => {
  if (chat === undefined) delete process.env.CHAT_ENABLED;
  else process.env.CHAT_ENABLED = chat;
  if (only === undefined) delete process.env.CHAT_ONLY;
  else process.env.CHAT_ONLY = only;
};

describe("chatOnly", () => {
  it("is on only when CHAT_ONLY=1 and the chat is on", () => {
    set(undefined, "1");
    expect(chatOnly()).toBe(true);
  });

  it("CHAT_ENABLED=0 always wins over CHAT_ONLY=1", () => {
    set("0", "1");
    expect(chatEnabled()).toBe(false);
    expect(chatOnly()).toBe(false);
  });

  it("is off when CHAT_ONLY is unset, so behaviour is unchanged", () => {
    set(undefined, undefined);
    expect(chatOnly()).toBe(false);
    expect(chatEnabled()).toBe(true);
  });
});
