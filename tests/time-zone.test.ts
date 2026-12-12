import { beforeEach, describe, expect, it, vi } from "vitest";

const updateMany = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const currentWorkspace = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { tenant: { updateMany, update } } }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/workspace/team", () => ({ mayEnter: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace, rememberWorkspace: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});

import { kuDate, kuDateTime } from "@/app/app/format";
import { saveTimeZoneAction, setTimeZoneAction } from "@/app/app/workspace-actions";
import { isVideoDue } from "@/lib/advideo/auto";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { dayStart, hoursInZone, inZone, isTimeZone, offsetText, startOfDay, wallClock, wallToUtc, wantsTimeZone, zoneCity, zoneOf, zoneOptions } from "@/lib/time-zone";

describe("the zone of a workspace", () => {
  it("knows real zone names only", () => {
    for (const z of ["Europe/Berlin", "America/Argentina/Buenos_Aires", "Asia/Baghdad", "UTC"]) expect(isTimeZone(z), z).toBe(true);
    for (const z of ["", "+03:00", "Mars/Base", "Etc/Unknown", "a".repeat(80), null, undefined, 3]) expect(isTimeZone(z), String(z)).toBe(false);
  });
  it("is Baghdad unless the workspace is from elsewhere and named a real zone", () => {
    for (const t of [null, undefined, {}, { timeZone: null }, { region: "iraq", timeZone: "Europe/Berlin" }, { region: "outside", timeZone: "Mars/Base" }]) expect(zoneOf(t)).toBe("Asia/Baghdad");
    expect(zoneOf({ region: "outside", timeZone: "Europe/Berlin" })).toBe("Europe/Berlin");
    expect(zoneOf({ region: "unknown", timeZone: "Asia/Dubai" })).toBe("Asia/Dubai");
  });
  it("is asked for only once, outside Iraq, and never for a workspace from before regions were recorded", () => {
    expect(wantsTimeZone({ region: "outside", timeZone: null })).toBe(true);
    expect(wantsTimeZone({ region: "unknown", timeZone: null })).toBe(true);
    expect(wantsTimeZone({ region: "outside", timeZone: "Europe/Berlin" })).toBe(false);
    expect(wantsTimeZone({ region: "iraq", timeZone: null })).toBe(false);
    expect(wantsTimeZone({ region: null, timeZone: null })).toBe(false);
  });
});

