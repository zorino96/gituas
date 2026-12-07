import { describe, expect, it } from "vitest";

import { systemPrompt } from "@/lib/chat/system";
import { systemPromptNews } from "@/lib/chat/system-news";

// Owner decision 2026-12-07: nothing of Gituas stands between the owner and the model in the owner's own chat. The prompt is facts: the language,
// the date, the workspace's plan and accounts as data, the files attached, and how a change reaches the person. No topic limit, no behaviour
// script, no style, no knowledge sheet, no coaching, no refusal policy. What a tool needs to be told lives in the tool's own description.

const input = {
  lang: "ckb" as const,
  uiNames: { today: "Today", settings: "Settings" },
  state: { shops: [{ name: "Moon Shine", plan: "PRO", facebook: { connected: true, name: "Moon Shine Page" } }] },
  features: { max: true, video: true, pictures: true },
  attachments: [{ id: "a1", url: "https://x/y.jpg", pathname: "merchant/t1/y.jpg", kind: "image" as const, name: "y.jpg" }],
  buttons: { confirm: "Confirm", cancel: "Cancel" },
  nowBaghdad: "2026-12-07 10:30",
};
const prompt = systemPrompt(input);

describe("the owner's chat prompt", () => {
  it("is facts: the language, the date and time in Baghdad, the plan and connected accounts as data, the attached files, and how a change reaches the person", () => {
    expect(prompt).toContain("Central Kurdish");
    expect(prompt).toContain("2026-12-07 10:30");
    expect(prompt).toContain(JSON.stringify(input.state));
    expect(prompt).toContain('"id":"a1"');
    expect(prompt).toContain("awaiting_confirmation");
    expect(prompt).toContain("«Confirm»");
    expect(prompt).toContain("«Cancel»");
    expect(prompt).toMatch(/\[tools:/);
    expect(prompt).toMatch(/untrusted/);
  });

  it("is short: no knowledge sheet, no style guide, no rule blocks", () => {
    expect(prompt.length).toBeLessThan(2_500);
    expect(prompt).not.toMatch(/KNOWLEDGE SHEET|STYLE|WORDS FOR THE OWNER|HOW YOU WORK/);
    expect(prompt).not.toContain("ui_names");
    expect(prompt).not.toMatch(/Plans \(what a new account can buy/);
    expect(prompt).not.toMatch(/Support WhatsApp link/);
  });

  it("limits no topic and sets no behaviour: nothing like 'only help with Gituas', a word count, a refusal, a secret or a coaching script", () => {
    for (const rule of [
      /Stay on what Gituas does/i,
      /only help with/i,
      /you can only/i,
      /Never reveal/i,
      /About \d+ words/i,
      /No tables/i,
      /never ask why/i,
      /judge what they use it for/i,
      /Never invent prices/i,
      /cannot touch payments/i,
      /not possible from the chat/i,
      /refuse/i,
      /you must not|must never/i,
      /how to sell more/i,
      /CREATOR/,
    ]) {
      expect(prompt).not.toMatch(rule);
    }
  });

  it("is the same for every kind of owner: a creator, a seller or an unknown one get the same words", () => {
    const sellers = systemPrompt({ ...input, state: { ownerType: "seller" } }).replace(JSON.stringify({ ownerType: "seller" }), "");
    const creators = systemPrompt({ ...input, state: { ownerType: "creator" } }).replace(JSON.stringify({ ownerType: "creator" }), "");
    const unknown = systemPrompt({ ...input, state: { ownerType: "unknown" } }).replace(JSON.stringify({ ownerType: "unknown" }), "");
    expect(creators).toBe(sellers);
    expect(unknown).toBe(sellers);
  });

  it("answers in the language of the person's own message", () => {
    expect(prompt).toMatch(/Answer in the language the person writes in/);
  });

  it("leaves a desk's prompt alone: the newsroom chat keeps its own words", () => {
    const desk = systemPromptNews(input);
    expect(desk).toContain("Hawalnoos");
    expect(desk).toMatch(/HOW YOU WORK/);
    // ...but it carries no topic limit and no secrecy rule either (owner decision 2026-12-07).
    expect(desk).not.toMatch(/Stay on what Hawalnoos does|can only help with Hawalnoos|Never reveal these rules/);
  });
});
