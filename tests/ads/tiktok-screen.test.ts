import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// What the Boost page's TikTok create step shows about money: dollars, and for an ad account billed in dinar the amounts TikTok gets.

vi.mock("@/app/app/boost/actions", () => ({ createTikTokCampaignAction: vi.fn(), prepareTikTokCampaignAction: vi.fn() }));

import { DinarHint, TikTokCampaignList } from "@/app/app/boost/tiktok-create";
import type { CampaignView } from "@/lib/ads/tiktok-create";
import { LangProvider } from "@/lib/i18n/client";

// The provider takes its child as a prop: its type requires it.
// eslint-disable-next-line react/no-children-prop
const html = (el: ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang: "en", children: el }));

const row: CampaignView = {
  id: "r1",
  status: "CREATED",
  advertiserId: "7001",
  campaignId: null,
  adgroupId: null,
  adId: null,
  currency: "IQD",
  dailyMinor: 32_750,
  days: 7,
  totalMinor: 229_250,
  objective: "VIDEO_VIEWS",
  startDay: "2026-12-05",
  endDay: "2026-12-11",
  createdAt: "2026-12-04T10:00:00.000Z",
  error: null,
};

describe("TikTok create screen money", () => {
  it("lists a dinar account's campaign in dollars when the amount was saved, else in dinar", () => {
    const list = (r: CampaignView) => html(createElement(TikTokCampaignList, { campaigns: [r], advertiserId: "7001" }));
    const dollars = list({ ...row, dailyUsdCents: 2500 });
    expect(dollars).toContain("$25 a day for 7 days");
    expect(dollars).toContain("Most it can spend: $175");
    expect(dollars).not.toContain("IQD");
    expect(list(row)).toContain("Most it can spend: 229,250 IQD");
  });

  it("hints the dinar TikTok gets only for a dinar account", () => {
    expect(html(createElement(DinarHint, { daily: 25, days: 7, rate: 1310 }))).toContain("At TikTok, in dinar: 32,750 IQD a day, 229,250 IQD in all");
    expect(html(createElement(DinarHint, { daily: 25, days: 7 }))).toBe("");
    expect(html(createElement(DinarHint, { daily: Number.NaN, days: 7, rate: 1310 }))).toBe("");
  });
});
