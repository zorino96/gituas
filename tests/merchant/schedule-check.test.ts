import { beforeEach, describe, expect, it, vi } from "vitest";

// Scheduling a post that could not go out is answered now, in words, not at its hour.

const m = vi.hoisted(() => ({ create: vi.fn(), problems: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: () => undefined }));
vi.mock("@/lib/db", () => ({ db: { scheduledPost: { create: m.create } } }));
vi.mock("@/lib/merchant/precheck", () => ({ postProblems: m.problems, fileProblems: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", role: "OWNER" }) }));

import { schedulePublishAction } from "@/app/app/publish/schedule-actions";
import { en } from "@/lib/i18n/en";

const schedule = () => schedulePublishAction({ caption: "hi", targets: ["FB"] }, "2026-12-14T21:00");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T10:00:00Z") });
  m.create.mockReset().mockResolvedValue({ id: "sp1" });
  return () => vi.useRealTimers();
});

describe("schedulePublishAction", () => {
  it.each([
    ["reconnect", en.assistant.errors.notConnected("Facebook")],
    ["account", en.publish.blockPickAccount],
    ["file", en.actions.publish.badFile],
  ])("refuses in words: %s", async (kind, error) => {
    m.problems.mockResolvedValue([{ target: "FB", kind }]);
    expect(await schedule()).toEqual({ ok: false, error });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("keeps a good post, and one that could not be checked", async () => {
    m.problems.mockResolvedValueOnce([]).mockResolvedValueOnce(null);
    expect((await schedule()).ok).toBe(true);
    expect((await schedule()).ok).toBe(true);
    expect(m.create).toHaveBeenCalledTimes(2);
  });
});
