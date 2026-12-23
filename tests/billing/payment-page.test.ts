import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Lang } from "@/lib/i18n/lang";

// What a buyer reads before paying: what the payment does to what already runs, and which money the card is charged.

const m = vi.hoisted(() => ({ lang: "en" as "ckb" | "ar" | "en", preview: null as unknown, mcpUsd: 10, asked: [] as unknown[] }));

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("@/lib/i18n", async () => {
  const [{ ar }, { ckb }, { en }] = await Promise.all([import("@/lib/i18n/ar"), import("@/lib/i18n/ckb"), import("@/lib/i18n/en")]);
  return { getLang: async () => m.lang, dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb) };
});
vi.mock("@/app/app/data", () => ({ requireWorkspace: vi.fn(async () => ({ id: "t1", role: "OWNER" })), listWorkspaces: vi.fn(async () => []) }));
vi.mock("@/app/app/billing/actions", () => ({ startAiCheckoutAction: vi.fn(), startShopCheckoutAction: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { store: { findFirst: vi.fn(async () => ({ id: "s1", plan: "MERCHANT" })) } } }));
vi.mock("@/lib/billing/wayl", () => ({ waylConfigured: () => true }));
vi.mock("@/lib/billing/mcp-offer", () => ({ mcpUsdFor: vi.fn(async () => m.mcpUsd) }));
vi.mock("@/lib/billing/what-paying-does", () => ({
  whatPayingDoes: vi.fn(async (q: unknown) => {
    m.asked.push(q);
    return m.preview;
  }),
}));

import { AiBilling, type AiBillingView } from "@/app/app/billing/ai-billing";
import ConfirmPage from "@/app/app/billing/confirm/page";
import { coversMoreThanAPeriod } from "@/app/app/billing/pay-note";
import { kuDate } from "@/app/app/format";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { LangProvider } from "@/lib/i18n/client";
import { en } from "@/lib/i18n/en";

const DICT = { ar, ckb, en };
const currentUntil = new Date("2027-01-10T09:00:00.000Z");
const until = new Date("2027-01-23T09:00:00.000Z");
const day = (lang: Lang, d: Date) => kuDate(d.toISOString(), DICT[lang]);

const preview = (kind: string, over: Record<string, unknown> = {}) => ({ kind, current: "PRO", currentUntil, daysLeft: 17, until, ...over });

const confirm = async (lang: Lang, q: { product: string; plan: string; store?: string }) => {
  m.lang = lang;
  return renderToStaticMarkup(await ConfirmPage({ searchParams: Promise.resolve(q) }));
};

beforeEach(() => {
  m.preview = null;
  m.asked = [];
});

