import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  videos: vi.fn(),
  ig: vi.fn(),
  studio: vi.fn(),
  chat: vi.fn(),
  comments: vi.fn(),
  updateMany: vi.fn(),
  findMany: vi.fn(),
  update: vi.fn(),
  publish: vi.fn(),
}));

vi.mock("@/lib/cron-auth", () => ({ cronAuthorized: () => true }));
vi.mock("@/lib/advideo/auto", () => ({ tickAdVideos: m.videos }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ finishPendingInstagram: m.ig }));
vi.mock("@/lib/studio/jobs", () => ({ pollStudio: m.studio }));
vi.mock("@/lib/comments/batch", () => ({ runCommentBatches: m.comments }));
vi.mock("@/lib/chat/jobs", () => ({ settleChatJobs: m.chat, moveChatJob: vi.fn(), tellPostEnded: vi.fn(async () => true) }));
vi.mock("@/lib/merchant/precheck", () => ({ checkAhead: async () => ({ checked: 6, warned: 0 }) }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: m.publish }));
vi.mock("@/lib/db", () => ({
  // The posts that were cut off are asked for first; these tests have none.
  db: { scheduledPost: { updateMany: m.updateMany, findMany: async (a: { where: { status: string } }) => (a.where.status === "RUNNING" ? [] : m.findMany(a)), update: m.update } },
}));

import { GET } from "@/app/api/cron/scheduled/route";
import { ckb } from "@/lib/i18n/ckb";

describe("cron/scheduled", () => {
  beforeEach(() => {
    m.videos.mockResolvedValue({ made: 1 });
    m.ig.mockResolvedValue({ published: 2, failed: 0, waiting: 0 });
    m.studio.mockResolvedValue({ checked: 3 });
    m.chat.mockResolvedValue({ checked: 4, wrote: 0, closed: 0 });
    m.comments.mockResolvedValue({ checked: 5, finished: 1, parts: 9 });
    m.updateMany.mockResolvedValue({ count: 0 });
    m.findMany.mockResolvedValue([]);
  });

  it("runs every sub-job and keeps the response keys", async () => {
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["ahead", "chatJobs", "comments", "due", "instagram", "ran", "studio", "videos"]);
    expect(body.videos).toEqual({ made: 1 });
    expect(body.instagram.published).toBe(2);
    expect(body.studio.checked).toBe(3);
    expect(body.chatJobs.checked).toBe(4);
    expect(body.comments).toEqual({ checked: 5, finished: 1, parts: 9 });
    // The batch worker is given about this call's own time, not more.
    expect(m.comments).toHaveBeenCalledWith({ deadline: expect.any(Number) });
  });

  it("one failing sub-job does not stop the others", async () => {
    m.videos.mockRejectedValue(new Error("boom"));
    m.studio.mockRejectedValue(new Error("boom"));
    m.chat.mockRejectedValue(new Error("boom"));
    m.comments.mockRejectedValue(new Error("boom"));
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.instagram.published).toBe(2);
    expect(body.studio).toEqual({ checked: 0 });
    expect(body.comments).toEqual({ checked: 0, finished: 0, parts: 0 });
    expect(m.findMany).toHaveBeenCalled();
  });

  describe("stories", () => {
    const media = { url: "https://media.gituas.com/merchant/t1/a.jpg", pathname: "merchant/t1/a.jpg", type: "IMAGE" };
    const due = (input: unknown, surface?: string) => {
      m.findMany.mockResolvedValue([{ id: "s1", tenantId: "t1", input, surface }]);
      m.updateMany.mockResolvedValue({ count: 1 });
      m.update.mockClear();
      m.publish.mockReset();
      m.publish.mockResolvedValue([{ target: "FB", ok: true }]);
    };
    const saved = () => (m.update.mock.calls[0][0] as { data: { status: string; lastError: string | null } }).data;

    it("a due row whose column says STORY reaches publishForWorkspace as a story", async () => {
      due({ caption: "", targets: ["FB", "IG"], media }, "STORY");
      await GET(new Request("http://x/api/cron/scheduled"));
      expect(m.publish.mock.calls[0][1]).toMatchObject({ targets: ["FB", "IG"], surface: "STORY" });
      expect(saved().status).toBe("DONE");
    });

    it("a row that holds the surface only in its input is still a story", async () => {
      due({ caption: "", targets: ["FB"], media, surface: "STORY" }, "FEED");
      await GET(new Request("http://x/api/cron/scheduled"));
      expect(m.publish.mock.calls[0][1]).toMatchObject({ surface: "STORY" });
    });

    it("an older row without a surface is published as before", async () => {
      due({ caption: "hi", targets: ["FB"], media });
      await GET(new Request("http://x/api/cron/scheduled"));
      expect(m.publish.mock.calls[0][1]).toEqual({ caption: "hi", targets: ["FB"], media });
    });

    it("a story row with a YouTube target FAILS with the sentence, and is never published as a normal post", async () => {
      due({ caption: "", targets: ["FB", "YT"], media }, "STORY");
      await GET(new Request("http://x/api/cron/scheduled"));
      expect(m.publish).not.toHaveBeenCalled();
      expect(saved()).toEqual({ status: "FAILED", lastError: ckb.actions.publish.storyNoYoutube });
    });
  });
});

describe("cron/scheduled: carousel rows", () => {
  const photo = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/p${n}.jpg`, pathname: `merchant/t1/p${n}.jpg`, type: "IMAGE" });

  beforeEach(() => {
    m.videos.mockResolvedValue({});
    m.ig.mockResolvedValue({ published: 0, failed: 0, waiting: 0 });
    m.studio.mockResolvedValue({ checked: 0 });
    m.chat.mockResolvedValue({ checked: 0, wrote: 0, closed: 0 });
    m.update.mockClear();
    m.publish.mockReset();
    m.publish.mockResolvedValue([{ target: "IG", ok: true }]);
    m.updateMany.mockResolvedValue({ count: 1 });
  });

  it("a due row keeps its whole media list all the way to publishForWorkspace", async () => {
    const input = { caption: "later", targets: ["FB", "IG"], media: photo(1), mediaList: [photo(1), photo(2), photo(3)] };
    m.findMany.mockResolvedValue([{ id: "s1", tenantId: "t1", input, surface: "FEED" }]);
    await GET(new Request("http://x/api/cron/scheduled"));
    expect(m.publish.mock.calls[0][1]).toEqual(input);
    expect((m.update.mock.calls[0][0] as { data: { status: string } }).data.status).toBe("DONE");
  });

  it("a story row that somehow holds a list fails inside the core and is never published as a normal post", async () => {
    const input = { caption: "", targets: ["FB"], media: photo(1), mediaList: [photo(1), photo(2)], surface: "STORY" };
    m.findMany.mockResolvedValue([{ id: "s1", tenantId: "t1", input, surface: "STORY" }]);
    m.publish.mockResolvedValue({ error: "A story takes exactly one photo or one video." });
    await GET(new Request("http://x/api/cron/scheduled"));
    expect(m.publish.mock.calls[0][1]).toMatchObject({ surface: "STORY", mediaList: input.mediaList });
    expect((m.update.mock.calls[0][0] as { data: { status: string } }).data.status).toBe("FAILED");
  });
});
