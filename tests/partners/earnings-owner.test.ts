import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "Mark paid" (the owner's payout entry) and the words/rows of the commission on both pages.

let session: { user: { id: string } } | null = null;
const users: Record<string, { email: string; emailVerified: Date | null }> = {
  owner: { email: "boss@example.com", emailVerified: new Date("2026-01-01") },
  other: { email: "someone@example.com", emailVerified: new Date("2026-01-01") },
};
const payouts: { partnerId: string; amountIqd: number; paidAt: Date; note: string }[] = [];
const balance = vi.fn(async (_id: string, _now?: Date) => 10_000);
let partnerExists = true;
const voids: { partnerId: string; invoiceId: string; reason: string }[] = [];
const locks: string[] = [];
let invoiceRow: { tenantId: string; status: string; env: string } | null = { tenantId: "t1", status: "PAID", env: "live" };
let tenantRow: { referredByPartnerId: string | null } | null = { referredByPartnerId: "p1" };

vi.mock("@/auth", () => ({ auth: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ "accept-language": "en" }),
}));
vi.mock("next/navigation", () => ({ notFound: () => undefined, useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/lib/partners/earnings", () => ({ partnerBalance: (id: string, now?: Date) => balance(id, now), ownerEarnings: async () => new Map() }));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: async (a: { where: { id: string } }) => users[a.where.id] ?? null },
    invoice: { findUnique: async () => invoiceRow },
    tenant: { findUnique: async () => tenantRow },
    partnerVoid: {
      create: async (a: { data: { partnerId: string; invoiceId: string; reason: string } }) => {
        if (voids.some((v) => v.invoiceId === a.data.invoiceId)) throw Object.assign(new Error("unique"), { code: "P2002" });
        voids.push(a.data);
        return a.data;
      },
    },
    // The payout is written inside one transaction that first locks the partner's row (SELECT ... FOR UPDATE).
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          locks.push(strings.join("?") + "|" + values.join(","));
          return partnerExists ? [{ id: String(values[0]) }] : [];
        },
        partnerPayout: {
          create: async (a: { data: { partnerId: string; amountIqd: number; paidAt: Date; note: string } }) => {
            payouts.push(a.data);
            return a.data;
          },
        },
      };
      return fn(tx);
    },
  },
}));

import { recordPayoutAction, voidSaleAction } from "@/app/app/partners/actions";
import { EarningsView } from "@/app/partner/earnings-view";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import type { PartnerEarnings } from "@/lib/partners/earnings";

const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const ok = { partnerId: "p1", amountIqd: 4000, paidOn: today, note: "  cash in Erbil  " };

beforeEach(() => {
  process.env.PARTNERS_ENABLED = "1";
  process.env.PLATFORM_OWNER_EMAIL = "boss@example.com";
  session = { user: { id: "owner" } };
  payouts.length = 0;
  partnerExists = true;
  voids.length = 0;
  locks.length = 0;
  invoiceRow = { tenantId: "t1", status: "PAID", env: "live" };
  tenantRow = { referredByPartnerId: "p1" };
  balance.mockClear();
  balance.mockResolvedValue(10_000);
});
afterEach(() => {
  delete process.env.PARTNERS_ENABLED;
  delete process.env.PLATFORM_OWNER_EMAIL;
});

