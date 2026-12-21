import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The partner dashboard as a visitor sees it: the sign-in form when signed out, only the signed-in partner's own numbers when signed in,
// no customer data at all, three languages with the right direction, and a 404 while the flag is off.

let lang = "en";
let signedIn: string | null = null; // partner id in the session
const jar = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (k === "gm_lang" ? { value: lang } : jar.has(k) ? { value: jar.get(k)! } : undefined),
    set: vi.fn(),
    delete: vi.fn(),
  }),
  headers: async () => new Headers({ "accept-language": "en" }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  },
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));
vi.mock("@/app/partner/actions", () => ({ requestPartnerCodeAction: vi.fn(), verifyPartnerCodeAction: vi.fn(), partnerLogoutAction: vi.fn() }));
vi.mock("@/app/partner/lang-actions", () => ({ setPartnerLangAction: vi.fn() }));
vi.mock("@/lib/mailer", () => ({ emailEnabled: true }));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("@/app/app/app.css", () => ({}));
vi.mock("@/app/partner/partner.css", () => ({}));

type T = { id: string; referredByPartnerId: string | null; referredAt: Date | null; name: string; slug: string; phone: string; ownerEmail: string };
type I = { tenantId: string; product: string; plan: string; amountIqd: number; status: string; env: string; paidAt: Date | null; createdAt: Date };
const partners = [
  { id: "p1", name: "Ahmad Partner", email: "ahmad@partner.test", code: "ahmad", active: true },
  { id: "p2", name: "Second Partner", email: "second@partner.test", code: "second-one", active: true },
];
const SECRETS = ["Zhyar Cosmetics", "zhyar-cosmetics", "07501234567", "buyer@secret-shop.test", "Awara Electronics", "07709998888"];
const tenants: T[] = [
  { id: "t1", referredByPartnerId: "p1", referredAt: new Date("2026-12-05T09:00:00Z"), name: SECRETS[0], slug: SECRETS[1], phone: SECRETS[2], ownerEmail: SECRETS[3] },
  { id: "t2", referredByPartnerId: "p1", referredAt: new Date("2026-12-12T09:00:00Z"), name: "Another Shop Name", slug: "another-shop", phone: "07000000000", ownerEmail: "x@secret.test" },
  { id: "t3", referredByPartnerId: "p2", referredAt: new Date("2026-12-08T09:00:00Z"), name: SECRETS[4], slug: "awara", phone: SECRETS[5], ownerEmail: "y@secret.test" },
];
const invoices: I[] = [
  { tenantId: "t1", product: "MCP", plan: "UNLIMITED_YEAR", amountIqd: 168500, status: "PAID", env: "live", paidAt: new Date("2026-12-10T10:00:00Z"), createdAt: new Date("2026-12-10T09:00:00Z") },
  { tenantId: "t3", product: "SHOP", plan: "PRO", amountIqd: 777000, status: "PAID", env: "live", paidAt: new Date("2026-12-11T10:00:00Z"), createdAt: new Date("2026-12-11T09:00:00Z") },
];
const clicks = [
  { partnerId: "p1", day: new Date("2026-12-01"), count: 7 },
  { partnerId: "p2", day: new Date("2026-12-02"), count: 4321 },
];
const pick = (o: object, sel: Record<string, boolean>) => Object.fromEntries(Object.entries(sel).filter(([, v]) => v).map(([k]) => [k, (o as Record<string, unknown>)[k]]));
vi.mock("@/lib/db", () => ({
  db: {
    partner: { findUnique: async (a: { where: { id: string } }) => partners.find((p) => p.id === a.where.id) ?? null },
    partnerClick: { findMany: async (a: { where: { partnerId: string }; select: Record<string, boolean> }) => clicks.filter((c) => c.partnerId === a.where.partnerId).map((c) => pick(c, a.select)) },
    tenant: { findMany: async (a: { where: { referredByPartnerId: string }; select: Record<string, boolean> }) => tenants.filter((t) => t.referredByPartnerId === a.where.referredByPartnerId).map((t) => pick(t, a.select)) },
    invoice: {
      findMany: async (a: { where: { tenantId: { in: string[] }; status: string; env: string }; select: Record<string, boolean> }) =>
        invoices.filter((i) => a.where.tenantId.in.includes(i.tenantId) && i.status === a.where.status && i.env === a.where.env).map((i) => pick(i, a.select)),
    },
  },
}));
vi.mock("@/lib/partners/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/partners/session")>()),
  currentPartner: async () => (signedIn ? { ...partners.find((p) => p.id === signedIn)! } : null),
}));

import PartnerLayout from "@/app/partner/layout";
import PartnerPage from "@/app/partner/page";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import { LANGS } from "@/lib/i18n/lang";

async function render(): Promise<string> {
  return renderToStaticMarkup(await PartnerPage());
}
async function renderLayout(): Promise<string> {
  return renderToStaticMarkup(await PartnerLayout({ children: createElement("p", null, "inner") }));
}

