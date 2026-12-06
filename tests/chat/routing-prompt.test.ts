import { describe, expect, it } from "vitest";

import { systemPrompt } from "@/lib/chat/system";
import { readFileSync } from "node:fs";

// B7: the model routes connect / WhatsApp / disconnect / language / plan to the in-chat cards, never to Settings.
const prompt = systemPrompt({
  lang: "en",
  uiNames: { today: "Today", settings: "Settings" },
  state: { shops: [{ name: "Shop", plan: "FREE" }] },
  features: { max: false, video: false, pictures: false },
  attachments: [],
  buttons: { confirm: "Confirm", cancel: "Cancel" },
  nowBaghdad: "2026-12-02 10:00",
});
// Tool modules pull in next-auth; the descriptions are checked from source instead of importing every tool.
const src = (f: string) => readFileSync(`src/lib/chat/tools/${f}.ts`, "utf8");
const has = (f: string, n: string) => src(f).includes(`name: "${n}"`);

describe("routing prompt", () => {
  it("connect TikTok / WhatsApp goes to show_accounts, not Settings: the tool says so, the prompt has no rule", () => {
    expect(prompt).not.toContain("call show_accounts");
    expect(src("reads-accounts")).toMatch(/\(WhatsApp too\)/);
    expect(src("reads-accounts")).toMatch(/never send them to Settings for that/);
  });
  it("disconnect Instagram is a confirmed disconnect_accounts card", () => {
    expect(prompt).not.toContain("Disconnecting an account is not possible");
    expect(has("writes-reset", "disconnect_accounts")).toBe(true);
  });
  it("change language goes to show_language: only the tap changes it, said in the tool's description", () => {
    expect(has("reads-language", "show_language")).toBe(true);
    expect(src("reads-language")).toMatch(/only their tap does/);
  });
  it("what is my plan goes to get_plan_usage: a plan card with an Upgrade button, said in the tool's description", () => {
    expect(has("reads", "get_plan_usage")).toBe(true);
    expect(src("reads")).toMatch(/plan card with accounts used against allowed and an Upgrade button/);
  });
  it("set_whatsapp_number is the order-link number, not the inbox", () => {
    const d = src("writes-shop");
    expect(d).toMatch(/order-link WhatsApp number/);
    expect(d).toMatch(/NOT the WhatsApp inbox/);
  });
});
