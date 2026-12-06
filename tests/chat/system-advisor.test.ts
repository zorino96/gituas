import { afterEach, describe, expect, it } from "vitest";

import { hasProfileState, systemPrompt } from "@/lib/chat/system";

// hasProfileState (the account data carries the setup interview's fields only while BUSINESS_PROFILE_ENABLED is on). The advisor rules that used
// to be in the chat's prompt are gone (owner decision 2026-12-07): the flag is accepted and changes nothing.

afterEach(() => {
  delete process.env.BUSINESS_PROFILE_ENABLED;
});

const FEATURES = { max: false, video: false, pictures: false };
const prompt = (state: unknown, advisor?: boolean) =>
  systemPrompt({
    lang: "en",
    uiNames: { today: "Today", settings: "Settings" },
    state,
    features: FEATURES,
    attachments: [],
    advisor,
    buttons: { confirm: "Confirm", cancel: "Cancel" },
    nowBaghdad: "2026-10-25 10:00",
  });

const withInterview = (setupInterview: "done" | "not done yet") => ({ shops: [{ name: "Shop", plan: "FREE", setupInterview }] });

describe("hasProfileState", () => {
  it("is true when a shop's data carries the setup interview, done or not", () => {
    expect(hasProfileState(withInterview("done"))).toBe(true);
    expect(hasProfileState(withInterview("not done yet"))).toBe(true);
    expect(hasProfileState({ shops: [{ name: "A" }, { name: "B", setupInterview: "done" }] })).toBe(true);
  });

  it("is false when the interview is switched off (the field is missing), whatever else the data holds", () => {
    expect(hasProfileState({ shops: [{ name: "Shop", plan: "FREE" }] })).toBe(false);
    expect(hasProfileState({ shops: [] })).toBe(false);
    expect(hasProfileState({})).toBe(false);
    expect(hasProfileState({ shops: "x" })).toBe(false);
    expect(hasProfileState(null)).toBe(false);
    expect(hasProfileState(undefined)).toBe(false);
    expect(hasProfileState({ shops: [null, 3] })).toBe(false);
  });
});

describe("the advisor flag", () => {
  it("no longer changes the prompt: the owner's chat has no coaching, no number rules and no goal questions", () => {
    const on = prompt(withInterview("done"), true);
    const off = prompt(withInterview("done"), false);
    expect(on).toBe(off);
    for (const gone of [/how to sell more/, /never predict/i, /Never calculate a new number/, /get_business_picture/, /THEIR kind of work/, /never question what the account is used for/, /setupInterview" is "not done yet", say once/]) {
      expect(on).not.toMatch(gone);
    }
  });

  it("still gives the model the account data as data (the plan and the setup answers are in it)", () => {
    expect(prompt(withInterview("done"), true)).toContain(JSON.stringify(withInterview("done")));
  });
});
