// The watch against a fake database: once an hour, once a day, a failed mail is tried again, a broken check is named, no text leaks.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NEVER_SENT } from "@/lib/publishers/failure";

const m = vi.hoisted(() => {
  const rows = new Map<string, { key: string; kind: string; data: unknown }>();
  const empty = () => ({ findMany: vi.fn(async (): Promise<unknown[]> => []), count: vi.fn(async () => 0) });
  return {
    rows,
    sendEmail: vi.fn(async (_: { to: string; subject: string; text: string; html: string }) => ({ ok: true })),
    remainingOf: vi.fn(async () => ({ day: 5, month: 5 })),
    db: {
      auditLog: empty(),
      scheduledPost: empty(),
      chatMessage: empty(),
      chatRun: empty(),
      conversationMessage: empty(),
      outboxJob: empty(),
      oAuthState: empty(),
      oAuthPageChoice: empty(),
      oAuthCredential: empty(),
      store: empty(),
      tenant: empty(),
      invoice: empty(),
      usage: { ...empty(), deleteMany: vi.fn(async () => ({ count: 0 })) },
      modelOverlay: {
        findUnique: vi.fn(async (a: { where: { key: string } }) => rows.get(a.where.key) ?? null),
        createMany: vi.fn(async (a: { data: { key: string; kind: string; data: unknown }[] }) => {
          if (rows.has(a.data[0].key)) return { count: 0 };
          rows.set(a.data[0].key, a.data[0]);
          return { count: 1 };
        }),
        deleteMany: vi.fn(async (_: { where: { kind: string } }) => ({ count: 0 })),
      },
    },
  };
});
vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/lib/mailer", () => ({ sendEmail: m.sendEmail }));
vi.mock("@/lib/chat/turn", () => ({ remainingOf: m.remainingOf }));
vi.mock("@/lib/chat/loop", () => ({ quickTitle: (_: string, lang: string, id: string) => `${lang} ${id}` }));

const at = (iso: string): number => Date.parse(`${iso}+03:00`);
const EIGHT = at("2026-12-14T08:00:30");
const HOUR = 3_600_000;

/** A fresh server: nothing remembered in the process. */
async function load() {
  vi.resetModules();
  return import("@/lib/ops/watch");
}
const subjects = () => m.sendEmail.mock.calls.map((c) => c[0].subject);

