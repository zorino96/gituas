import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  accountFor: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store } }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));

import { paymentMissing } from "@/lib/whatsapp/billing";
import { paymentFunding } from "@/lib/whatsapp/cloud";
import { paymentStatusOf } from "@/lib/whatsapp/billing-core";
import { waPaymentAr, waPaymentCkb, waPaymentCopy, waPaymentEn } from "@/lib/whatsapp/billing-copy";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("paymentMissing", () => {
  it("is true when the funding id is empty or null", () => {
    expect(paymentMissing({ primary_funding_id: null })).toBe(true);
    expect(paymentMissing({ primary_funding_id: "" })).toBe(true);
    expect(paymentMissing({ primary_funding_id: "0" })).toBe(true);
    expect(paymentMissing({ primary_funding_id: 0 })).toBe(true);
  });

  it("is false when a payment method is attached", () => {
    expect(paymentMissing({ primary_funding_id: "1234567890" })).toBe(false);
  });

  it("is null when the field is not in the answer, so nothing is warned", () => {
    expect(paymentMissing({ id: "WABA1" })).toBeNull();
  });
});

describe("paymentFunding", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks Graph for primary_funding_id on the account and reports missing", async () => {
    fetchMock.mockResolvedValueOnce(json({ primary_funding_id: null, id: "WABA1" }));
    const r = await paymentFunding("WABA1", "TOK");
    expect(r).toEqual({ ok: true, missing: true });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/WABA1?fields=primary_funding_id");
  });

  it("reports a refused call as not ok, never as missing", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 100, message: "Unsupported get request" } }, 400));
    const r = await paymentFunding("WABA1", "TOK");
    expect(r.ok).toBe(false);
  });
});

describe("paymentStatusOf", () => {
  beforeEach(() => {
    h.store.findFirst.mockReset();
    h.accountFor.mockReset();
  });

  it("is not_connected when the store has no WhatsApp business account", async () => {
    h.store.findFirst.mockResolvedValueOnce({ tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: null });
    expect(await paymentStatusOf("T1")).toEqual({ ok: false, reason: "not_connected" });
  });

  it("is not_connected when no token is held for the number", async () => {
    h.store.findFirst.mockResolvedValueOnce({ tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1" });
    h.accountFor.mockResolvedValueOnce(null);
    expect(await paymentStatusOf("T1")).toEqual({ ok: false, reason: "not_connected" });
  });
});

describe("WhatsApp billing copy", () => {
  it("has the same keys in ckb, ar and en", () => {
    expect(Object.keys(waPaymentAr).sort()).toEqual(Object.keys(waPaymentCkb).sort());
    expect(Object.keys(waPaymentEn).sort()).toEqual(Object.keys(waPaymentCkb).sort());
  });

  it("picks the copy by language, with Sorani as the default", () => {
    expect(waPaymentCopy("ar")).toBe(waPaymentAr);
    expect(waPaymentCopy("en")).toBe(waPaymentEn);
    expect(waPaymentCopy("ckb")).toBe(waPaymentCkb);
  });
});