beforeEach(() => {
  process.env.PARTNERS_ENABLED = "1";
  lang = "en";
  signedIn = null;
  jar.clear();
});
afterEach(() => {
  delete process.env.PARTNERS_ENABLED;
});

describe("/partner", () => {
  it("answers 404 while the flag is off (page and layout), and reads nothing", async () => {
    delete process.env.PARTNERS_ENABLED;
    signedIn = "p1";
    await expect(PartnerPage()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    await expect(PartnerLayout({ children: null })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    process.env.PARTNERS_ENABLED = "0";
    await expect(PartnerPage()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });

  it("signed out: the e-mail form and no numbers", async () => {
    const html = await render();
    expect(html).toContain('type="email"');
    expect(html).toContain(PARTNER_WORDS.en.login.send);
    expect(html).not.toContain("168,500");
    expect(html).not.toContain(PARTNER_WORDS.en.dash.kpiClicks);
  });

  it("signed in: only that partner's numbers, link and anonymous rows", async () => {
    signedIn = "p1";
    const html = await render();
    expect(html).toContain("https://gituas.com/r/ahmad");
    expect(html).toContain("Hello, Ahmad Partner");
    expect(html).toContain("168,500 IQD");
    expect(html).toContain("Shop 1");
    expect(html).toContain("Shop 2");
    expect(html).toContain("2026-12-05");
    expect(html).toContain("MCP Unlimited (yearly)");
    expect(html).toContain(PARTNER_WORDS.en.dash.notPaid);
    expect(html).toContain("<svg");
    // the other partner's numbers, link and customers are not on this page
    expect(html).not.toContain("777,000");
    expect(html).not.toContain("4,321");
    expect(html).not.toContain("second-one");
    expect(html).not.toContain("Shop 3");
  });

  it("signed in as the other partner: their own numbers instead", async () => {
    signedIn = "p2";
    const html = await render();
    expect(html).toContain("https://gituas.com/r/second-one");
    expect(html).toContain("777,000 IQD");
    expect(html).toContain("4,321");
    expect(html).not.toContain("168,500");
  });

  it("never shows a customer's name, slug, phone or e-mail, in any language", async () => {
    for (const id of ["p1", "p2"]) {
      for (const l of ["en", "ckb", "ar"]) {
        signedIn = id;
        lang = l;
        const html = await render();
        for (const s of [...SECRETS, "Another Shop Name", "another-shop", "x@secret.test", "y@secret.test"]) expect(html).not.toContain(s);
      }
    }
  });

  it("renders every language, right to left for Kurdish and Arabic", async () => {
    signedIn = "p1";
    for (const [l, dir] of [["en", "ltr"], ["ckb", "rtl"], ["ar", "rtl"]] as const) {
      lang = l;
      const layout = await renderLayout();
      expect(layout).toContain(`dir="${dir}"`);
      expect(layout).toContain(`lang="${l}"`);
      const html = await render();
      expect(html).toContain(PARTNER_WORDS[l].dash.hello("Ahmad Partner"));
      expect(html).toContain(PARTNER_WORDS[l].dash.kpiTotal);
      // Latin bits are isolated so they read left to right
      expect(html).toContain('<bdi dir="ltr" class="pt-ltr">https://gituas.com/r/ahmad</bdi>');
    }
  });

  it("Kurdish and Arabic show the numbers in Arabic-Indic digits", async () => {
    signedIn = "p1";
    lang = "ckb";
    const html = await render();
    expect(html).toContain("١٦٨٬٥٠٠");
    expect(html).not.toContain("168,500");
  });

  it("when the numbers cannot be read, a calm message instead of a crash", async () => {
    signedIn = "p1";
    const db = (await import("@/lib/db")).db as unknown as { partnerClick: { findMany: unknown } };
    const keep = db.partnerClick.findMany;
    db.partnerClick.findMany = async () => {
      throw new Error("db down");
    };
    try {
      expect(await render()).toContain(PARTNER_WORDS.en.dash.loadFailed);
    } finally {
      db.partnerClick.findMany = keep;
    }
  });
});

describe("partner words", () => {
  const walk = (o: unknown, path: string, out: [string, unknown][] = []): [string, unknown][] => {
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`, out);
    else out.push([path, o]);
    return out;
  };
  it("every key exists and is non-empty in all three languages", () => {
    const keys = (l: "ckb" | "ar" | "en") => walk(PARTNER_WORDS[l], "").map(([p]) => p).sort();
    expect(keys("ckb")).toEqual(keys("en"));
    expect(keys("ar")).toEqual(keys("en"));
    for (const { lang: l } of LANGS) {
      for (const [path, v] of walk(PARTNER_WORDS[l], l)) {
        if (typeof v === "function") expect(String((v as (s: string) => string)("X")).trim().length, path).toBeGreaterThan(0);
        else expect(String(v).trim().length, path).toBeGreaterThan(0);
      }
    }
  });
});
