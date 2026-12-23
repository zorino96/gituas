import { describe, expect, it, vi } from "vitest";

// One speech reading is booked with the number billing/economics.ts holds (the video edit's refund uses the same one).
vi.mock("@/lib/billing/economics", () => ({ READING_TOKENS_IN: 1234 }));
const recordSpend = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("@/lib/ai/meter", () => ({ chooseTier: vi.fn(), recordSpend }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn() }));
vi.mock("@/lib/shop/tenant-plans", () => ({ subscribedOf: vi.fn() }));
vi.mock("@/lib/voice/stt", () => ({ STT_MAX_BYTES: 1, transcribe: vi.fn() }));

import { realDeps } from "@/lib/chat/transcribe";

describe("what one reading takes", () => {
  it("is READING_TOKENS_IN Haiku input tokens", async () => {
    await realDeps.spend("t1");
    expect(recordSpend).toHaveBeenCalledWith({ scope: "t1" }, "haiku", 1234, 0);
  });
});
