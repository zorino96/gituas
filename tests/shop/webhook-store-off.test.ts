import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  store: null as { id: string; automationEnabled: boolean } | null,
  create: vi.fn(async () => ({ id: "m1" })),
}));

vi.mock("next/server", () => ({
  after: (fn: () => unknown) => void fn(),
  NextResponse: { json: (b: unknown, i?: { status?: number }) => ({ body: b, status: i?.status ?? 200 }) },
}));
vi.mock("@/lib/db", () => ({
  db: {
    store: { findFirst: async () => m.store },
    conversationMessage: { create: m.create },
    oAuthCredential: { findFirst: async () => null },
  },
}));
vi.mock("@/lib/shop/pipeline", () => ({ processMessage: vi.fn(async () => undefined) }));
vi.mock("@/lib/shop/voice-note", () => ({ transcribeVoiceNote: vi.fn() }));

process.env.INSTAGRAM_APP_SECRET = "test-secret";

async function post() {
  const { POST } = await import("@/app/api/meta/webhooks/route");
  const raw = JSON.stringify({
    object: "instagram",
    entry: [{ id: "ig1", messaging: [{ sender: { id: "u1" }, message: { mid: "mid1", text: "price?" } }] }],
  });
  const sig = "sha256=" + createHmac("sha256", "test-secret").update(raw).digest("hex");
  return POST(new Request("http://x/api/meta/webhooks", { method: "POST", body: raw, headers: { "x-hub-signature-256": sig } }));
}

describe("meta webhook, store automation", () => {
  beforeEach(() => m.create.mockClear());
  it("stores no message when automation is off", async () => {
    m.store = { id: "s1", automationEnabled: false };
    await post();
    expect(m.create).not.toHaveBeenCalled();
  });
  it("stores the message when automation is on", async () => {
    m.store = { id: "s1", automationEnabled: true };
    await post();
    expect(m.create).toHaveBeenCalledTimes(1);
  });
});
