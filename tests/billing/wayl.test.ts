import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INVOICE_REUSE_MS, INVOICE_TTL_MS } from "@/lib/billing/invoices";
import { createLink, getLink, invalidateIfPending, signatureValid, withUsdDisplay } from "@/lib/billing/wayl";

// invoices.ts is here for its two times only.
vi.mock("@/lib/db", () => ({ db: {} }));

describe("signatureValid", () => {
  const raw = '{"referenceId":"inv1","paymentStatus":"Complete"}';
  const hex = createHmac("sha256", "secret-123456").update(raw).digest("hex");
  it("accepts hex, sha256= prefixed hex and base64", () => {
    expect(signatureValid(raw, hex, "secret-123456")).toBe(true);
    expect(signatureValid(raw, `sha256=${hex}`, "secret-123456")).toBe(true);
    expect(signatureValid(raw, createHmac("sha256", "secret-123456").update(raw).digest("base64"), "secret-123456")).toBe(true);
  });
  it("rejects a wrong or missing signature", () => {
    expect(signatureValid(raw, hex, "other-secret")).toBe(false);
    expect(signatureValid(raw + " ", hex, "secret-123456")).toBe(false);
    expect(signatureValid(raw, null, "secret-123456")).toBe(false);
  });
});

describe("Wayl requests", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  beforeEach(() => { process.env.WAYL_TOKEN = "tok"; delete process.env.WAYL_ENV; });
  afterEach(() => { calls.length = 0; vi.unstubAllGlobals(); delete process.env.WAYL_TOKEN; });
  const respond = (body: unknown, status = 200) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }));

  it("creates a test-mode IQD link with one line item", async () => {
    respond({ data: { id: "L1", url: "https://link.thewayl.com/pay?id=x", status: "Created" } }, 201);
    const r = await createLink({ referenceId: "inv1", total: 8000, label: "Gituas — بازرگان", webhookUrl: "https://gituas.com/api/billing/wayl", webhookSecret: "s".repeat(32), redirectionUrl: "https://gituas.com/app/billing?invoice=inv1" });
    expect(r).toEqual({ ok: true, link: { id: "L1", url: "https://link.thewayl.com/pay?id=x", status: "Created", total: null } });
    expect(calls[0].url).toBe("https://api.thewayl.com/api/v1/links");
    expect((calls[0].init.headers as Record<string, string>)["X-WAYL-AUTHENTICATION"]).toBe("tok");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      env: "test", referenceId: "inv1", total: 8000, currency: "IQD", customParameter: "",
      lineItem: [{ label: "Gituas — بازرگان", amount: 8000, type: "increase" }],
      webhookUrl: "https://gituas.com/api/billing/wayl", webhookSecret: "s".repeat(32), redirectionUrl: "https://gituas.com/app/billing?invoice=inv1",
      linkExpiresIn: "3d",
    });
  });

  it("asks for a link that lives as long as the pending invoice, so a link handed out again is never dead", async () => {
    respond({ data: { id: "L1", url: "u" } }, 201);
    await createLink({ referenceId: "inv1", total: 6250, label: "x", webhookUrl: "https://a", webhookSecret: "s".repeat(32), redirectionUrl: "https://b" });
    const sent = String(JSON.parse(String(calls[0].init.body)).linkExpiresIn);
    // Wayl's format: number + unit, from 1m to 30d.
    expect(sent).toMatch(/^[1-9]\d*[mhd]$/);
    const ms = Number(sent.slice(0, -1)) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[sent.slice(-1) as "m" | "h" | "d"];
    expect(ms).toBeLessThanOrEqual(30 * 86_400_000);
    expect(ms).toBeGreaterThanOrEqual(INVOICE_REUSE_MS);
    expect(ms).toBe(INVOICE_TTL_MS);
  });

  it("adds currency=usd to the returned link only when asked", async () => {
    const base = { referenceId: "inv1", total: 6250, label: "x", webhookUrl: "https://a", webhookSecret: "s".repeat(32), redirectionUrl: "https://b" };
    respond({ data: { id: "L1", url: "https://checkout.thewayl.com/payment/action?id=abc&lang=en", status: "Created" } }, 201);
    const usd = await createLink({ ...base, showUsd: true });
    expect(usd.ok && new URL(usd.link.url!).searchParams.get("currency")).toBe("usd");
    expect(usd.ok && new URL(usd.link.url!).searchParams.get("id")).toBe("abc");
    expect(usd.ok && new URL(usd.link.url!).searchParams.get("lang")).toBe("en");
    const plain = await createLink(base);
    expect(plain.ok && plain.link.url).toBe("https://checkout.thewayl.com/payment/action?id=abc&lang=en");
    expect(withUsdDisplay("https://x.test/p?currency=iqd")).toBe("https://x.test/p?currency=usd");
  });

  it("reads a link's status and total", async () => {
    respond({ data: { id: "L1", url: "u", status: "Complete", total: "8000" } });
    expect(await getLink("inv1")).toEqual({ id: "L1", url: "u", status: "Complete", total: 8000 });
    expect(calls[0].url).toBe("https://api.thewayl.com/api/v1/links/inv1");
  });

  it("invalidates a pending link with a POST", async () => {
    respond({}, 200);
    expect(await invalidateIfPending("inv1")).toBe(true);
    expect(calls[0].url).toBe("https://api.thewayl.com/api/v1/links/inv1/invalidate-if-pending");
    expect(calls[0].init.method).toBe("POST");
    respond({ message: "nope" }, 404);
    expect(await invalidateIfPending("inv1")).toBe(false);
  });

  it("reports failures without throwing", async () => {
    respond({ message: "Store not verified" }, 403);
    const r = await createLink({ referenceId: "inv2", total: 8000, label: "x", webhookUrl: "https://a", webhookSecret: "s".repeat(32), redirectionUrl: "https://b" });
    expect(r.ok).toBe(false);
    expect(await getLink("inv2")).toBeNull();
  });
});
