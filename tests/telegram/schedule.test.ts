import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP17: Telegram posts can be scheduled, changed and cancelled with the existing scheduler. The writer (schedulePublishAction) accepts "TG" only
// behind the flag; the reader (runScheduledPost) runs a stored TG row, retries only what is certain not to have been sent, and the clock
// route runs the Telegram tick without changing its own answer.

const h = vi.hoisted(() => ({
  create: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  postProblems: vi.fn(),
  publish: vi.fn(),
  ws: { id: "t1", role: "OWNER" } as { id: string; role: string } | null,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: vi.fn(() => null) }));
vi.mock("@/lib/db", () => ({ db: { scheduledPost: { create: h.create, findFirst: h.findFirst, updateMany: h.updateMany } } }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => h.ws }));
vi.mock("@/lib/merchant/precheck", () => ({ postProblems: h.postProblems, fileProblems: vi.fn(async () => []) }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: h.publish }));

import { schedulePublishAction, updateScheduledAction } from "@/app/app/publish/schedule-actions";
import { en } from "@/lib/i18n/en";
import { hasBegun, runScheduledPost, turnData } from "@/lib/merchant/scheduled-run";

const when = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 16); // 2 h from now on Baghdad's clock (UTC+3)
const photo = { url: "https://media.gituas.com/merchant/t1/p.jpg", pathname: "merchant/t1/p.jpg", type: "IMAGE" as const };

beforeEach(() => {
  for (const f of [h.create, h.findFirst, h.updateMany, h.postProblems, h.publish]) f.mockReset();
  h.ws = { id: "t1", role: "OWNER" };
  h.postProblems.mockResolvedValue([]);
  h.create.mockResolvedValue({ id: "s1" });
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
});