describe("recordPayoutAction (mark paid)", () => {
  it("writes the payout for the owner, with the note trimmed and the day kept", async () => {
    expect(await recordPayoutAction(ok)).toEqual({ ok: true });
    expect(payouts).toHaveLength(1);
    expect(payouts[0]).toMatchObject({ partnerId: "p1", amountIqd: 4000, note: "cash in Erbil" });
    expect(new Date(payouts[0].paidAt.getTime() + 3 * 3_600_000).toISOString().slice(0, 10)).toBe(today);
  });

  it("nobody else can: another user, a signed-out call and flag off write nothing", async () => {
    session = { user: { id: "other" } };
    expect((await recordPayoutAction(ok)).ok).toBe(false);
    session = null;
    expect((await recordPayoutAction(ok)).ok).toBe(false);
    session = { user: { id: "owner" } };
    delete process.env.PARTNERS_ENABLED;
    expect((await recordPayoutAction(ok)).ok).toBe(false);
    expect(payouts).toHaveLength(0);
  });

  it("refuses a bad amount, a bad date and an unknown partner", async () => {
    for (const amountIqd of [0, -5, 1.5, Number.NaN, 3_000_000_000]) expect((await recordPayoutAction({ ...ok, amountIqd })).ok, String(amountIqd)).toBe(false);
    for (const paidOn of ["", "2026-13-40", "yesterday", "2026-02-30", "2099-01-01"]) expect((await recordPayoutAction({ ...ok, paidOn })).ok, paidOn).toBe(false);
    partnerExists = false;
    expect((await recordPayoutAction(ok)).ok).toBe(false);
    expect(payouts).toHaveLength(0);
  });

  it("never pays out more than the balance (earned minus paid out)", async () => {
    balance.mockResolvedValue(3000);
    const r = await recordPayoutAction({ ...ok, amountIqd: 4000 });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toContain("3,000");
    expect(payouts).toHaveLength(0);
    expect((await recordPayoutAction({ ...ok, amountIqd: 3000 })).ok).toBe(true);
  });

  it("checks the balance and writes inside one transaction that locks the partner's row first", async () => {
    expect(await recordPayoutAction(ok)).toEqual({ ok: true });
    expect(locks).toHaveLength(1);
    expect(locks[0]).toMatch(/FOR UPDATE/);
    expect(locks[0]).toMatch(/"Partner"/);
    expect(locks[0].endsWith("|p1")).toBe(true);
  });

  it("refuses when the balance is zero or below, so it can never go below 0", async () => {
    for (const b of [0, -500]) {
      balance.mockResolvedValue(b);
      expect((await recordPayoutAction({ ...ok, amountIqd: 1 })).ok, String(b)).toBe(false);
    }
    expect(payouts).toHaveLength(0);
  });
});

describe("voidSaleAction (void sale)", () => {
  const good = { partnerId: "p1", ref: "inv1", reason: "  refunded in cash  " };

  it("writes the void once for the owner, with the reason trimmed", async () => {
    expect(await voidSaleAction(good)).toEqual({ ok: true });
    expect(voids).toEqual([{ partnerId: "p1", invoiceId: "inv1", reason: "refunded in cash" }]);
    expect(await voidSaleAction(good)).toEqual({ ok: true }); // twice: still one row
    expect(voids).toHaveLength(1);
  });

  it("nobody else can, and flag off writes nothing", async () => {
    session = { user: { id: "other" } };
    expect((await voidSaleAction(good)).ok).toBe(false);
    session = null;
    expect((await voidSaleAction(good)).ok).toBe(false);
    session = { user: { id: "owner" } };
    delete process.env.PARTNERS_ENABLED;
    expect((await voidSaleAction(good)).ok).toBe(false);
    expect(voids).toHaveLength(0);
  });

  it("needs a reason, a paid live invoice, and a workspace this partner brought", async () => {
    expect((await voidSaleAction({ ...good, reason: "   " })).ok).toBe(false);
    invoiceRow = { tenantId: "t1", status: "PENDING", env: "live" };
    expect((await voidSaleAction(good)).ok).toBe(false);
    invoiceRow = { tenantId: "t1", status: "PAID", env: "test" };
    expect((await voidSaleAction(good)).ok).toBe(false);
    invoiceRow = null;
    expect((await voidSaleAction(good)).ok).toBe(false);
    invoiceRow = { tenantId: "t1", status: "PAID", env: "live" };
    tenantRow = { referredByPartnerId: "someone-else" };
    expect((await voidSaleAction(good)).ok).toBe(false);
    expect((await voidSaleAction({ ...good, ref: "" })).ok).toBe(false);
    expect(voids).toHaveLength(0);
  });
});

