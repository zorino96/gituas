import { describe, expect, it, vi } from "vitest";

// A reading in the chat is booked at what the speech provider billed, not as a number of tokens of another model.
const recordCostUsd = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("@/lib/ai/meter", () => ({ chooseTier: vi.fn(), recordCostUsd }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn() }));
vi.mock("@/lib/shop/tenant-plans", () => ({ subscribedOf: vi.fn() }));
vi.mock("@/lib/voice/stt", () => ({ STT_MAX_BYTES: 1, readAudio: vi.fn() }));

import { realDeps } from "@/lib/chat/transcribe";

describe("what one reading takes", () => {
  it("is its real cost in dollars, on the essential line (the owner's own question)", async () => {
    await realDeps.spend("t1", 0.0089);
    expect(recordCostUsd).toHaveBeenCalledWith({ scope: "t1", essential: true }, 0.0089);
  });
});
