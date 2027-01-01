import { describe, expect, it, vi } from "vitest";

// A shop's instructions ended in the middle of a word: the box cut what was pasted at 1,500 characters and said nothing, and the
// assistant read only the last six lines of a chat. Both looked like "Gituas forgot".

vi.mock("@/lib/db", () => ({ db: {} }));

import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { SMART_BRIEF_MAX } from "@/lib/shop/brief";
import { smartReply, type SmartInput } from "@/lib/shop/smart";

const input = (over: Partial<SmartInput>): SmartInput => ({
  kind: "dm_followup", lang: "ckb", brief: "", message: "سڵاو",
  facts: { shop: "s", tagline: null, delivery: [], asked: null, catalog: [], orderLink: null, ownerDm: null, profile: [] }, ...over,
}) as SmartInput;
const asked = async (over: Partial<SmartInput>) => {
  const seen: { system: string; user: string }[] = [];
  await smartReply(input(over), (async (a: { system: string; user: string }) => (seen.push(a), { data: { reply: "باشە" } })) as never);
  return seen[0];
};

describe("the owner's instructions", () => {
  it("reach the assistant to the last word", async () => {
    const brief = `${"وشە ".repeat(900)}کۆتایی`;
    expect(brief.length).toBeLessThan(SMART_BRIEF_MAX);
    const { system, user } = await asked({ brief });
    expect(system + user).toContain("کۆتایی");
  });

  it("have a count, and a warning at the limit, in every language of the app", () => {
    for (const t of [ckb, ar, en]) {
      expect(t.automation.smartBriefCount(1498, SMART_BRIEF_MAX)).toMatch(/1,498.*4,000/);
      expect(t.automation.smartBriefCount(4000, SMART_BRIEF_MAX)).not.toBe(t.automation.smartBriefCount(3999, SMART_BRIEF_MAX));
    }
  });
});

it("reads more of the chat than the last six lines", async () => {
  const history = Array.from({ length: 14 }, (_, i) => ({ from: i % 2 ? ("shop" as const) : ("buyer" as const), text: `line-${i}-` }));
  const { user } = await asked({ history });
  for (const h of history) expect(user).toContain(h.text);
});
