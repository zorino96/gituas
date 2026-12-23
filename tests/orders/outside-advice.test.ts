import { describe, expect, it, vi } from "vitest";

// Audit D7: outside Iraq there is no default Kurdistan place, Sorani language or dinar budget, and the interview does not
// ask for an Iraqi governorate.

vi.mock("@/lib/db", () => ({ db: {} }));

import { outsideSystem as audienceSystem } from "@/lib/orders/ai-audience";
import { outsideSystem as adviceSystem } from "@/lib/orders/post-advice";
import { targetingFor } from "@/lib/orders/targeting";
import { stepsFor } from "@/app/app/setup/setup-client";

const empty = { cities: [], hours: [], languages: [], products: [], messages: 0, orders: 0 };

describe("boost settings", () => {
  it("name no place, no Sorani and no dinar budget outside Iraq", () => {
    const t = targetingFor(empty, null, [], null, true);
    for (const x of Object.values(t)) expect(x).toMatchObject({ locations: [], languages: ["en"], noBudget: true });
  });

  it("are unchanged in Iraq", () => {
    const t = targetingFor(empty, null, []);
    expect(t.FB).toMatchObject({ locations: ["erbil", "sulaymaniyah", "duhok", "halabja"], languages: ["ckb"], dailyIqd: [5000, 15000] });
    expect(t.FB.noBudget).toBeUndefined();
  });
});

describe("the AI advisors outside Iraq", () => {
  it.each([["post advice", adviceSystem], ["buyer audience", audienceSystem]] as const)("%s assumes no country and answers in the owner's language", (_name, system) => {
    const s = system("English");
    expect(s).not.toMatch(/Kurdistan|Sorani|IQD|city codes/);
    expect(s).toContain("English");
  });
});

describe("the setup interview", () => {
  it("skips the Iraqi city question outside Iraq only", () => {
    expect(stepsFor("sell", false, true)).toEqual(["goal", "what", "who", "facts", "tone"]);
    expect(stepsFor("sell", false)).toEqual(["goal", "what", "who", "where", "facts", "tone"]);
  });
});