const earnings: PartnerEarnings = {
  totals: { pendingIqd: 1200, earnedIqd: 7400, paidIqd: 3000, balanceIqd: 4400 },
  sales: [
    {
      shopNo: 3,
      ref: "inv9",
      voidReason: "",
      label: "Pro",
      paidOn: "2026-12-01",
      endsOn: "2026-12-31",
      status: "pending",
      revenueIqd: 31_000,
      feeIqd: 930,
      costsIqd: 2_500,
      profitIqd: 27_570,
      shareIqd: 13_785,
      parts: [
        { key: "ai", iqd: 1000, basis: "recorded" },
        { key: "pictures", iqd: 300, basis: "counted" },
        { key: "videos", iqd: 0, basis: "included" },
        { key: "voice", iqd: 400, basis: "assumed" },
        { key: "infra", iqd: 800, basis: "assumed" },
      ],
      restIqd: 900,
      frozen: false,
    },
  ],
  payouts: [{ id: "p1", amountIqd: 3000, paidOn: "2026-12-10", note: "cash" }],
};

describe("the commission as the pages show it", () => {
  it("says in each language that the partner gets half of the profit, with the costs named", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = PARTNER_WORDS[lang].earn;
      expect(w.explain.length, lang).toBeGreaterThan(20);
      const html = renderToStaticMarkup(createElement(EarningsView, { lang, earnings, owner: true }));
      expect(html, lang).toContain(w.explain);
      for (const word of [w.pending, w.earned, w.paidOut, w.balance, w.colRevenue, w.colFee, w.colCosts, w.colProfit, w.colShare, w.partAi, w.partPictures, w.partVoice, w.partInfra, w.basisAssumed, w.basisIncluded]) {
        expect(html, `${lang}: ${word}`).toContain(word);
      }
    }
    expect(PARTNER_WORDS.en.earn.explain).toBe("You get half of the profit: what the customer paid, minus the payment fee and what that customer cost us.");
  });

  it("shows the rows with an anonymous shop number and the stated amounts, and flags the estimate", () => {
    const html = renderToStaticMarkup(createElement(EarningsView, { lang: "en", earnings, owner: true }));
    expect(html).toContain("Shop 3");
    expect(html).toContain("31,000 IQD");
    expect(html).toContain("13,785 IQD");
    expect(html).toContain("Of this, 900 IQD is the rest of the month at the plan&#x27;s expected cost.");
    expect(html).toContain("4,400 IQD");
  });
});

describe("the partner's own page keeps to the nine columns", () => {
  it("no per-part cost rows, no basis words, no rest figure; the one total cost stays", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = PARTNER_WORDS[lang].earn;
      const html = renderToStaticMarkup(createElement(EarningsView, { lang, earnings }));
      for (const word of [w.partAi, w.partPictures, w.partVideos, w.partVoice, w.partInfra, w.basisRecorded, w.basisAssumed, w.detailsTitle]) expect(html, `${lang}: ${word}`).not.toContain(word);
      for (const word of [w.colShop, w.colPlan, w.colDate, w.colRevenue, w.colFee, w.colCosts, w.colProfit, w.colShare, w.colStatus]) expect(html, `${lang}: ${word}`).toContain(word);
    }
    const html = renderToStaticMarkup(createElement(EarningsView, { lang: "en", earnings }));
    expect(html).toContain("2,500 IQD"); // total costs
    expect(html).not.toContain("is the rest of the month");
  });

  it("the owner's page shows a voided sale as voided with the reason, and the sentence about refunds is in every language", () => {
    const voided: PartnerEarnings = { ...earnings, sales: [{ ...earnings.sales[0], status: "voided", voidReason: "refunded", shareIqd: 0, profitIqd: 0 }] };
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = PARTNER_WORDS[lang].earn;
      const html = renderToStaticMarkup(createElement(EarningsView, { lang, earnings: voided, owner: true }));
      expect(html, lang).toContain(w.statusVoided);
      expect(html, lang).toContain(w.voidedWhy("refunded"));
      expect(w.voidNote.length, lang).toBeGreaterThan(10);
      expect(w.voidSale && w.voidReason && w.voidConfirm && w.voiding && w.voidDone && w.badReason, lang).toBeTruthy();
    }
    expect(PARTNER_WORDS.en.earn.voidNote).toBe("If you refund a customer, void the sale here.");
  });
});
