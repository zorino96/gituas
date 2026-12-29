import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory ModelOverlay table + the few tables the job touches.
const store = vi.hoisted(() => ({ rows: new Map<string, { key: string; kind: string; data: unknown; createdAt: Date }>(), audit: [] as { action: string }[], failTable: false }));
const db = vi.hoisted(() => {
  const guard = () => {
    if (store.failTable) throw new Error("relation ModelOverlay does not exist");
  };
  return {
    modelOverlay: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (guard(), store.rows.get(where.key) ?? null)),
      findFirst: vi.fn(async ({ where }: { where: { kind: string } }) => (guard(), [...store.rows.values()].filter((r) => r.kind === where.kind).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null)),
      findMany: vi.fn(async ({ where }: { where: { kind: string } }) => (guard(), [...store.rows.values()].filter((r) => r.kind === where.kind))),
      create: vi.fn(async ({ data }: { data: { key: string; kind: string; data: unknown } }) => {
        guard();
        if (store.rows.has(data.key)) throw new Error("unique");
        const row = { ...data, createdAt: new Date(Date.now()) };
        store.rows.set(data.key, row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { key: string }; data: { data: unknown } }) => {
        const row = store.rows.get(where.key)!;
        row.data = data.data;
        return row;
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { key: string }; create: { key: string; kind: string; data: unknown }; update: { data: unknown } }) => {
        guard();
        const row = store.rows.get(where.key);
        if (row) row.data = update.data;
        else store.rows.set(where.key, { ...create, createdAt: new Date(Date.now()) });
      }),
      deleteMany: vi.fn(async ({ where }: { where: { key: string } }) => (guard(), store.rows.delete(where.key))),
    },
    user: { findMany: vi.fn(async () => [{ id: "boss", email: "boss@example.test" }]) },
    membership: { findFirst: vi.fn(async () => ({ tenantId: "owner-t" })) },
    auditLog: { create: vi.fn(async ({ data }: { data: { action: string } }) => void store.audit.push(data)) },
  };
});
vi.mock("@/lib/db", () => ({ db }));
const notice = vi.hoisted(() => ({ notifyOwner: vi.fn(async () => ({ chat: true, push: true, email: true })) }));
vi.mock("@/lib/ai/newest-best/notice", () => notice);

import { GET, POST } from "@/app/api/cron/newest-best/route";
import { autoVideo } from "@/lib/ai/auto";
import { catalogModel } from "@/lib/ai/catalog";
import { getOverlay, resetOverlay } from "@/lib/ai/overlay-state";
import { approveProposal, maybeRunNewestBest, rollbackOverlay, runNewestBest } from "@/lib/ai/newest-best/run";

import { okResponse, rawList, rawModel } from "./fixtures";

const NEW = rawModel("deepseek/deepseek-v4.2-flash", { in: 0.13, out: 0.5, inputs: ["text", "image"] });
const CHEAP = rawModel("mistralai/ministral-9-nano", { in: 0.02, out: 0.05 });
const fetcher = (body: unknown = rawList([NEW, CHEAP])) => vi.fn(async () => okResponse(body)) as unknown as typeof fetch;
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-11T04:30:00Z");

beforeEach(() => {
  store.rows.clear();
  store.audit.length = 0;
  store.failTable = false;
  vi.clearAllMocks();
  resetOverlay();
  process.env.CRON_SECRET = "s3cret";
  process.env.PLATFORM_OWNER_EMAIL = "boss@example.test";
});
afterEach(() => {
  delete process.env.CRON_SECRET;
  delete process.env.PLATFORM_OWNER_EMAIL;
  vi.unstubAllGlobals();
});

