import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP17: the clock route runs the Telegram tick (flag on only) without changing its own answer, and the precheck looks at Telegram channels.

const h = vi.hoisted(() => ({
  tick: vi.fn(),
  storeFindFirst: vi.fn(),
  chatFindMany: vi.fn(),
  credFindMany: vi.fn(),
}));

vi.mock("@/lib/cron-auth", () => ({ cronAuthorized: () => true }));
vi.mock("@/lib/advideo/auto", () => ({ tickAdVideos: async () => ({}) }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ finishPendingInstagram: async () => ({ published: 0, failed: 0, waiting: 0 }) }));
vi.mock("@/lib/studio/jobs", () => ({ pollStudio: async () => ({ checked: 0 }) }));
vi.mock("@/lib/comments/batch", () => ({ runCommentBatches: async () => ({ checked: 0, finished: 0, parts: 0 }) }));
vi.mock("@/lib/chat/jobs", () => ({ settleChatJobs: async () => ({ checked: 0, wrote: 0, closed: 0 }), moveChatJob: vi.fn(), tellPostEnded: vi.fn(), warnAboutPost: vi.fn() }));
vi.mock("@/lib/telegram/tick", () => ({ runTelegramTick: h.tick }));
vi.mock("@/lib/db", () => ({
  db: {
    scheduledPost: { updateMany: async () => ({ count: 0 }), findMany: async () => [], update: vi.fn() },
    store: { findFirst: h.storeFindFirst },
    telegramChat: { findMany: h.chatFindMany },
    oAuthCredential: { findMany: h.credFindMany },
    auditLog: { findMany: async () => [] },
  },
}));

import { GET } from "@/app/api/cron/scheduled/route";
import { postProblems } from "@/lib/merchant/precheck";

beforeEach(() => {
  for (const f of [h.tick, h.storeFindFirst, h.chatFindMany, h.credFindMany]) f.mockReset();
  h.tick.mockResolvedValue({});
  h.credFindMany.mockResolvedValue([]);
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
});

describe("cron/scheduled and the Telegram tick", () => {
  it("flag off: the tick is not called", async () => {
    delete process.env.TELEGRAM_ENABLED;
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    expect(res.status).toBe(200);
    expect(h.tick).not.toHaveBeenCalled();
  });

  it("flag on: the tick runs and the answer keeps its old keys", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    expect(h.tick).toHaveBeenCalledTimes(1);
    expect(Object.keys(await res.json()).sort()).toEqual(["ahead", "chatJobs", "comments", "due", "instagram", "ran", "studio", "videos"]);
  });

  it("a tick that fails changes nothing", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    h.tick.mockRejectedValue(new Error("boom"));
    const res = await GET(new Request("http://x/api/cron/scheduled"));
    expect(res.status).toBe(200);
  });
});

describe("precheck of a Telegram post", () => {
  const post = (accounts?: string[]) => ({ caption: "hi", targets: ["TG" as const], ...(accounts ? { accounts: { TG: accounts } } : {}) });
  const soon = () => new Date(Date.now() + 30 * 60_000);
  const later = () => new Date(Date.now() + 5 * 3_600_000);

  it("no bot: reconnect", async () => {
    h.storeFindFirst.mockResolvedValue(null);
    expect(await postProblems("t1", post(["c1"]), soon())).toEqual([{ target: "TG", kind: "reconnect" }]);
  });

  it("a channel the bot can no longer post to, due within the hour: reconnect; far ahead: nothing yet", async () => {
    h.storeFindFirst.mockResolvedValue({ id: "s1" });
    h.chatFindMany.mockResolvedValue([{ id: "c1", canPost: false }]);
    expect(await postProblems("t1", post(["c1"]), soon())).toEqual([{ target: "TG", kind: "reconnect" }]);
    expect(await postProblems("t1", post(["c1"]), later())).toEqual([]);
  });

  it("a channel that is gone: reconnect; several channels and none named: account; a healthy one: nothing", async () => {
    h.storeFindFirst.mockResolvedValue({ id: "s1" });
    h.chatFindMany.mockResolvedValue([]);
    expect(await postProblems("t1", post(["c1"]), later())).toEqual([{ target: "TG", kind: "reconnect" }]);
    h.chatFindMany.mockResolvedValue([{ id: "c1", canPost: true }, { id: "c2", canPost: true }]);
    expect(await postProblems("t1", post(), later())).toEqual([{ target: "TG", kind: "account" }]);
    h.chatFindMany.mockResolvedValue([{ id: "c1", canPost: true }]);
    expect(await postProblems("t1", post(["c1"]), soon())).toEqual([]);
  });

  it("the channel lookup is limited to this workspace's own shop", async () => {
    h.storeFindFirst.mockResolvedValue({ id: "s1" });
    h.chatFindMany.mockResolvedValue([{ id: "c1", canPost: true }]);
    await postProblems("t1", post(["c1"]), soon());
    expect(h.storeFindFirst.mock.calls[0][0].where).toMatchObject({ tenantId: "t1" });
    expect(h.chatFindMany.mock.calls[0][0].where).toMatchObject({ storeId: "s1", id: { in: ["c1"] } });
  });
});