describe("the note above the pay button", () => {
  it("says nothing when there is nothing to say", async () => {
    for (const p of [null, preview("new", { current: null, currentUntil: null, daysLeft: 0 })]) {
      m.preview = p;
      const html = await confirm("en", { product: "AI", plan: "PRO" });
      expect(html).not.toContain('class="gm-note"');
      expect(html).toContain("gm-pay-go");
    }
    expect(m.asked[0]).toEqual({ tenantId: "t1", product: "AI", plan: "PRO", storeId: null });
  });

  it("warns that renewing starts a new month and drops the days left", async () => {
    m.preview = preview("renew");
    const want: Record<Lang, string> = {
      en: `Your Pro plan runs until ${day("en", currentUntil)}. If you pay now, a new month starts today and ends on ${day("en", until)}. The days left (17) are not added, and your AI allowance starts again in full.`,
      ckb: `تا ${day("ckb", currentUntil)} چالاکە. ئەگەر ئێستا پارە بدەیت، مانگێکی نوێ ئەمڕۆ دەست پێدەکات و لە ${day("ckb", until)} تەواو دەبێت. ڕۆژە ماوەکان (١٧) زیاد ناکرێن، و بڕی AI ـەکەت بە تەواوی لە سەرەتاوە دەست پێدەکاتەوە.`,
      ar: `مفعّلة حتى ${day("ar", currentUntil)}. إذا دفعت الآن يبدأ شهر جديد اليوم وينتهي في ${day("ar", until)}. الأيام المتبقية (١٧) لا تُضاف، وتبدأ حصة الذكاء الاصطناعي من جديد كاملة.`,
    };
    for (const lang of ["en", "ckb", "ar"] as const) expect(await confirm(lang, { product: "AI", plan: "PRO" })).toContain(want[lang]);
  });

  it("leaves out the days when none are left, and the AI allowance for an older shop plan", async () => {
    m.preview = preview("renew", { daysLeft: 0 });
    const none = await confirm("en", { product: "AI", plan: "PRO" });
    expect(none).not.toContain("days left");
    expect(none).toContain("Your AI allowance starts again in full.");

    m.preview = preview("renew", { current: "MERCHANT" });
    const shop = await confirm("en", { product: "SHOP", plan: "MERCHANT", store: "s1" });
    expect(shop).toContain("The days left (17) are not added.");
    expect(shop).not.toContain("AI allowance");
  });

  it("says that a change of plan converts the days and keeps the allowance", async () => {
    m.preview = preview("change", { current: "BASIC" });
    const want: Record<Lang, string> = {
      en: `The days left of your Basic plan (17) are converted: Pro runs until ${day("en", until)}. What is left of your AI allowance is added to the new one.`,
      ckb: `(١٧) دەگۆڕدرێن`,
      ar: `وما تبقّى من حصة الذكاء الاصطناعي يُضاف إلى الحصة الجديدة.`,
    };
    for (const lang of ["en", "ckb", "ar"] as const) expect(await confirm(lang, { product: "AI", plan: "PRO" })).toContain(want[lang]);
    expect(await confirm("ckb", { product: "AI", plan: "PRO" })).toContain("ئەوەی لە بڕی AI ـەکەت ماوە دەخرێتە سەر بڕە نوێیەکە.");
  });

  it("says that a given plan of another name is replaced, days and all", async () => {
    m.preview = preview("new", { current: "MAX" });
    const want: Record<Lang, string> = {
      en: `If you pay now, Basic replaces your Max plan (which runs until ${day("en", currentUntil)}) and runs until ${day("en", until)}. The days left of Max are not added.`,
      ckb: "زیاد ناکرێن.",
      ar: `وتستمر حتى ${day("ar", until)}.`,
    };
    for (const lang of ["en", "ckb", "ar"] as const) expect(await confirm(lang, { product: "AI", plan: "BASIC" })).toContain(want[lang]);
  });

  it("promises nothing about the allowance that the payment does not do", async () => {
    m.preview = preview("renew", { calendar: true });
    expect(await confirm("en", { product: "AI", plan: "PRO" })).not.toContain("starts again in full");
    m.preview = preview("change", { current: "BASIC", carries: false });
    expect(await confirm("en", { product: "AI", plan: "PRO" })).not.toContain("What is left of your AI allowance");
  });

  it("says that MCP days are added after what is paid", async () => {
    m.preview = preview("stack", { current: "UNLIMITED" });
    const want: Record<Lang, string> = {
      en: `MCP Unlimited is paid until ${day("en", currentUntil)}. The new days are added after it, so it runs until ${day("en", until)}.`,
      ckb: `MCP بێ سنوور تا ${day("ckb", currentUntil)} پارەی دراوە. ڕۆژە نوێیەکان دوای ئەوە زیاد دەکرێن، بۆیە تا ${day("ckb", until)} چالاک دەبێت.`,
      ar: `اشتراك MCP بلا حدود مدفوع حتى ${day("ar", currentUntil)}. تُضاف الأيام الجديدة بعده، فيبقى مفعّلاً حتى ${day("ar", until)}.`,
    };
    for (const lang of ["en", "ckb", "ar"] as const) expect(await confirm(lang, { product: "MCP", plan: "UNLIMITED" })).toContain(want[lang]);
  });

  it("takes no money for a plan that already runs longer than a new month", async () => {
    m.preview = preview("covered");
    const want: Record<Lang, string> = {
      en: `Your Pro plan already runs until ${day("en", currentUntil)}, longer than a new month. There is nothing to pay now. If you need more AI before then, top up your balance.`,
      ckb: "کە لە مانگێکی نوێ درێژترە. ئێستا پێویست بە پارەدان ناکات.",
      ar: "أي لأكثر من شهر جديد، فلا حاجة للدفع الآن.",
    };
    for (const lang of ["en", "ckb", "ar"] as const) {
      const html = await confirm(lang, { product: "AI", plan: "PRO" });
      expect(html).toContain(want[lang]);
      expect(html).not.toContain("gm-pay-go");
      expect(html).not.toContain(DICT[lang].billing.confirm.goesToWayl.slice(0, 8));
      expect(html).not.toContain("29,250");
    }
  });
});

