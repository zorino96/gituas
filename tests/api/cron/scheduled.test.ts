import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  videos: vi.fn(),
  ig: vi.fn(),
  studio: vi.fn(),
  chat: vi.fn(),
  updateMany: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@/lib/cron-auth", () => ({ cronAuthorized: () => true }));
vi.mock("@/lib/advideo/auto", () => ({ tickAdVideos: m.videos }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ finishPendingInstagram: m.ig }));
vi.mock("@/lib/studio/jobs", () => ({ pollStudio: m.studio }));
vi.mock("@/lib/chat/jobs", () => ({ settleChatJobs: m.chat }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: { scheduledPost: { updateMany: m.updateMany, findMany: m.findMany, update: vi.fn() }, tenant: { findUnique: vi.fn() } },
}));

import { GET } from "@/app/api/cron/scheduled/route";

describe("cron/scheduled", () => {
  beforeEach(() => {
    m.videos.mockResolvedValue({ made: 1 });
    m.ig.mockResolvedValue({ published: 2, failed: 0, waiting: 0 });
    m.studio.mockResolvedValue({ checked: 3 });
    m.chat.mockResolvedValue({ checked: 4, wrote: 0, closed: 0 });
    m.updateMany.mockResolvedValue({ count: 0 });
    m.findMany.mockResolvedValue([]);
  });

  it("runs every sub-job and keeps the response keys", async () => {
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["chatJobs", "due", "instagram", "ran", "studio", "videos"]);
    expect(body.videos).toEqual({ made: 1 });
    expect(body.instagram.published).toBe(2);
    expect(body.studio.checked).toBe(3);
    expect(body.chatJobs.checked).toBe(4);
  });

  it("one failing sub-job does not stop the others", async () => {
    m.videos.mockRejectedValue(new Error("boom"));
    m.studio.mockRejectedValue(new Error("boom"));
    m.chat.mockRejectedValue(new Error("boom"));
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.instagram.published).toBe(2);
    expect(body.studio).toEqual({ checked: 0 });
    expect(m.updateMany).toHaveBeenCalled();
  });
});
