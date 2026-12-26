// The card on the billing page about a payment that was started and not finished: who sees it, when, and what it says.
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const st = vi.hoisted(() => ({
  invoices: [] as Record<string, unknown>[],
  stores: [] as Record<string, unknown>[],
  tenant: null as Record<string, unknown> | null,
  broken: "" as "" | "invoice" | "tenant" | "store",
}));

vi.mock("@/lib/db", () => {
  // Just enough of a where clause: equality, { gt }, and OR.
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "OR") return (v as Record<string, unknown>[]).some((w) => matches(row, w));
      if (v && typeof v === "object" && "gt" in v) return row[k] instanceof Date && (row[k] as Date) > (v as { gt: Date }).gt;
      return row[k] === v;
    });
  const check = (name: string) => {
    if (st.broken === name) throw new Error("database down");
  };
  return {
    db: {
      invoice: {
        findFirst: async ({ where, orderBy }: { where: Record<string, unknown>; orderBy?: { createdAt: "desc" } }) => {
          check("invoice");
          const rows = st.invoices.filter((r) => matches(r, where));
          if (orderBy) rows.sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
          return rows[0] ?? null;
        },
      },
      tenant: {
        findUnique: async () => {
          check("tenant");
          return st.tenant;
        },
      },
      store: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          check("store");
          return st.stores.find((r) => matches(r, where)) ?? null;
        },
      },
    },
  };
});

import { OpenPaymentCard } from "@/app/app/billing/open-payment-card";
import { invoiceLabel } from "@/lib/billing/invoices";
import { LINK_LIFE_DAYS, LONG_LINKS_SINCE } from "@/lib/billing/link-life";
import { loadOpenPayment, OPEN_PAYMENT_MAX_AGE_MS } from "@/lib/billing/open-payment";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { cameFromPaying, OPEN_PAYMENT_WORDS, PAYER_WORDS } from "@/lib/i18n/open-payment-words";

const NOW = Date.parse("2027-01-10T12:00:00.000Z");
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW - ms);
const ahead = (ms: number) => new Date(NOW + ms);
const URL_1 = "https://wayl.example/pay/1";

const invoice = (over: Row = {}): Row => ({
  id: "i1", tenantId: "t1", storeId: null, product: "AI", plan: "PRO", amountIqd: 29250, status: "PENDING", env: "live", url: URL_1, createdAt: ago(HOUR), paidAt: null, lastError: null, ...over,
});
const tenant = (over: Row = {}): Row => ({ unlimited: false, gituasPlan: null, gituasPaidUntil: null, mcpPlan: null, mcpPaidUntil: null, ...over });
const open = () => loadOpenPayment("t1", "OWNER", NOW);

beforeEach(() => {
  st.invoices = [invoice()];
  st.stores = [{ id: "s1", tenantId: "t1", plan: "FREE", planPaidUntil: null }];
  st.tenant = tenant();
  st.broken = "";
});