describe("scheduling a TG post", () => {
  it("flag off: a workspace cannot create one (the old unknown-target words, nothing written)", async () => {
    delete process.env.TELEGRAM_ENABLED;
    const r = await schedulePublishAction({ caption: "hi", targets: ["TG"] }, when());
    expect(r).toEqual({ ok: false, error: en.actions.publish.unknownTarget });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("flag on but not for this workspace (canary list): refused the same way", async () => {
    process.env.TELEGRAM_TENANTS = "someone-else";
    const r = await schedulePublishAction({ caption: "hi", targets: ["FB", "TG"] }, when());
    expect(r).toEqual({ ok: false, error: en.actions.publish.unknownTarget });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("flag on: stores the channel ids and exactly the five coerced switches", async () => {
    const r = await schedulePublishAction(
      { caption: "hi", targets: ["TG"], accounts: { TG: ["chatRow1"] }, telegram: { silent: true, protect: "yes", pin: 1, linkPreview: false, splitCaption: undefined, extra: "x" } as never },
      when(),
    );
    expect(r.ok).toBe(true);
    const data = h.create.mock.calls[0][0].data;
    expect(data.input).toEqual({
      caption: "hi",
      targets: ["TG"],
      accounts: { TG: ["chatRow1"] },
      telegram: { silent: true, protect: false, pin: false, linkPreview: false, splitCaption: false },
    });
  });

  it("keeps no telegram options on a post that does not go to Telegram", async () => {
    await schedulePublishAction({ caption: "hi", targets: ["FB"], telegram: { silent: true } }, when());
    expect(h.create.mock.calls[0][0].data.input).not.toHaveProperty("telegram");
  });

  it("TikTok stays unschedulable, also next to TG", async () => {
    const r = await schedulePublishAction({ caption: "hi", targets: ["TG", "TT"] }, when());
    expect(r.ok).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("a story with TG is refused with its own sentence", async () => {
    const r = await schedulePublishAction({ caption: "", targets: ["TG"], surface: "STORY", media: photo }, when());
    expect(r).toEqual({ ok: false, error: "Telegram has no stories for bots." });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("a caption too long for a file is said now, not at its hour", async () => {
    const r = await schedulePublishAction({ caption: "x".repeat(1100), targets: ["TG"], media: photo }, when());
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toMatch(/1024/);
    const split = await schedulePublishAction({ caption: "x".repeat(1100), targets: ["TG"], media: photo, telegram: { splitCaption: true } }, when());
    expect(split.ok).toBe(true);
  });
});

describe("changing a TG post", () => {
  it("keeps its channels and switches when the words change", async () => {
    h.findFirst.mockResolvedValue({
      input: { caption: "old", targets: ["TG"], accounts: { TG: ["c1"] }, telegram: { silent: true, protect: false, pin: false, linkPreview: true, splitCaption: false } },
      runAt: new Date(Date.now() + 5 * 3_600_000),
      surface: null,
    });
    h.updateMany.mockResolvedValue({ count: 1 });
    const r = await updateScheduledAction("s1", { caption: "new" });
    expect(r.ok).toBe(true);
    expect(h.updateMany.mock.calls[0][0].data.input).toEqual({
      caption: "new",
      targets: ["TG"],
      accounts: { TG: ["c1"] },
      telegram: { silent: true, protect: false, pin: false, linkPreview: true, splitCaption: false },
    });
  });

  it("flag off: a stored TG row cannot be changed any more", async () => {
    delete process.env.TELEGRAM_ENABLED;
    h.findFirst.mockResolvedValue({ input: { caption: "old", targets: ["TG"] }, runAt: new Date(Date.now() + 5 * 3_600_000), surface: null });
    const r = await updateScheduledAction("s1", { caption: "new" });
    expect(r).toEqual({ ok: false, error: en.actions.publish.unknownTarget });
    expect(h.updateMany).not.toHaveBeenCalled();
  });
});

describe("running a stored TG row", () => {
  const stored = { caption: "hi", targets: ["TG"], accounts: { TG: ["c1", "c2"] }, telegram: { silent: true, protect: false, pin: false, linkPreview: true, splitCaption: false } };

  it("hands the post, channels and switches to the publish core and finishes DONE", async () => {
    h.publish.mockResolvedValue([
      { target: "TG", accountId: "c1", ok: true, chatId: "-1001" },
      { target: "TG", accountId: "c2", ok: true, chatId: "-1002" },
    ]);
    const turn = await runScheduledPost({ tenantId: "t1", input: stored });
    expect(h.publish).toHaveBeenCalledWith({ id: "t1", role: "OWNER" }, stored);
    expect(turn).toMatchObject({ wait: false, status: "DONE", lastError: null });
  });

  it("a busy answer (429) is tried again for that channel only, after a pause", async () => {
    h.publish.mockResolvedValue([
      { target: "TG", accountId: "c1", ok: true },
      { target: "TG", accountId: "c2", ok: false, error: "Telegram 429: Too Many Requests: retry after 5" },
    ]);
    const turn = await runScheduledPost({ tenantId: "t1", input: stored }, 1_000);
    expect(turn.wait).toBe(true);
    if (!turn.wait) return;
    expect(turn.at.getTime()).toBe(1_000 + 2 * 60_000);
    // The second turn sends only the channel that was busy.
    const input = turnData(stored, turn).input;
    h.publish.mockResolvedValue([{ target: "TG", accountId: "c2", ok: true }]);
    const again = await runScheduledPost({ tenantId: "t1", input }, 200_000);
    expect(h.publish.mock.calls[1][1]).toMatchObject({ targets: ["TG"], accounts: { TG: ["c2"] }, telegram: stored.telegram });
    expect(again).toMatchObject({ wait: false, status: "DONE" });
  });

  it("a server error or a timeout may have posted: never tried again, and the row says it begun", async () => {
    for (const error of ["Telegram 502: Bad Gateway", "Telegram 0: timeout"]) {
      h.publish.mockResolvedValue([{ target: "TG", accountId: "c1", ok: false, error }]);
      const turn = await runScheduledPost({ tenantId: "t1", input: { ...stored, accounts: { TG: ["c1"] } } });
      expect(turn).toMatchObject({ wait: false, status: "FAILED" });
      expect(hasBegun({ clock: { outcomes: [{ target: "TG", ok: false, error }] } })).toBe(true);
    }
  });

  it("a channel the bot lost its rights in stops with the words, no retry", async () => {
    h.publish.mockResolvedValue([{ target: "TG", accountId: "c1", ok: false, error: "Telegram 400: Bad Request: not enough rights to send text messages to the chat" }]);
    const turn = await runScheduledPost({ tenantId: "t1", input: { ...stored, accounts: { TG: ["c1"] } } });
    expect(turn).toMatchObject({ wait: false, status: "FAILED" });
    expect((turn as { lastError: string }).lastError).toContain("TG: Telegram 400");
  });
});
