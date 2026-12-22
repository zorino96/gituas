import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ tenant: { findMany: vi.fn() } }));
const weekly = vi.hoisted(() => ({ generateNote: vi.fn() }));
const playbook = vi.hoisted(() => ({ runDuePlaybook: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/coach/weekly", () => weekly);
vi.mock("@/lib/shop/playbook/run", () => playbook);

import { GET } from "@/app/api/cron/coach/route";

/** A Baghdad wall-clock time as an instant (Baghdad is UTC+3). */
const baghdad = (iso: string): number => Date.parse(`${iso}+03:00`);
const SUNDAY_10 = baghdad("2026-10-25T10:07:00"); // inside the coach window
const TUESDAY_10 = baghdad("2026-10-27T10:07:00"); // outside the coach window

const request = (query = "") => new Request(`https://gituas.com/api/cron/coach${query}`, { headers: { authorization: "Bearer s3cret" } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(TUESDAY_10);
  process.env.CRON_SECRET = "s3cret";
  process.env.BUSINESS_PROFILE_ENABLED = "1";
  process.env.PLAYBOOK_ENABLED = "1";
  db.tenant.findMany.mockResolvedValue([{ id: "t1" }]);
  weekly.generateNote.mockResolvedValue({ status: "created", week: "2026-W43", source: "rules", model: null, costMicro: null });
  playbook.runDuePlaybook.mockResolvedValue("saved");
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.CRON_SECRET;
  delete process.env.BUSINESS_PROFILE_ENABLED;
  delete process.env.PLAYBOOK_ENABLED;
});

describe("the coach cron route and the shop playbook (PB5)", () => {
  it("does not touch the playbook when its flag is off, and the response is unchanged", async () => {
    delete process.env.PLAYBOOK_ENABLED;
    const res = await GET(request());
    expect(await res.json()).toEqual({ skipped: "window" });
    expect(playbook.runDuePlaybook).not.toHaveBeenCalled();
  });

  it("does not touch the playbook for an unauthorized call", async () => {
    const res = await GET(new Request("https://gituas.com/api/cron/coach"));
    expect(res.status).toBe(401);
    expect(playbook.runDuePlaybook).not.toHaveBeenCalled();
  });

  it("runs one playbook build outside the coach window and reports its status", async () => {
    const res = await GET(request());
    expect(await res.json()).toEqual({ skipped: "window", playbook: "saved" });
    expect(playbook.runDuePlaybook).toHaveBeenCalledTimes(1);
    expect(weekly.generateNote).not.toHaveBeenCalled();
  });

  it("runs the playbook when the coach is switched off, inside the window too", async () => {
    vi.setSystemTime(SUNDAY_10);
    delete process.env.BUSINESS_PROFILE_ENABLED;
    playbook.runDuePlaybook.mockResolvedValue("idle");
    const res = await GET(request());
    expect(await res.json()).toEqual({ skipped: "off", playbook: "idle" });
    expect(playbook.runDuePlaybook).toHaveBeenCalledTimes(1);
  });

  it("leaves the window to the coach: no playbook call while the coach is on", async () => {
    vi.setSystemTime(SUNDAY_10);
    const res = await GET(request());
    expect(await res.json()).toMatchObject({ week: "2026-W43", status: "created" });
    expect(playbook.runDuePlaybook).not.toHaveBeenCalled();
    expect(weekly.generateNote).toHaveBeenCalledTimes(1);
  });

  it("does not run the playbook on a forced call", async () => {
    vi.setSystemTime(SUNDAY_10);
    await GET(request("?force=1"));
    expect(playbook.runDuePlaybook).not.toHaveBeenCalled();
  });

  it("answers 'late' after 40 seconds when a build is still running", async () => {
    playbook.runDuePlaybook.mockReturnValue(new Promise(() => {}));
    const pending = GET(request());
    await vi.advanceTimersByTimeAsync(40_000);
    const res = await pending;
    expect(await res.json()).toEqual({ skipped: "window", playbook: "late" });
  });

  it("answers 'error' and never throws when the build fails", async () => {
    playbook.runDuePlaybook.mockRejectedValue(new Error("boom"));
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: "window", playbook: "error" });
  });
});