describe("which payment is offered to be finished", () => {
  it("is the newest one, with its link and dollar price", async () => {
    st.invoices = [invoice({ id: "old", url: "https://wayl.example/pay/old", createdAt: ago(5 * HOUR) }), invoice()];
    expect(await open()).toEqual({ product: "AI", plan: "PRO", usd: 19, url: URL_1 });
  });

  it("is offered for each product a person can still buy", async () => {
    for (const [product, plan] of [["AI", "PRO"], ["MCP", "UNLIMITED"], ["CREDITS", "CREDITS_5"]]) {
      st.invoices = [invoice({ product, plan })];
      expect((await open())?.product).toBe(product);
    }
    st.invoices = [invoice({ product: "SHOP", plan: "MERCHANT", storeId: "s1" })];
    expect((await open())?.product).toBe("SHOP");
  });

  it("names the MCP price the link charges, the launch one or the later one", async () => {
    st.invoices = [invoice({ product: "MCP", plan: "UNLIMITED", amountIqd: 6250 })];
    expect((await open())?.usd).toBe(4);
    st.invoices = [invoice({ product: "MCP", plan: "UNLIMITED", amountIqd: 15500 })];
    expect((await open())?.usd).toBe(10);
  });

  it("is none without an invoice, or one that is not waiting, not live, without a link or no longer sold", async () => {
    for (const over of [{ status: "PAID" }, { status: "EXPIRED" }, { status: "CANCELLED" }, { env: "test" }, { url: null }, { product: "STUDIO", plan: "STUDIO_5K" }, { product: "NEWS" }, { tenantId: "t2" }]) {
      st.invoices = [invoice(over)];
      expect(await open(), JSON.stringify(over)).toBeNull();
    }
    st.invoices = [];
    expect(await open()).toBeNull();
  });

  it("does not go back to an older link once something newer was tried", async () => {
    st.invoices = [invoice({ createdAt: ago(5 * HOUR) }), invoice({ id: "i2", status: "CANCELLED", url: null })];
    expect(await open()).toBeNull();
  });

  it("is offered only while the link has more than two hours left", async () => {
    expect(OPEN_PAYMENT_MAX_AGE_MS).toBe(LINK_LIFE_DAYS * 24 * HOUR - 2 * HOUR);
    st.invoices = [invoice({ createdAt: ago(OPEN_PAYMENT_MAX_AGE_MS - 1) })];
    expect(await open()).not.toBeNull();
    for (const age of [OPEN_PAYMENT_MAX_AGE_MS, LINK_LIFE_DAYS * 24 * HOUR, 30 * 24 * HOUR]) {
      st.invoices = [invoice({ createdAt: ago(age) })];
      expect(await open(), String(age / HOUR)).toBeNull();
    }
  });

  it("is never a link from before links lived three days: it is dead", async () => {
    const at = LONG_LINKS_SINCE.getTime() + HOUR;
    st.invoices = [invoice({ createdAt: new Date(LONG_LINKS_SINCE.getTime() - 1) })];
    expect(await loadOpenPayment("t1", "OWNER", at)).toBeNull();
    st.invoices = [invoice({ createdAt: LONG_LINKS_SINCE })];
    expect((await loadOpenPayment("t1", "OWNER", at))?.url).toBe(URL_1);
  });

  it("is none when money came with another sum: they must not be asked to pay again", async () => {
    st.invoices = [invoice({ lastError: "amount mismatch: 100" })];
    expect(await open()).toBeNull();
    st.invoices = [invoice({ lastError: "Wayl did not answer" })];
    expect(await open()).not.toBeNull();
  });

  it("is none once a payment was made or settled after it", async () => {
    // Made before this one, paid after it was made.
    st.invoices = [invoice(), invoice({ id: "p", status: "PAID", createdAt: ago(5 * HOUR), paidAt: ago(HOUR / 2) })];
    expect(await open()).toBeNull();
    // Paid before it was made: the newer attempt is still open.
    st.invoices = [invoice(), invoice({ id: "p", status: "PAID", createdAt: ago(50 * HOUR), paidAt: ago(49 * HOUR) })];
    expect(await open()).not.toBeNull();
    // Another workspace's payment changes nothing.
    st.invoices = [invoice(), invoice({ id: "p", tenantId: "t2", status: "PAID", createdAt: ago(5 * HOUR), paidAt: ago(0) })];
    expect(await open()).not.toBeNull();
  });

  it("is none when the AI plan is already running", async () => {
    st.tenant = tenant({ gituasPlan: "BASIC", gituasPaidUntil: ahead(HOUR) });
    expect(await open()).toBeNull();
    st.tenant = tenant({ gituasPlan: "BASIC", gituasPaidUntil: ago(HOUR) });
    expect(await open()).not.toBeNull();
  });

  it("is none when MCP is already unlimited, by its own plan or by an AI plan", async () => {
    st.invoices = [invoice({ product: "MCP", plan: "UNLIMITED", amountIqd: 6250 })];
    for (const t of [{ mcpPlan: "UNLIMITED", mcpPaidUntil: ahead(HOUR) }, { gituasPlan: "PRO", gituasPaidUntil: ahead(HOUR) }]) {
      st.tenant = tenant(t);
      expect(await open(), JSON.stringify(t)).toBeNull();
    }
    // A running AI plan without MCP, and lapsed ones, leave it to be bought.
    for (const t of [{ gituasPlan: "BASIC", gituasPaidUntil: ahead(HOUR) }, { gituasPlan: "PRO", gituasPaidUntil: ago(HOUR) }, { mcpPlan: "UNLIMITED", mcpPaidUntil: ago(HOUR) }]) {
      st.tenant = tenant(t);
      expect(await open(), JSON.stringify(t)).not.toBeNull();
    }
  });

  it("is none for a shop that is already paid for, has a test code, is gone or is not this workspace's", async () => {
    st.invoices = [invoice({ product: "SHOP", plan: "MERCHANT", storeId: "s1" })];
    const store = (over: Row) => [{ id: "s1", tenantId: "t1", plan: "MERCHANT", planPaidUntil: null, ...over }];
    for (const s of [store({ planPaidUntil: ahead(HOUR) }), store({ plan: "UNLIMITED" }), store({ tenantId: "t2" }), []]) {
      st.stores = s;
      expect(await open(), JSON.stringify(s)).toBeNull();
    }
    st.stores = store({ planPaidUntil: ago(HOUR) });
    expect(await open()).not.toBeNull();
    st.invoices = [invoice({ product: "SHOP", plan: "MERCHANT", storeId: null })];
    expect(await open()).toBeNull();
  });

  it("leaves a top-up offered whatever plan runs", async () => {
    st.invoices = [invoice({ product: "CREDITS", plan: "CREDITS_5", amountIqd: 7750 })];
    st.tenant = tenant({ gituasPlan: "PRO", gituasPaidUntil: ahead(HOUR), mcpPlan: "UNLIMITED", mcpPaidUntil: ahead(HOUR) });
    expect((await open())?.usd).toBe(5);
  });

  it("is none for a workspace without limits, or one that cannot be found", async () => {
    st.tenant = tenant({ unlimited: true });
    expect(await open()).toBeNull();
    st.tenant = null;
    expect(await open()).toBeNull();
  });

  it("hands the link only to a role that may pay", async () => {
    for (const role of ["ADMIN", "MEMBER"] as const) expect(await loadOpenPayment("t1", role, NOW), role).toBeNull();
    expect((await loadOpenPayment("t1", "OWNER", NOW))?.url).toBe(URL_1);
  });

  it("shows no card instead of breaking the page when a lookup fails", async () => {
    for (const broken of ["invoice", "tenant"] as const) {
      st.broken = broken;
      expect(await open(), broken).toBeNull();
    }
    st.invoices = [invoice({ product: "SHOP", plan: "MERCHANT", storeId: "s1" })];
    st.broken = "store";
    expect(await open()).toBeNull();
  });
});

