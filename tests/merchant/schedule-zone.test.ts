import { beforeEach, describe, expect, it, vi } from "vitest";

// A scheduled time on the workspace's own clock: what the form, the chat and an AI app send, and what is stored.

const m = vi.hoisted(() => ({ create: vi.fn(), ws: {} as Record<string, unknown> }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/mcp/actor", () => ({ currentActor: () => undefined }));
vi.mock("@/lib/db", () => ({ db: { scheduledPost: { create: m.create } } }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => m.ws }));

import { schedulePublishAction } from "@/app/app/publish/schedule-actions";
import { en } from "@/lib/i18n/en";
import { baghdadLocalToUtc, isSkippedTime, localToUtc, utcToLocal } from "@/lib/merchant/schedule";

const BERLIN = "Europe/Berlin";

describe("localToUtc and utcToLocal", () => {
  it("are the old Baghdad rule for a workspace on Baghdad time, good input or bad", () => {
    for (const v of ["2026-12-05T18:00", "2026-01-01T00:30", "2026-02-30T10:00", "2026-13-01T10:00", "tomorrow", "", "2026-12-05T18:00+03:00"]) {
      expect(localToUtc(v).getTime(), v).toBe(baghdadLocalToUtc(v).getTime());
      expect(localToUtc(v, "Asia/Baghdad").getTime(), v).toBe(baghdadLocalToUtc(v).getTime());
      expect(isSkippedTime(v, "Asia/Baghdad")).toBe(false);
    }
    expect(utcToLocal(new Date("2026-12-05T18:00:00Z"), "Asia/Baghdad")).toBe("2026-12-05T21:00");
  });
  it("read and write the same instant, the second pass of a repeated hour included", () => {
    for (const zone of [BERLIN, "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe", "Asia/Beirut", "America/Havana"]) {
      // Every half hour around each change of the clocks.
      for (const from of ["2026-10-24T20:00:00Z", "2026-10-31T22:00:00Z", "2027-03-13T22:00:00Z", "2027-03-27T20:00:00Z", "2027-04-03T10:00:00Z"]) {
        for (let i = 0; i < 24; i++) {
          const at = new Date(Date.parse(from) + i * 30 * 60_000);
          expect(localToUtc(utcToLocal(at, zone), zone).toISOString(), `${zone} ${at.toISOString()}`).toBe(at.toISOString());
        }
      }
    }
    expect(utcToLocal(new Date("2026-10-25T00:30:00Z"), BERLIN)).toBe("2026-10-25T02:30");
    expect(utcToLocal(new Date("2026-10-25T01:30:00Z"), BERLIN)).toBe("2026-10-25T02:30+01:00");
  });
  it("refuse a time that does not exist and say whether the clock skipped it", () => {
    expect([isSkippedTime("2027-03-28T02:30", BERLIN), isSkippedTime("2027-03-28T03:30", BERLIN), isSkippedTime("2027-02-30T02:30", BERLIN), isSkippedTime("soon", BERLIN)]).toEqual([true, false, false, false]);
    for (const v of ["2027-03-28T02:30", "2026-02-30T10:00", "tomorrow", "", "2026-12-05T18:00Zzz"]) expect(Number.isNaN(localToUtc(v, BERLIN).getTime()), v).toBe(true);
  });
});

describe("schedulePublishAction", () => {
  const post = { caption: "x", targets: ["FB" as const] };
  const stored = () => (m.create.mock.calls.at(-1)![0] as { data: { runAt: Date } }).data.runAt.toISOString();
  beforeEach(() => {
    m.create.mockReset().mockResolvedValue({ id: "p1" });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-20T10:00:00Z") });
    return () => vi.useRealTimers();
  });
  const ws = (over: object) => (m.ws = { id: "t1", role: "OWNER", ...over });

  it("keeps Baghdad time for an Iraqi workspace and for one from before", async () => {
    for (const w of [{ region: "iraq", timeZone: null }, { region: null, timeZone: null }, {}]) {
      ws(w);
      expect((await schedulePublishAction(post, "2027-03-28T02:30")).ok).toBe(true);
      expect(stored()).toBe("2027-03-27T23:30:00.000Z");
    }
  });
  it("reads the time on the workspace's own clock, before and after the clocks change", async () => {
    ws({ region: "outside", timeZone: BERLIN });
    await schedulePublishAction(post, "2027-03-27T19:00");
    expect(stored()).toBe("2027-03-27T18:00:00.000Z");
    await schedulePublishAction(post, "2027-03-29T19:00");
    expect(stored()).toBe("2027-03-29T17:00:00.000Z");
  });
  it("reads it on the clock the form named when the zone was changed meanwhile, and ignores a made-up one", async () => {
    ws({ region: "outside", timeZone: BERLIN });
    await schedulePublishAction(post, "2027-03-27T19:00", "Asia/Baghdad");
    expect(stored()).toBe("2027-03-27T16:00:00.000Z");
    await schedulePublishAction(post, "2027-03-27T19:00", "Mars/Base");
    expect(stored()).toBe("2027-03-27T18:00:00.000Z");
  });
  it("explains an hour the clock skips and stores nothing", async () => {
    ws({ region: "outside", timeZone: BERLIN });
    expect(await schedulePublishAction(post, "2027-03-28T02:30")).toEqual({ ok: false, error: en.actions.publish.skippedTime });
    expect(await schedulePublishAction(post, "2027-02-30T02:30")).toEqual({ ok: false, error: en.actions.publish.badTime });
    expect(m.create).not.toHaveBeenCalled();
  });
});
