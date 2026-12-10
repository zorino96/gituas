import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ configured: true, linkOk: true, lastLabel: "" }));

vi.mock("@/lib/db", () => ({
  db: {
    invoice: { create: vi.fn(async () => ({ id: "inv1" })), update: vi.fn(async () => ({})), findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
    tenant: { findUnique: vi.fn(async () => ({ unlimited: false })) },
    store: { findFirst: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/billing/wayl", () => ({
  PAID_STATUS: "Complete",
  waylConfigured: () => m.configured,
  waylEnv: () => "test",
  createLink: vi.fn(async (a: { label: string }) => {
    m.lastLabel = a.label;
    return m.linkOk ? { ok: true, link: { id: "L1", url: "https://pay/x", status: "Created", total: null } } : { ok: false, error: "boom" };
  }),
  getLink: vi.fn(),
  invalidateIfPending: vi.fn(async () => true),
}));
vi.mock("@/lib/studio/wallet", () => ({ topUpWallet: vi.fn() }));

import { invoiceLabel, startCheckout } from "@/lib/billing/invoices";
import { planLabel } from "@/lib/billing/prices";
import { CHECKOUT_WORDS } from "@/lib/billing/checkout-words";
import { db } from "@/lib/db";

const base = { tenantId: "t1", storeId: null, origin: "https://gituas.com", returnPath: "/app/billing" } as const;

beforeEach(() => {
  m.configured = true;
  m.linkOk = true;
  m.lastLabel = "";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("checkout follows the buyer's language", () => {
  it.each(["ckb", "ar", "en"] as const)("words every refusal in %s", async (lang) => {
    const w = CHECKOUT_WORDS[lang];
    expect(await startCheckout({ ...base, product: "AI", plan: "ENTERPRISE", lang })).toEqual({ ok: false, error: w.badPlan });
    expect(await startCheckout({ ...base, product: "SHOP", plan: "PRO", storeId: "nope", lang })).toEqual({ ok: false, error: w.noStore });
    m.linkOk = false;
    expect(await startCheckout({ ...base, product: "AI", plan: "PRO", lang })).toEqual({ ok: false, error: w.linkFailed });
    m.linkOk = true;
    vi.mocked(db.invoice.count).mockResolvedValueOnce(20);
    expect(await startCheckout({ ...base, product: "AI", plan: "PRO", lang })).toEqual({ ok: false, error: w.tooMany });
    m.configured = false;
    expect(await startCheckout({ ...base, product: "AI", plan: "PRO", lang })).toEqual({ ok: false, error: w.notReady });
  });

  it("keeps the old Sorani refusals and English line when a caller gives no language (newsroom, tests)", async () => {
    m.configured = false;
    expect(await startCheckout({ ...base, product: "AI", plan: "PRO" })).toEqual({ ok: false, error: "پارەدان هێشتا ئامادە نییە." });
    m.configured = true;
    await startCheckout({ ...base, product: "AI", plan: "PRO" });
    expect(m.lastLabel).toBe("Gituas AI Pro — $19.00");
  });

  it("names the plan on Wayl's page in the buyer's language, brand first, dollars unchanged", async () => {
    await startCheckout({ ...base, product: "AI", plan: "PRO", lang: "ar" });
    expect(m.lastLabel).toBe("Gituas AI احترافية — $19.00");
    await startCheckout({ ...base, product: "AI", plan: "PRO", lang: "ckb" });
    expect(m.lastLabel).toBe(`Gituas AI ${planLabel("PRO", "ckb")} — $19.00`);
    expect(m.lastLabel.endsWith(" — $19.00")).toBe(true);
    expect(m.lastLabel.startsWith("Gituas AI ")).toBe(true);
  });

  it("labels every product in every language with a name and the same dollar amount", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      expect(invoiceLabel("CREDITS", "CREDITS_5", 5, lang)).toBe(`Gituas AI ${CHECKOUT_WORDS[lang].credit} — $5.00`);
      expect(invoiceLabel("MCP", "UNLIMITED", 4, lang)).toMatch(/^Gituas MCP .+ — \$4\.00$/);
      expect(invoiceLabel("SHOP", "PRO", 16, lang)).toMatch(/^Gituas .+ — \$16\.00$/);
    }
    expect(invoiceLabel("CREDITS", "CREDITS_5", 5)).toBe("Gituas AI credit — $5.00");
  });
});
