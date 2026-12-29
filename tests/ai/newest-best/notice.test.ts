import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/chat/store", () => ({ appendMessage: vi.fn(), createThread: vi.fn() }));
vi.mock("@/lib/mailer", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/push/notify", () => ({ notifyTurn: vi.fn() }));

import { notifyOwner, reportText } from "@/lib/ai/newest-best/notice";
import { sendEmail } from "@/lib/mailer";

const report = {
  at: "2026-12-11T04:30:00.000Z",
  fetched: 321,
  applied: [{ kind: "swap" as const, slot: "video" as const, id: "deepseek/deepseek-v4.2-flash", from: "deepseek/deepseek-v4.1-flash", detail: "deepseek/deepseek-v4.1-flash -> deepseek/deepseek-v4.2-flash" }],
  proposals: [{ id: "picture:google/x-1", slot: "picture" as const, modelId: "google/x-1", name: "X", replaces: "y", model: null, why: "new-family" as const, note: "about 0.020 USD per picture" }],
  skipped: [],
  pictures: [{ id: "google/x-1", name: "X", usd: 0.02, unit: "picture" as const }],
  videos: [{ id: "google/veo-9", name: "Veo", usd: 0.4, unit: "request" as const }],
};

describe("the owner's report", () => {
  it("names what was applied, what is proposed, how to approve, and the cheapest picture and video options", () => {
    for (const lang of ["ckb", "en"] as const) {
      const t = reportText(report, lang);
      expect(t).toContain("deepseek/deepseek-v4.2-flash");
      expect(t).toContain("picture:google/x-1");
      expect(t).toContain("approve");
      expect(t).toContain("google/veo-9");
      expect(t).toContain("0.020");
    }
    expect(reportText(report, "ckb")).toContain("نوێترین و گونجاوترین");
  });
});

describe("who is told", () => {
  it("is nobody when there is no platform owner: no other workspace, no other address", async () => {
    vi.stubEnv("PLATFORM_OWNER_EMAIL", "");
    expect(await notifyOwner(report)).toEqual({ chat: false, push: false, email: false });
    expect(sendEmail).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