describe("saving the browser's zone", () => {
  const ws = (over: object = {}) => ({ id: "t1", role: "OWNER", region: "outside", timeZone: null, ...over });
  beforeEach(() => {
    vi.clearAllMocks();
    updateMany.mockResolvedValue({ count: 1 });
  });
  it("saves it for the owner, and only while there is none", async () => {
    currentWorkspace.mockResolvedValue(ws());
    expect(await saveTimeZoneAction("Europe/Berlin")).toEqual({ ok: true });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "t1", timeZone: null }, data: { timeZone: "Europe/Berlin" } });
  });
  it.each([
    ["an Iraqi workspace", ws({ region: "iraq" }), "Europe/Berlin"],
    ["an old workspace", ws({ region: null }), "Europe/Berlin"],
    ["a team member", ws({ role: "ADMIN" }), "Europe/Berlin"],
    ["a made-up zone", ws(), "Mars/Base"],
    ["nobody signed in", null, "Europe/Berlin"],
  ])("writes nothing for %s", async (_name, workspace, zone) => {
    currentWorkspace.mockResolvedValue(workspace);
    expect(await saveTimeZoneAction(zone)).toEqual({ ok: false });
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe("choosing the zone in Settings", () => {
  const ws = (over: object = {}) => ({ id: "t1", role: "OWNER", region: "outside", timeZone: "Europe/Berlin", ...over });
  beforeEach(() => vi.clearAllMocks());
  it.each([["outside", ws()], ["of an unknown place", ws({ region: "unknown" })], ["from before regions were recorded", ws({ region: null, timeZone: null })], ["run by an admin", ws({ role: "ADMIN" })]])("is saved for a workspace %s", async (_name, workspace) => {
    currentWorkspace.mockResolvedValue(workspace);
    expect(await setTimeZoneAction("America/New_York")).toEqual({ ok: true });
    expect(update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { timeZone: "America/New_York" }, select: { id: true } });
  });
  it.each([["an Iraqi workspace", ws({ region: "iraq" }), "Europe/Berlin"], ["staff", ws({ role: "MEMBER" }), "Europe/Berlin"], ["a made-up zone", ws(), "Mars/Base"], ["a bare offset", ws(), "+02:00"], ["nobody signed in", null, "Europe/Berlin"]])("is refused for %s", async (_name, workspace, zone) => {
    currentWorkspace.mockResolvedValue(workspace);
    expect((await setTimeZoneAction(zone)).ok).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
  it("offers real zones with their offset now, the workspace's own among them", () => {
    const list = zoneOptions("Asia/Calcutta", Date.parse("2026-07-01T00:00:00Z"));
    expect(list).toContainEqual({ zone: "Europe/Berlin", label: "Europe/Berlin (UTC+02:00)" });
    expect(list).toContainEqual({ zone: "America/New_York", label: "America/New York (UTC-04:00)" });
    for (const z of ["Asia/Baghdad", "Asia/Calcutta"]) expect(list.filter((o) => o.zone === z), z).toHaveLength(1);
  });
});

describe("a zone's clock", () => {
  const at = (iso: string) => Date.parse(iso);
  it("follows summer time", () => {
    expect(wallClock(at("2026-07-01T10:00:00Z"), "Europe/Berlin")).toBe("2026-07-01T12:00:00");
    expect(wallClock(at("2026-12-01T10:00:00Z"), "Europe/Berlin")).toBe("2026-12-01T11:00:00");
    expect([offsetText(at("2026-07-01T10:00:00Z"), "Europe/Berlin"), offsetText(0, "Asia/Kolkata"), offsetText(at("2026-12-01T10:00:00Z"), "America/St_Johns"), offsetText(at("2026-12-01T10:00:00Z"), "UTC")]).toEqual(["+02:00", "+05:30", "-03:30", "+00:00"]);
  });
  it("reads a wall time back: one instant, the first of two, or none", () => {
    const iso = (wall: string, zone: string) => {
      const ms = wallToUtc(wall, zone);
      return ms === null ? null : new Date(ms).toISOString();
    };
    expect(iso("2026-12-20T19:00", "Europe/Berlin")).toBe("2026-12-20T18:00:00.000Z");
    // 25 October 2026: 02:00 to 03:00 comes twice in Berlin. 28 March 2027: it does not come at all.
    expect(iso("2026-10-25T02:30", "Europe/Berlin")).toBe("2026-10-25T00:30:00.000Z");
    expect(iso("2026-10-25T03:00", "Europe/Berlin")).toBe("2026-10-25T02:00:00.000Z");
    expect(iso("2027-03-28T01:59", "Europe/Berlin")).toBe("2027-03-28T00:59:00.000Z");
    expect(iso("2027-03-28T02:00", "Europe/Berlin")).toBeNull();
    expect(iso("2027-03-28T02:59", "Europe/Berlin")).toBeNull();
    expect(iso("2027-03-28T03:00", "Europe/Berlin")).toBe("2027-03-28T01:00:00.000Z");
    // The same west of Greenwich: 1 November 2026 and 14 March 2027.
    expect(iso("2026-11-01T01:30", "America/New_York")).toBe("2026-11-01T05:30:00.000Z");
    expect(iso("2027-03-14T02:30", "America/New_York")).toBeNull();
  });
  it("knows where a day begins, also where summer time begins or ends at midnight", () => {
    expect(new Date(startOfDay(at("2026-12-10T23:30:00Z"), "Europe/Berlin")).toISOString()).toBe("2026-12-10T23:00:00.000Z");
    // Beirut's day of 28 March 2027 has no 00:00: it begins at 01:00. Havana's of 1 November 2026 has two: the first counts.
    expect(new Date(dayStart("2027-03-28", "Asia/Beirut")).toISOString()).toBe("2027-03-27T22:00:00.000Z");
    expect(wallClock(dayStart("2027-03-28", "Asia/Beirut"), "Asia/Beirut")).toBe("2027-03-28T01:00:00");
    expect(new Date(dayStart("2026-11-01", "America/Havana")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });
  it("moves the buyers' busiest hours, and leaves Baghdad's as they are", () => {
    const hours = [13, 20, 22];
    const now = at("2026-12-01T10:00:00Z");
    expect(hoursInZone(hours, "Asia/Baghdad", now)).toBe(hours);
    expect(hoursInZone(hours, "Europe/Berlin", now)).toEqual([11, 18, 20]);
    expect(hoursInZone([1, 13], "America/New_York", now)).toEqual([5, 17]);
    expect(hoursInZone([22], "Asia/Kolkata", now)).toEqual([0]);
  });
});

describe("the dates and labels on screen", () => {
  const iso = "2026-12-20T22:30:00Z";
  it("are in the workspace's zone; a date with no zone given (billing) is a Baghdad day", () => {
    expect(kuDateTime(iso, en)).toBe("21 December 2026, 01:30");
    expect(kuDateTime(iso, en, "Asia/Baghdad")).toBe(kuDateTime(iso, en));
    expect(kuDateTime(iso, en, "America/New_York")).toBe("20 December 2026, 17:30");
    expect(kuDate(iso, en)).toBe("21 December 2026");
    expect(kuDate(iso, en, "Europe/Berlin")).toBe("20 December 2026");
  });
  it("name the zone's city instead of Baghdad or Iraq in every language, and stay as they are on Baghdad time", () => {
    for (const t of [en, ckb, ar]) {
      const labels = [t.publish.runAt, t.assistant.fields.when, t.video.autoHour, t.video.routineEvery("19:00"), t.orders.audience.hours, t.orders.boost.hours, t.assistant.done.scheduled("x"), t.assistant.done.scheduledStory("x")];
      for (const text of labels) {
        expect(inZone(text, "Asia/Baghdad", t)).toBe(text);
        const moved = inZone(text, "America/New_York", t);
        expect(moved).toContain(t.time.cityTime("New York"));
        for (const words of t.time.iraq) expect(moved).not.toContain(words);
      }
    }
    expect(inZone(en.publish.runAt, "Europe/Berlin", en)).toBe("Publish time (Berlin time)");
    expect(zoneCity("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
  });
});

describe("the hour of the daily video", () => {
  const due = (now: string, last: string | null, zone?: string) => isVideoDue({ videoAutoHour: 19, videoAutoLastAt: last ? new Date(last) : null }, Date.parse(now), zone);
  it("is Baghdad's when no zone is given", () => {
    for (const zone of [undefined, "Asia/Baghdad"]) {
      expect(due("2026-12-10T15:59:00Z", null, zone)).toBe(false);
      expect(due("2026-12-10T16:00:00Z", null, zone)).toBe(true);
      expect(due("2026-12-10T17:00:00Z", "2026-12-10T16:00:00Z", zone)).toBe(false);
    }
  });
  it("is the workspace's own, once in the day of its own calendar", () => {
    expect(due("2026-12-10T17:59:00Z", null, "Europe/Berlin")).toBe(false);
    expect(due("2026-12-10T18:00:00Z", null, "Europe/Berlin")).toBe(true);
    // 22:00 in Berlin is midnight in Baghdad: a second video is not made for the same evening.
    expect(due("2026-12-10T21:30:00Z", "2026-12-10T18:00:00Z", "Europe/Berlin")).toBe(false);
    expect(due("2026-12-11T18:00:00Z", "2026-12-10T18:00:00Z", "Europe/Berlin")).toBe(true);
  });
});