describe("a run", () => {
  it("applies the safe upgrade, stores the overlay, the run and the proposals, audits, tells the owner, and the router follows at once", async () => {
    const out = await runNewestBest({ force: true, now: T0, fetcher: fetcher() });
    expect(out.status).toBe("ran");
    expect(store.rows.get("overlay")).toBeTruthy();
    expect([...store.rows.keys()].some((k) => k.startsWith("run:"))).toBe(true);
    expect([...store.rows.keys()].some((k) => k.startsWith("proposal:cheap-text:mistralai/ministral-9-nano"))).toBe(true);
    expect(store.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["newest_best.run", "newest_best.apply"]));
    expect(notice.notifyOwner).toHaveBeenCalledTimes(1);
    expect(catalogModel("deepseek/deepseek-v4.2-flash")?.free).toBe(false);
    expect(autoVideo()).toBe("deepseek/deepseek-v4.2-flash");
  });

  it("a dry run reports and changes nothing", async () => {
    const out = await runNewestBest({ dry: true, now: T0, fetcher: fetcher() });
    expect(out.status).toBe("dry");
    expect(out.status === "dry" && out.report.applied.length).toBeGreaterThan(0);
    expect(store.rows.size).toBe(0);
    expect(db.auditLog.create).not.toHaveBeenCalled();
    expect(notice.notifyOwner).not.toHaveBeenCalled();
    expect(getOverlay().models).toHaveLength(0);
  });

  it("a failed fetch, an HTTP error or an odd list changes nothing", async () => {
    for (const f of [vi.fn(async () => { throw new Error("net"); }), vi.fn(async () => new Response("x", { status: 500 })), vi.fn(async () => okResponse({ data: [{ id: "a/b" }] }))]) {
      const out = await runNewestBest({ force: true, now: T0, fetcher: f as unknown as typeof fetch });
      expect(out.status).toBe("failed");
    }
    expect(store.rows.size).toBe(0);
    expect(db.auditLog.create).not.toHaveBeenCalled();
    expect(getOverlay().models).toHaveLength(0);
  });

  it("a missing table changes nothing and does not throw", async () => {
    store.failTable = true;
    expect((await runNewestBest({ force: true, now: T0, fetcher: fetcher() })).status).toBe("failed");
    expect(await maybeRunNewestBest({ force: true, now: T0, fetcher: fetcher() })).toMatchObject({ status: "failed" });
  });
});

describe("the 14-day gate", () => {
  it("runs the first time, waits until 14 days have passed, then runs again", async () => {
    const f = fetcher();
    expect((await runNewestBest({ now: T0, fetcher: f, quiet: true })).status).toBe("ran");
    // The stored run row carries the real clock; the gate compares against the `now` it is given.
    const row = [...store.rows.values()].find((r) => r.kind === "run")!;
    row.createdAt = new Date(T0);
    const early = await runNewestBest({ now: T0 + 13 * DAY, fetcher: f, quiet: true });
    expect(early).toMatchObject({ status: "skipped", reason: "not-due" });
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1); // no second fetch while not due
    const due = await runNewestBest({ now: T0 + 14 * DAY + 1000, fetcher: f, quiet: true });
    expect(due.status).toBe("ran");
  });

  it("a daily call at the same clock time is due on day 14 even though the last row was stamped some seconds later (no drift to 15 days)", async () => {
    const f = fetcher();
    await runNewestBest({ now: T0, fetcher: f, quiet: true });
    const row = [...store.rows.values()].find((r) => r.kind === "run")!;
    row.createdAt = new Date(T0 + 45_000); // the billing call reached the job 45 s into its minute
    expect((await runNewestBest({ now: T0 + 14 * DAY, fetcher: f, quiet: true })).status).toBe("ran");
    row.createdAt = new Date(T0 + 45_000);
    expect(await runNewestBest({ now: T0 + 13 * DAY, fetcher: f, quiet: true })).toMatchObject({ status: "skipped", reason: "not-due" });
  });

  it("two scheduled runs on the same day: the second finds the claim and skips", async () => {
    const f = fetcher();
    await runNewestBest({ now: T0, fetcher: f, quiet: true });
    for (const r of store.rows.values()) if (r.kind === "run") r.createdAt = new Date(T0 - 20 * DAY); // pretend the gate would let it through
    expect(await runNewestBest({ now: T0 + 1000, fetcher: f, quiet: true })).toMatchObject({ status: "skipped", reason: "already-ran" });
  });
});

