import { beforeEach, describe, expect, it, vi } from "vitest";

// The render worker's report must not wipe the note that says why a story waits for its owner instead of posting itself.
vi.mock("@/lib/db", () => ({ db: { adVideo: { findUnique: vi.fn(), updateMany: vi.fn() } } }));
vi.mock("@/lib/advideo/limits", () => ({ isVideoTier: () => true, refundVideo: vi.fn() }));
vi.mock("@/lib/advideo/prepare", () => ({ AD_MAX_TRIES: 3 }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: () => true }));
vi.mock("@/lib/advideo/publish", () => ({ publishAdVideo: vi.fn() }));

import { POST } from "@/app/api/cron/ad-jobs/[id]/route";
import { db } from "@/lib/db";
import { WAIT_MEMORY_NOTE } from "@/lib/advideo/wait-note";
import { MEDIA_HOST } from "@/lib/storage-host";

const m = db as unknown as { adVideo: { findUnique: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> } };
const job = (more: Record<string, unknown> = {}) => ({ id: "j1", tenantId: "t1", status: "RENDERING", tries: 1, tier: "LITE", createdAt: new Date(0), autoPost: false, error: null, ...more });
const report = (body: Record<string, unknown>) =>
  POST(new Request("https://gituas.com/api/cron/ad-jobs/j1", { method: "POST", headers: { authorization: "Bearer secret" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "j1" }) });
const written = () => (m.adVideo.updateMany.mock.calls[0][0] as { data: { status: string; error: string | null } }).data;
const uploaded = { url: `https://${MEDIA_HOST}/merchant/t1/advideo/j1/ad.mp4` };

describe("what the render's report does to a story's waiting note", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "secret");
    m.adVideo.findUnique.mockReset();
    m.adVideo.updateMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it("keeps the note on the finished video", async () => {
    m.adVideo.findUnique.mockResolvedValue(job({ error: WAIT_MEMORY_NOTE }));
    await report(uploaded);
    expect(written()).toMatchObject({ status: "RENDERED", error: WAIT_MEMORY_NOTE });
  });

  it("keeps the note through a failed try that is retried", async () => {
    m.adVideo.findUnique.mockResolvedValue(job({ error: WAIT_MEMORY_NOTE }));
    await report({ error: "ffmpeg stopped" });
    expect(written()).toMatchObject({ status: "READY", error: WAIT_MEMORY_NOTE });
  });

  it("stores the render's own reason when the last try fails", async () => {
    m.adVideo.findUnique.mockResolvedValue(job({ error: WAIT_MEMORY_NOTE, tries: 3 }));
    await report({ error: "ffmpeg stopped" });
    expect(written()).toMatchObject({ status: "FAILED", error: "ffmpeg stopped" });
  });

  it("clears any other earlier error on success, as before", async () => {
    m.adVideo.findUnique.mockResolvedValue(job({ error: "ffmpeg stopped" }));
    await report(uploaded);
    expect(written()).toMatchObject({ status: "RENDERED", error: null });
  });
});
