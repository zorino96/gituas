import { describe, expect, it, vi } from "vitest";

// Only for the voice note number below: its module reads the database, the knowledge sheet itself does not.
vi.mock("@/lib/db", () => ({ db: {} }));

import { MODEL_CATALOG } from "@/lib/ai/catalog";
import { AI_USD, MCP_LATER_USD, SHOP_USD, TOPUP_USD } from "@/lib/billing/prices";
import { aiPlanFacts, buildKnowledge, planFacts } from "@/lib/assistant/knowledge";
import { AI_PLAN_LIMITS, AI_TIER_CAPS, SHOP_LIMITS, STORE_PLANS } from "@/lib/shop/plans";
import { VOICE_NOTES_PER_BUYER_PER_DAY } from "@/lib/shop/voice-note";
import { SHOP_ACCOUNT_CAP } from "@/lib/oauth/account-limit";
import { SUPPORT_WHATSAPP, SUPPORT_WHATSAPP_DISPLAY, supportWhatsAppUrl } from "@/lib/support";

const ALL = { max: true, video: true, pictures: true };

describe("the knowledge sheet", () => {
  it("states each plan's price and numbers from the tables the product runs on", () => {
    const facts = planFacts(ALL);
    for (const plan of STORE_PLANS) {
      const price = SHOP_USD[plan];
      if (price) expect(facts).toContain(`${price} US dollars per shop per month`);
      const l = SHOP_LIMITS[plan];
      if (l.videosPerMonth > 0) expect(facts).toContain(`up to ${l.videosPerMonth} AI video ads`);
      if (l.imagesPerMonth > 0) expect(facts).toContain(`${l.imagesPerMonth} AI pictures a month (no daily count)`);
    }
    // The free plan says it has no videos, the Opus plan says it has the strongest model.
    expect(facts).toMatch(/Free:[^\n]*no AI video ads/);
    expect(facts).toMatch(/Max:[^\n]*Claude Opus/);
  });

  it("says Gituas is a website that installs on the phone, not a store app", () => {
    expect(buildKnowledge(ALL)).toMatch(/website that installs on the phone, and is not in the App Store or Google Play/);
  });

  it("leaves out what is not switched on: Max, AI video, AI pictures", () => {
    const off = buildKnowledge({ max: false, video: false, pictures: false });
    expect(off).not.toContain("- Max:");
    expect(off).not.toContain("AI video ads a month");
    expect(off).not.toContain("- AI video:");
    expect(off).not.toContain("AI pictures a month");
    expect(off).not.toContain("Gituas review");
    expect(off).not.toMatch(/Max \d+/);
    const on = buildKnowledge(ALL);
    expect(on).toContain("- Max:");
    expect(on).toContain("- AI video:");
    expect(on).toContain("There is no count of videos per day");
    expect(on).not.toMatch(/at most \d+ videos? a day/i);
  });

  it("tells the AI plans, top-ups and MCP a new account can buy, from the billing tables, and calls the shop plans older", () => {
    const k = buildKnowledge(ALL);
    const f = aiPlanFacts();
    for (const p of ["BASIC", "PRO", "MAX"]) {
      expect(f).toContain(`${AI_USD[p]} US dollars per workspace per month`);
      expect(f).toContain(`up to ${AI_PLAN_LIMITS[p as "BASIC"].accounts} connected accounts`);
    }
    expect(f).toContain(`${MCP_LATER_USD} US dollars a month`);
    for (const usd of Object.values(TOPUP_USD)) expect(f).toContain(`${usd} US dollars`);
    expect(k).toContain("Older per-shop plans (not sold to new accounts");
    expect(k).toContain("Basic 2, Pro 5, Max 15");
  });

  it("tells the chat's model picker from the catalog and no longer talks of the fast AI model", () => {
    const f = aiPlanFacts();
    expect(f).not.toContain("fast AI model");
    expect(f).toContain("Model picker in the chat");
    expect(f).toContain("real cost");
    for (const m of MODEL_CATALOG) if (m.minPlan !== "MAX") expect(f).toContain(m.label);
    const k = buildKnowledge(ALL);
    expect(k).toContain("delete a Facebook post");
    expect(k).toContain("a deletion always waits for the owner's Confirm");
  });

  it("says a Free workspace has Claude Haiku only: credit and the trial do not open the other models (owner, 2026-12-12)", () => {
    const f = aiPlanFacts();
    // The first step of the picker is a paid plan, not "credit left" or a Free trial.
    expect(f).toContain("any workspace on a paid plan");
    expect(f).not.toMatch(/credit left or a paid plan/);
    expect(f).not.toMatch(/\(a Free trial too\)/);
    expect(f).toMatch(/A Free workspace has Claude Haiku only: [^.]*welcome gift credit[^.]*Free trial do not open the other models/);
    expect(f).toMatch(/- Free: free \(Claude Haiku only, no AI pictures and no AI videos/);
    // It has a small allowance for the words, so the same line must not also say that it has none.
    expect(SHOP_LIMITS.FREE.aiUsd).toBeGreaterThan(0);
    expect(f).not.toContain("no monthly AI allowance");
    // The numbers the sentence leans on really are zero for Free.
    expect(SHOP_LIMITS.FREE.imagesPerMonth).toBe(0);
    expect(SHOP_LIMITS.FREE.videosPerMonth).toBe(0);
  });

  it("carries the support number, the account caps and the allowance rule from the code (from 70 percent a top-up balance pays)", () => {
    const k = buildKnowledge(ALL);
    expect(k).toContain(SUPPORT_WHATSAPP_DISPLAY);
    expect(k).toContain(`Merchant ${SHOP_ACCOUNT_CAP.MERCHANT}`);
    expect(k).toContain("At 70 percent the optional ones go on only from a top-up balance, and stop without one");
    expect(k).toContain("after that only from a top-up balance");
    // The old rule, where only the chat could use a top-up before the whole allowance was gone, is not told any more.
    expect(k).not.toMatch(/Until the whole allowance is used|top-up helps only this chat|spent only after the plan's allowance/);
  });

  it("gives a paid AI plan no counts: the credit is the limit, and the counts belong to the older shop plans", () => {
    const paid = aiPlanFacts(ALL)
      .split("\n")
      .filter((l) => /^- (Basic|Pro|Max):/.test(l));
    expect(paid).toHaveLength(3);
    for (const line of paid) expect(line).toContain("no daily or monthly count of AI replies, videos, pictures, buyer voice notes: the AI credit is the only limit");
    expect(aiPlanFacts(ALL)).not.toMatch(/Free:[^\n]*no daily or monthly count/);
    // What is not switched on here is not named.
    expect(aiPlanFacts({ max: true, video: false, pictures: false })).toContain("no daily or monthly count of AI replies, buyer voice notes");
    const k = buildKnowledge(ALL);
    expect(k).toContain("A paid Gituas AI plan (Basic, Pro, Max) has no monthly number either");
    expect(k).toContain("below belong to these plans only: a paid Gituas AI plan has none of those counts, its AI credit is the limit.");
    expect(k).toContain("On a paid Gituas AI plan every note is paid out of the AI credit");
    expect(k).toContain(`at most ${VOICE_NOTES_PER_BUYER_PER_DAY} a day are read from the same buyer`);
  });

  it("keeps the newest-posts number for a paid AI plan: the heading over the older plans does not take it away", () => {
    const newest = SHOP_LIMITS[AI_TIER_CAPS.BASIC.store].posts;
    expect(SHOP_LIMITS[AI_TIER_CAPS.PRO.store].posts).toBeNull();
    expect(buildKnowledge(ALL)).toContain(`The number of newest posts covered still applies to it: Basic covers the newest ${newest} posts, Pro and Max all posts.`);
    expect(buildKnowledge({ max: false, video: true, pictures: true })).toContain(`Basic covers the newest ${newest} posts, Pro all posts.`);
  });

  it("says what stops at 70 percent: this assistant and buyers' voice notes do, the fixed replies do not", () => {
    const k = buildKnowledge(ALL);
    const optional = k.match(/stop without one \(([^)]*)\)/)![1];
    expect(optional).toContain("reading buyers' voice notes");
    expect(optional).toContain("this assistant"); // src/lib/ai/chat.ts books every call of the chat as optional work
    expect(k).toContain("The fixed replies and the reading of buyers' typed messages go on until 100 percent, and after that only from a top-up balance.");
    expect(k).not.toMatch(/[Tt]his assistant[^.]*until 100 percent/);
    expect(k).toContain('From 70 percent without a balance, a message that needed an AI-written reply and has no product card also waits under "needs you" with the reason that the AI allowance is used up.');
  });

  it("names the flood stop of voice notes per shop, from the plans' own numbers", () => {
    const n = (p: "BASIC" | "PRO" | "MAX") => AI_TIER_CAPS[p].voiceNotesPerDay.toLocaleString("en-US");
    expect(buildKnowledge(ALL)).toContain(`reading ends for a shop at ${n("BASIC")} (Basic), ${n("PRO")} (Pro) or ${n("MAX")} (Max) notes in one day`);
    expect(buildKnowledge({ max: false, video: true, pictures: true })).toContain(`reading ends for a shop at ${n("BASIC")} (Basic) or ${n("PRO")} (Pro) notes in one day`);
  });

  it("does not claim what the product does not do", () => {
    const k = buildKnowledge(ALL);
    // Verified against the code by the 2026-10-13 review.
    expect(k).not.toMatch(/the brand \(logo, colours, tagline\)/);
    expect(k).not.toMatch(/posting hours the owner sets/);
    expect(k).toMatch(/automatic replies START OFF/);
    expect(k).toMatch(/TikTok is always posted at once/);
    expect(k).toMatch(/Facebook and Instagram ads are made in Meta's Ads Manager/);
    expect(k).not.toMatch(/does not read links|does not run or pay for ads/);
  });

  it("does not mention the models' internal prices or the money allowance", () => {
    const k = buildKnowledge(ALL);
    expect(k).not.toMatch(/\$\d/);
    expect(k).not.toMatch(/USD/);
  });

  it("tells about the setup questions and the weekly note only while they are switched on, and promises nothing", () => {
    delete process.env.BUSINESS_PROFILE_ENABLED;
    const off = buildKnowledge(ALL);
    expect(off).not.toMatch(/setup questions/);
    expect(off).not.toMatch(/Sunday morning/);
    process.env.BUSINESS_PROFILE_ENABLED = "1";
    try {
      const on = buildKnowledge(ALL);
      expect(on).toMatch(/setup questions/);
      expect(on).toMatch(/Sunday morning/);
      expect(on).toMatch(/not market data and predicts nothing/);
      expect(on).toMatch(/only the facts the owner switches on are ever told to buyers/);
      expect(on).not.toMatch(/will (sell|grow|increase)/);
    } finally {
      delete process.env.BUSINESS_PROFILE_ENABLED;
    }
  });
});

describe("the owner's automatic rules", () => {
  it("are told about only while they are switched on, and described as they really behave", () => {
    delete process.env.SHOP_RULES_ENABLED;
    expect(buildKnowledge(ALL)).not.toMatch(/Automatic rules/);
    process.env.SHOP_RULES_ENABLED = "1";
    try {
      const on = buildKnowledge(ALL);
      expect(on).toMatch(/Automatic rules: the owner can ask the chat for a rule/);
      // honest about what a rule is and is not
      expect(on).toMatch(/owner's own fixed text/);
      expect(on).toMatch(/A rule uses no AI of its own: no AI writes its text/);
      expect(on).toMatch(/never answers orders, complaints, abuse or spam/);
      expect(on).toMatch(/works only while automatic replies are on/);
      expect(on).toMatch(/cannot wait for a timer, pause a conversation, write first or write to many people/);
      expect(on).toMatch(/starts it at once/);
      expect(on).not.toMatch(/will (sell|grow|increase)/);
    } finally {
      delete process.env.SHOP_RULES_ENABLED;
    }
  });
});

describe("support", () => {
  it("is the number the owner gave, as a wa.me link", () => {
    expect(SUPPORT_WHATSAPP).toBe("9647710106009");
    expect(supportWhatsAppUrl()).toBe("https://wa.me/9647710106009");
    expect(supportWhatsAppUrl("سڵاو")).toBe(`https://wa.me/9647710106009?text=${encodeURIComponent("سڵاو")}`);
  });
});
