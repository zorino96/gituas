import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  count: 0,
  create: vi.fn(async (_a: { data: { action: string } }) => ({})),
}));

vi.mock("next/server", () => ({
  after: (fn: () => unknown) => void fn(),
  NextResponse: { json: (b: unknown, i?: { status?: number }) => ({ body: b, status: i?.status ?? 200 }) },
}));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { count: async () => m.count, create: m.create },
    tenant: { findFirst: async () => ({ id: "t1" }) },
  },
}));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: vi.fn() }));
vi.mock("@/lib/shop/voice-note", () => ({ transcribeVoiceNote: vi.fn() }));

process.env.INSTAGRAM_APP_SECRET = "test-secret";

async function bad() {
  const { POST } = await import("@/app/api/meta/webhooks/route");
  return POST(new Request("http://x/api/meta/webhooks", { method: "POST", body: "{}", headers: { "x-hub-signature-256": "sha256=00" } }));
}

describe("ops log on bad webhook signature", () => {
  beforeEach(() => { m.create.mockClear(); m.count = 0; });
  it("writes one ops.webhook_bad_signature row and still answers 401", async () => {
    const res = await bad();
    expect(res.status).toBe(401);
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create.mock.calls[0][0].data.action).toBe("ops.webhook_bad_signature");
  });
  it("writes nothing more once the per-minute cap is hit", async () => {
    m.count = 1;
    const res = await bad();
    expect(res.status).toBe(401);
    expect(m.create).not.toHaveBeenCalled();
  });
});
