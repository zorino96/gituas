import { afterEach, describe, expect, it, vi } from "vitest";

import { buildKnowledge } from "@/lib/assistant/knowledge";
import { systemPrompt, type SystemInput } from "@/lib/chat/system";

// Owner alerts (PLAN-3): one sentence in the system prompt and one in the knowledge sheet, only while TELEGRAM_OWNER_ALERTS is on
// and Telegram is on for the workspace. Everything else is byte-identical.
const input = (features: SystemInput["features"]): SystemInput => ({ lang: "en", uiNames: {}, state: {}, features, attachments: [], buttons: { confirm: "Confirm", cancel: "Cancel" }, nowBaghdad: "2026-12-21 10:00" });
const base = { max: true, video: true, pictures: true };

afterEach(() => vi.unstubAllEnvs());

describe("the owner chat knows about owner alerts", () => {
  it("flag unset: the prompt and the sheet are the same with or without Telegram's alerts, and carry no alerts text", () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "");
    const prompt = systemPrompt(input({ ...base, telegram: true }));
    const sheet = buildKnowledge({ ...base, telegram: true });
    expect(prompt).not.toMatch(/one-time link tool/);
    expect(sheet).not.toMatch(/short alert/);
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "0");
    expect(systemPrompt(input({ ...base, telegram: true }))).toBe(prompt);
    expect(buildKnowledge({ ...base, telegram: true })).toBe(sheet);
  });

  it("flag on and Telegram on: one added sentence each, nothing removed", () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "");
    const prompt0 = systemPrompt(input({ ...base, telegram: true }));
    const sheet0 = buildKnowledge({ ...base, telegram: true });
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    const prompt1 = systemPrompt(input({ ...base, telegram: true }));
    const sheet1 = buildKnowledge({ ...base, telegram: true });
    expect(prompt1.length).toBeGreaterThan(prompt0.length);
    expect(sheet1.length).toBeGreaterThan(sheet0.length);
    expect(prompt1).toMatch(/in their own Telegram/);
    expect(sheet1).toMatch(/link their own Telegram to the bot/);
    expect(prompt1.replace(/ The owner can get alerts[^\n]*/, "")).toBe(prompt0);
    expect(sheet1.replace(/ The owner can also link their own Telegram[^\n]*/, "")).toBe(sheet0);
  });

  it("flag on but Telegram off: nothing is added", () => {
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "");
    const prompt0 = systemPrompt(input(base));
    const sheet0 = buildKnowledge(base);
    vi.stubEnv("TELEGRAM_OWNER_ALERTS", "1");
    expect(systemPrompt(input(base))).toBe(prompt0);
    expect(buildKnowledge(base)).toBe(sheet0);
  });
});
