import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  confirmInvoice: vi.fn(),
  takeDaily: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { invoice: { findUnique: m.findUnique } } }));
vi.mock("@/lib/billing/invoices", () => ({ confirmInvoice: m.confirmInvoice }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: m.takeDaily }));

import { POST } from "@/app/api/billing/wayl/route";

const SECRET = "s".repeat(32);
const body = JSON.stringify({ referenceId: "inv1" });
const req = (headers: Record<string, string> = {}) =>
  new Request("http://x/api/billing/wayl", { method: "POST", body, headers });

beforeEach(() => {
  vi.clearAllMocks();
  m.findUnique.mockResolvedValue({ id: "inv1", webhookSecret: SECRET });
  m.confirmInvoice.mockResolvedValue("paid");
  m.takeDaily.mockResolvedValue(1);
});

describe("wayl webhook", () => {
  it("unsigned request goes through the rate-limited path", async () => {
    const r = await POST(req());
    expect(r.status).toBe(200);
    expect(m.takeDaily).toHaveBeenCalledTimes(2);
    expect(m.confirmInvoice).toHaveBeenCalledWith("inv1");
  });
  it("unsigned request over the limit is refused before confirmInvoice", async () => {
    m.takeDaily.mockResolvedValue(0);
    const r = await POST(req());
    expect(r.status).toBe(429);
    expect(m.confirmInvoice).not.toHaveBeenCalled();
  });
  it("bad signature is 401", async () => {
    const r = await POST(req({ "x-wayl-signature-256": "deadbeef" }));
    expect(r.status).toBe(401);
    expect(m.confirmInvoice).not.toHaveBeenCalled();
  });
  it("good signature calls confirmInvoice without the unsigned limit", async () => {
    const sig = createHmac("sha256", SECRET).update(body).digest("hex");
    const r = await POST(req({ "x-wayl-signature-256": sig }));
    expect(r.status).toBe(200);
    expect(m.confirmInvoice).toHaveBeenCalledWith("inv1");
    expect(m.takeDaily).not.toHaveBeenCalled();
  });
});