describe("approve and rollback", () => {
  it("approving a proposal puts the model in the catalog and its role in place; rolling back returns to the static catalog", async () => {
    await runNewestBest({ force: true, now: T0, fetcher: fetcher(), quiet: true });
    const id = "cheap-text:mistralai/ministral-9-nano";
    expect(catalogModel("mistralai/ministral-9-nano")).toBeNull();
    expect(await approveProposal(id, T0 + 1000)).toEqual({ ok: true, applied: id });
    expect(catalogModel("mistralai/ministral-9-nano")).toMatchObject({ free: false, minPlan: "FREE" });
    expect(getOverlay().roles.cheap?.[0]).toBe("mistralai/ministral-9-nano");
    expect(await approveProposal(id, T0 + 2000)).toEqual({ ok: false, error: "not-open" });
    expect(await approveProposal("nope:x/y")).toEqual({ ok: false, error: "unknown" });

    expect(await rollbackOverlay()).toBe(true);
    expect(store.rows.has("overlay")).toBe(false);
    expect(catalogModel("mistralai/ministral-9-nano")).toBeNull();
    expect(catalogModel("deepseek/deepseek-v4.2-flash")).toBeNull();
    expect(autoVideo()).toBe("deepseek/deepseek-v4.1-flash");
    expect(store.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["newest_best.approve", "newest_best.rollback"]));
  });

  it("a stale proposal cannot be approved", async () => {
    await runNewestBest({ force: true, now: T0, fetcher: fetcher(), quiet: true });
    expect(await approveProposal("cheap-text:mistralai/ministral-9-nano", T0 + 90 * DAY)).toEqual({ ok: false, error: "stale" });
  });

  it("a proposal the owner declined is not offered again", async () => {
    const f = fetcher();
    await runNewestBest({ force: true, now: T0, fetcher: f, quiet: true });
    const row = store.rows.get("proposal:cheap-text:mistralai/ministral-9-nano")!;
    (row.data as { status: string }).status = "rejected";
    const again = await runNewestBest({ force: true, now: T0 + DAY, fetcher: f, quiet: true });
    expect(again.status === "ran" && again.report.proposals.some((p) => p.id === "cheap-text:mistralai/ministral-9-nano")).toBe(false);
  });
});

describe("review guards", () => {
  it("after a rollback the next run does not put the same upgrade back", async () => {
    await runNewestBest({ force: true, now: T0, fetcher: fetcher(), quiet: true });
    expect(autoVideo()).toBe("deepseek/deepseek-v4.2-flash");
    expect(await rollbackOverlay()).toBe(true);
    await runNewestBest({ force: true, now: T0 + 20 * DAY, fetcher: fetcher(), quiet: true });
    expect(store.rows.has("overlay")).toBe(false);
    expect(autoVideo()).toBe("deepseek/deepseek-v4.1-flash");
  });

  it("when the overlay cannot be stored the claim is given back and nobody is told of changes that did not happen", async () => {
    db.modelOverlay.upsert.mockImplementationOnce(async () => {
      throw new Error("disk full");
    });
    const out = await runNewestBest({ force: true, now: T0, fetcher: fetcher() });
    expect(out.status).toBe("failed");
    expect([...store.rows.keys()].some((k) => k.startsWith("run:"))).toBe(false);
    expect(store.audit.map((a) => a.action)).not.toContain("newest_best.apply");
    expect(notice.notifyOwner).not.toHaveBeenCalled();
  });
});

describe("the owner route", () => {
  const req = (method: string, query = "", body?: unknown, secret: string | null = "s3cret") =>
    new Request(`https://gituas.com/api/cron/newest-best${query}`, { method, headers: { ...(secret ? { authorization: `Bearer ${secret}` } : {}), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

  it("refuses everything without the cron secret", async () => {
    expect((await GET(req("GET", "", undefined, null))).status).toBe(401);
    expect((await GET(req("GET", "?force=1", undefined, "wrong"))).status).toBe(401);
    expect((await POST(req("POST", "", { rollback: true }, null))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await POST(req("POST", "", { rollback: true }))).status).toBe(401);
    expect(db.modelOverlay.deleteMany).not.toHaveBeenCalled();
  });

  it("?dry=1 reports, POST approve and rollback work, a bad body is a 400", async () => {
    vi.stubGlobal("fetch", fetcher());
    const dry = await (await GET(req("GET", "?dry=1"))).json();
    expect(dry.status).toBe("dry");
    expect(store.rows.size).toBe(0);
    const forced = await (await GET(req("GET", "?force=1"))).json();
    expect(forced.status).toBe("ran");
    const ok = await (await POST(req("POST", "", { approve: "cheap-text:mistralai/ministral-9-nano" }))).json();
    expect(ok.ok).toBe(true);
    expect(await (await POST(req("POST", "", { rollback: true }))).json()).toEqual({ ok: true });
    expect((await POST(req("POST", "", { nonsense: 1 }))).status).toBe(400);
  });
});