describe("the money the card is charged", () => {
  it("is named in dinar under the dollar price, in each language", async () => {
    const want: Record<Lang, string> = {
      en: "The payment is taken in Iraqi dinar: 29,250 IQD. A bank outside Iraq converts it at its own rate, so your statement can show more than $19.00.",
      ckb: `پارەدانەکە بە دیناری عێراقی وەردەگیرێت: ${ckb.fmt.num(29250)} دینار. بانکێک لە دەرەوەی عێراق بە نرخی خۆی دەیگۆڕێتەوە، بۆیە لەوانەیە بڕی سەر حسابەکەت لە $19.00 زیاتر بێت.`,
      ar: `يُستوفى المبلغ بالدينار العراقي: ${ar.fmt.num(29250)} دينار. والبنك خارج العراق يحوّله بسعره الخاص، لذلك قد يظهر في كشف حسابك مبلغ أعلى من $19.00.`,
    };
    for (const lang of ["en", "ckb", "ar"] as const) expect(await confirm(lang, { product: "AI", plan: "PRO" })).toContain(want[lang]);
  });

  it("uses the MCP price of this workspace", async () => {
    m.mcpUsd = 10;
    expect(await confirm("en", { product: "MCP", plan: "UNLIMITED" })).toContain("15,500 IQD");
  });

  it("is named for a top-up too, which asks nothing about running plans", async () => {
    expect(await confirm("en", { product: "CREDITS", plan: "CREDITS_5" })).toContain("IQD");
    expect(m.asked).toEqual([]);
  });
});

const view = (over: Partial<AiBillingView> = {}): AiBillingView => ({
  configured: true, env: "live", result: null, aiPlan: "PRO", aiPaidUntil: currentUntil.toISOString(), aiCovered: false, mcpPlan: null, mcpUsd: 10, mcpPaidUntil: null,
  mcpUnlimited: true, mcpFromAiPlan: true, mcpUsedThisMonth: 0, mcpFreeLimit: 30, mcpRepliesUsedThisMonth: 0, mcpRepliesFreeLimit: 100, mcpMessagesUsedThisMonth: 0, mcpMessagesFreeLimit: 100,
  allowance: { usedUsd: 1, totalUsd: 10, creditUsd: 0, perPayment: false }, leftUnits: { replies: 5, videos: 1 },
  plans: [{ code: "PRO", aiUsd: 10, units: { replies: 5, videos: 1 }, opusUsd: 0, accounts: 5, mcp: true, models: [], chats: 100 }],
  ...over,
});

const billing = (lang: Lang, v: AiBillingView) => {
  const props: ComponentProps<typeof AiBilling> = { view: v };
  return renderToStaticMarkup(createElement(LangProvider, { lang } as ComponentProps<typeof LangProvider>, createElement(AiBilling, props)));
};

describe("the plan screen", () => {
  it("offers no renewal of a plan paid for longer than a new month, only says until when", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const html = billing(lang, view({ aiCovered: true }));
      expect(html).toContain(`<button type="button" class="gm-btn block" disabled="">${DICT[lang].billing.activeUntil(day(lang, currentUntil))}</button>`);
      expect(html).not.toContain("product=AI&amp;plan=PRO");
    }
    expect(billing("en", view())).toContain("product=AI&amp;plan=PRO");
  });

  it("counts the allowance by payment or by month, whichever it came with", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const a = DICT[lang].aiPlan;
      const paid = billing(lang, view({ allowance: { usedUsd: 1, totalUsd: 10, creditUsd: 0, perPayment: true } }));
      expect(paid).toContain(a.usedPaidRow);
      expect(paid).toContain(a.usedPaidNote);
      expect(paid).not.toContain(a.usedRow);
      const monthly = billing(lang, view({ allowance: { usedUsd: 1, totalUsd: 10, creditUsd: 0, perPayment: false } }));
      expect(monthly).toContain(a.usedRow);
      expect(monthly).not.toContain(a.usedPaidNote);
    }
    expect(billing("en", view({ allowance: { usedUsd: 1, totalUsd: 10, creditUsd: 0, perPayment: true } }))).toContain("Left from this payment");
  });

  it("calls a plan covered only when more than one period is left", () => {
    const now = Date.parse("2027-01-01T00:00:00.000Z");
    const days = (n: number) => new Date(now + n * 86_400_000);
    expect(coversMoreThanAPeriod(null, now)).toBe(false);
    expect(coversMoreThanAPeriod(days(30), now)).toBe(false);
    expect(coversMoreThanAPeriod(days(31), now)).toBe(true);
  });
});