const card = (lang: Lang, name: string, usd: number | null = 19) => {
  const props: ComponentProps<typeof OpenPaymentCard> = { name, usd, url: URL_1 };
  return renderToStaticMarkup(createElement(LangProvider, { lang } as ComponentProps<typeof LangProvider>, createElement(OpenPaymentCard, props)));
};

describe("the card", () => {
  it("has the given words in the three languages", () => {
    expect(OPEN_PAYMENT_WORDS).toEqual({
      ckb: { title: "پارەدانێکی تەواونەکراوت هەیە: {plan}", line: "لینکەکە هێشتا کار دەکات. ئەگەر خۆت کارتت نییە، بینێرە بۆ کەسێک کە کارتی هەیە.", finish: "تەواوکردنی پارەدان", copy: "کۆپیکردنی لینک", copied: "کۆپی کرا" },
      en: { title: "You have an unfinished payment: {plan}", line: "The link still works. If you have no card yourself, send it to someone who has one.", finish: "Finish the payment", copy: "Copy the link", copied: "Copied" },
      ar: { title: "لديك عملية دفع غير مكتملة: {plan}", line: "الرابط ما زال يعمل. إذا لم تكن لديك بطاقة، أرسله إلى شخص لديه بطاقة.", finish: "إكمال الدفع", copy: "نسخ الرابط", copied: "تم النسخ" },
    });
  });

  it("says what was being bought and its price, with a link and a copy button of 44 px", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const w = OPEN_PAYMENT_WORDS[lang];
      const name = invoiceLabel("AI", "PRO", null, lang);
      const html = card(lang, name);
      expect(html).toContain(`${w.title.replace("{plan}", "")}`);
      expect(html.replace(/<!-- -->/g, "").replace(/\s/g, " ")).toContain(`${w.title.replace("{plan}", name)} — <bdi dir="ltr">$19</bdi>`);
      expect(html).toContain(w.line);
      expect(html).toMatch(new RegExp(`<a class="gm-btn" style="min-height:44px[^"]*" href="${URL_1}">${w.finish}</a>`));
      expect(html).toMatch(new RegExp(`<button type="button" class="gm-btn quiet" style="min-height:44px[^"]*">${w.copy}</button>`));
      // The announcement is there from the start and empty, so a screen reader hears it fill.
      expect(html).toContain('<span role="status" class="sr-only"></span>');
      expect(html).not.toContain("<input");
    }
  });

  it("leaves the price out when there is none", () => {
    expect(card("en", "Gituas AI Pro", null)).not.toContain("<bdi");
  });
});

describe("someone who paid with a link they were sent", () => {
  it("is known by the address Wayl sends every payer back to", () => {
    for (const next of ["/app/billing?invoice=cmy1", "/app/billing?x=1&invoice=cmy1"]) expect(cameFromPaying(next), next).toBe(true);
    for (const next of ["/app", "/app/billing", "/app/billing?plan=PRO", "/app/billing?notinvoice=1", "/app/billing#invoice=1", "/app/studio?invoice=cmy1", "https://x.test/app/billing?invoice=1"]) expect(cameFromPaying(next), next).toBe(false);
  });

  it("is told on the sign-in page that they may close it, without a word that the payment went through", () => {
    expect(PAYER_WORDS.ckb).toContain("دەتوانیت ئەم پەڕەیە دابخەیت");
    expect(PAYER_WORDS.ar).toContain("يمكنك إغلاق هذه الصفحة");
    expect(PAYER_WORDS.en).toContain("you can close this page: once the payment is complete");
  });
});