beforeEach(() => {
  vi.clearAllMocks();
  m.rows.clear();
  for (const t of Object.values(m.db)) {
    if ("count" in t) {
      t.findMany.mockReset().mockResolvedValue([]);
      t.count.mockReset().mockResolvedValue(0);
    }
  }
  process.env.OPS_ALERT_EMAIL = "ops@example.test";
  process.env.CRON_SECRET = "s3cret";
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("tickWatch", () => {
  it("sends the daily report once, whatever the number of ticks, hours and servers", async () => {
    const one = await load();
    expect(await one.tickWatch(EIGHT)).toBe("ran");
    expect(await one.tickWatch(EIGHT + 60_000)).toBe("idle");
    const two = await load();
    expect(await two.tickWatch(EIGHT + 120_000)).toBe("idle");
    expect(await two.tickWatch(EIGHT + HOUR)).toBe("ran");
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.rows.has("watch:day:2026-12-14")).toBe(true);
    expect(await two.tickWatch(EIGHT + 24 * HOUR)).toBe("ran");
    expect(m.sendEmail).toHaveBeenCalledTimes(2);
  });
  it("waits for eight in the morning in Baghdad", async () => {
    const w = await load();
    expect(await w.tickWatch(at("2026-12-14T07:59:00"))).toBe("ran");
    expect(m.sendEmail).not.toHaveBeenCalled();
  });
  it("tries again the next hour when the mail did not go out", async () => {
    const w = await load();
    m.sendEmail.mockResolvedValueOnce({ ok: false });
    await w.tickWatch(EIGHT);
    expect(m.rows.has("watch:day:2026-12-14")).toBe(false);
    await w.tickWatch(EIGHT + HOUR);
    expect(m.sendEmail).toHaveBeenCalledTimes(2);
    expect(m.rows.has("watch:day:2026-12-14")).toBe(true);
  });
  it("sends nothing and logs the report when no address is set", async () => {
    delete process.env.OPS_ALERT_EMAIL;
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await (await load()).tickWatch(EIGHT);
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(String(log.mock.calls[0][0])).toContain("گیتواس");
    log.mockRestore();
  });
  it("never throws, and deletes only its own old rows", async () => {
    const w = await load();
    await w.tickWatch(EIGHT);
    expect(m.db.modelOverlay.deleteMany.mock.calls[0][0].where.kind).toBe("watch");
    m.db.modelOverlay.createMany.mockRejectedValueOnce(new Error("down"));
    expect(await w.tickWatch(EIGHT + HOUR)).toBe("failed");
    expect(await w.tickWatch(EIGHT + HOUR + 60_000)).toBe("ran");
  });
  it("sends an urgent mail at night, once per signal per day", async () => {
    const w = await load();
    const night = at("2026-12-14T02:00:10");
    // Three silent hours now, twenty messages at this time of every day before.
    m.db.conversationMessage.count.mockImplementation((async (a: { where: { createdAt: { lt: Date } } }) => (a.where.createdAt.lt.getTime() > night - 2 * HOUR ? 0 : 20)) as never);
    await w.tickWatch(night);
    await w.tickWatch(night + HOUR);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(subjects()[0]).toContain("بەپەلە");
    expect(m.rows.has("watch:alert:webhooks:2026-12-14")).toBe(true);
  });
});

describe("the emergencies on a quiet base", () => {
  it("says how long it was silent, and looks further back when three hours prove nothing", async () => {
    const w = await load();
    const now = at("2026-12-14T21:00:00");
    // Two messages an hour on every day before, none for the last twelve hours.
    m.db.conversationMessage.count.mockImplementation((async (a: { where: { createdAt: { gte: Date; lt: Date } } }) => {
      const { gte, lt } = a.where.createdAt;
      return lt.getTime() === now ? 0 : (2 * (lt.getTime() - gte.getTime())) / HOUR;
    }) as never);
    const r = await w.urgentAlerts(now);
    expect(r.map((x) => x.id)).toEqual(["webhooks"]);
    expect(r[0].text).toContain("12");
  });
  it("does not call posts lost that the clock posted on a later try", async () => {
    const w = await load();
    const row = (action: string, ws: string, min: number) => ({ action, tenantId: ws, createdAt: new Date(EIGHT - min * 60_000), metadata: { target: "IG", accountId: ws, ...(action === "app.publish" ? {} : { error: NEVER_SENT }) } });
    const tries = ["a", "b"].flatMap((ws) => [50, 48, 41].map((min) => row("app.publish_failed", ws, min)));
    let done: ReturnType<typeof row>[] = [];
    m.db.auditLog.findMany.mockImplementation((async (a: { where: { action: string | { in: string[] }; createdAt: { gte: Date; lt: Date } } }) => {
      const wanted = typeof a.where.action === "string" ? [a.where.action] : a.where.action.in;
      return [...tries, ...done].filter((r) => wanted.includes(r.action) && r.createdAt >= a.where.createdAt.gte && r.createdAt < a.where.createdAt.lt);
    }) as never);
    expect((await w.dailyReport(EIGHT)).counts.publish).toEqual({ "IG passes_by_itself": 2 });
    done = ["a", "b"].map((ws) => row("app.publish", ws, 25));
    expect((await w.dailyReport(EIGHT)).counts.publish).toEqual({});
    expect(await w.urgentAlerts(EIGHT)).toEqual([]);
  });
});

describe("the daily report", () => {
  it("compares the two days and tells counts and ids, never a word somebody wrote", async () => {
    const w = await load();
    const SECRET = "my phone is 07501234567 please help";
    const today = new Date(EIGHT - 5 * HOUR);
    m.db.auditLog.findMany.mockImplementation((async (a: { where: { action: string; createdAt: { lt?: Date } } }) =>
      a.where.action === "app.publish_failed" && a.where.createdAt.lt!.getTime() === EIGHT ? [1, 2].map(() => ({ tenantId: "ws-1", metadata: { target: "FB", error: `token expired ${SECRET}` } })) : []) as never);
    m.db.chatMessage.findMany.mockImplementation((async (a: { where: { role?: string; meta?: unknown } }) => {
      if (a.where.meta) return [];
      return a.where.role === "user" ? [1, 2, 3].map((seq) => ({ threadId: "th-1", seq, content: SECRET, createdAt: today, thread: { tenantId: "ws-1" } })) : [];
    }) as never);
    const r = await w.dailyReport(EIGHT);
    expect(r.counts).toMatchObject({ publish: { "FB reconnect": 2 }, repeat: { "th-1": 3 } });
    expect(r.counts.chat_unanswered!.chat).toBe(3);
    expect(JSON.stringify(r)).not.toContain("0750");
    expect(r.text).toContain("th-1");
  });
  it("does not blame the chat for a workspace whose allowance is used up", async () => {
    const w = await load();
    m.db.chatMessage.findMany.mockImplementation((async (a: { where: { role?: string } }) =>
      a.where.role === "user" ? [1, 2].map((seq) => ({ threadId: "th-1", seq, content: "q", createdAt: new Date(EIGHT - 5 * HOUR), thread: { tenantId: "ws-1" } })) : []) as never);
    m.remainingOf.mockResolvedValueOnce({ day: 0, month: 0 });
    expect((await w.dailyReport(EIGHT)).counts.chat_unanswered).toEqual({});
  });
  it("counts every guard name", async () => {
    const w = await load();
    m.db.chatMessage.findMany.mockImplementation((async (a: { where: { meta?: unknown; createdAt: { lt?: Date } } }) =>
      a.where.meta && a.where.createdAt.lt!.getTime() === EIGHT ? [{ threadId: "t", meta: { guard: ["claim", "link"] } }, { threadId: "t", meta: { guard: ["claim"] } }] : []) as never);
    expect((await w.dailyReport(EIGHT)).counts.guard).toEqual({ claim: 2, link: 1 });
  });
  it("compares what cannot be read back with yesterday's own report", async () => {
    const w = await load();
    m.db.store.findMany.mockResolvedValue([{ tenantId: "a" }, { tenantId: "b" }]);
    expect((await w.dailyReport(EIGHT)).text).toContain("shop paused: 2 (دوێنێ 0)");
    m.rows.set("watch:day:2026-12-13", { key: "", kind: "watch", data: { counts: { connection_ended: { "shop paused": 2 } } } });
    expect((await w.dailyReport(EIGHT)).text).not.toContain("shop paused");
  });
  it("names a check that failed and still runs the others", async () => {
    const w = await load();
    m.db.chatRun.findMany.mockRejectedValue(new Error("some row's text"));
    m.db.invoice.findMany.mockImplementation((async (a: { where: { status: unknown; createdAt?: { gte: Date } } }) =>
      a.where.createdAt?.gte.getTime() === EIGHT - 24 * HOUR ? [{ tenantId: "ws-9", product: "SHOP", createdAt: new Date(EIGHT - 3 * HOUR) }] : []) as never);
    const r = await w.dailyReport(EIGHT);
    expect(r.text).toContain("chat_run");
    expect(r.text).toContain("ws-9");
    expect(r.text).not.toContain("some row");
  });
});

describe("the watch route", () => {
  const call = async (query = "", secret = "s3cret") => {
    vi.resetModules();
    const { GET } = await import("@/app/api/cron/watch/route");
    return GET(new Request(`https://gituas.com/api/cron/watch${query}`, { headers: { authorization: `Bearer ${secret}` } }));
  };
  it("refuses a wrong secret", async () => {
    expect((await call("?dry=1", "wrong")).status).toBe(401);
    expect(m.db.auditLog.findMany).not.toHaveBeenCalled();
  });
  it("shows the report without sending or writing anything", async () => {
    const body = await (await call("?dry=1")).json();
    expect(body.text).toContain("گیتواس");
    expect(body.urgent).toEqual([]);
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(m.rows.size).toBe(0);
  });
});
