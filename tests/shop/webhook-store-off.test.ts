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

const MESSAGE = { id: "ig1", messaging: [{ sender: { id: "u1" }, message: { mid: "mid1", text: "price?" } }] };
async function post(entry: unknown = MESSAGE) {
  const { POST } = await import("@/app/api/meta/webhooks/route");
  const raw = JSON.stringify({ object: "instagram", entry: [entry] });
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
  it("hands the pipeline the original post of a boosted one, next to the stored ad copy", async () => {
    const { processMessage } = await import("@/lib/shop/pipeline");
    m.store = { id: "s1", automationEnabled: true };
    await post({ id: "ig1", changes: [{ field: "comments", value: { id: "c1", text: "x", from: { id: "u1" }, media: { id: "M9", original_media_id: "M1" } } }] });
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ externalThreadId: "M9" }) }));
    await vi.waitFor(() => expect(processMessage).toHaveBeenLastCalledWith("m1", expect.objectContaining({ delay: true, samePostId: "M1" })));
  });
});
