import { beforeEach, describe, expect, it, vi } from "vitest";

// A small in-memory database: only what the Free trial (ML-4) reads and writes, with the same where / data shapes.
type Row = Record<string, unknown>;
const st = vi.hoisted(() => ({
  tenants: new Map<string, Row>(),
  trials: new Map<string, Row>(),
  ledger: [] as Row[],
  orders: [] as Row[],
  stores: [] as Row[],
  usage: new Map<string, number>(),
  broken: false,
}));

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (k === "OR") return (cond as Row[]).some((w) => matches(row, w));
    const v = row[k];
    if (cond === null) return v === null || v === undefined;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as Row;
      if ("not" in c) return c.not === null ? v !== null && v !== undefined : v !== c.not;
      if ("lt" in c) return (v as number) < (c.lt as number);
      if ("gt" in c) return (v as number) > (c.gt as number);
      if ("gte" in c) return (v as Date) >= (c.gte as Date);
      if ("in" in c) return (c.in as unknown[]).includes(v);
    }
    return v === cond;
  });
}
function apply(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && !(v instanceof Date) && "increment" in (v as Row)) row[k] = ((row[k] as number) ?? 0) + ((v as Row).increment as number);
    else if (v && typeof v === "object" && !(v instanceof Date) && "decrement" in (v as Row)) row[k] = ((row[k] as number) ?? 0) - ((v as Row).decrement as number);
    else row[k] = v;
  }
}
const guard = () => {
  if (st.broken) throw new Error("relation does not exist");
};

vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (st.tenants.has(where.id) ? { ...st.tenants.get(where.id)! } : null)) },
    tenantTrial: {
      findUnique: vi.fn(async ({ where }: { where: { tenantId: string } }) => {
        guard();
        const r = st.trials.get(where.tenantId);
        return r ? { ...r } : null;
      }),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        guard();
        for (const d of data) if (!st.trials.has(d.tenantId as string)) st.trials.set(d.tenantId as string, { legacy: false, startedAt: null, deniedAt: null, endedAt: null, endedBy: null, replies: 0, aiMicro: 0, ...d });
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        guard();
        let n = 0;
        for (const r of st.trials.values()) if (matches(r, where)) (apply(r, data), n++);
        return { count: n };
      }),
    },
    platformAccountLedger: {
      createMany: vi.fn(async ({ data }: { data: Row[] }) => {
        guard();
        for (const d of data) if (!st.ledger.some((l) => l.platform === d.platform && l.externalId === d.externalId)) st.ledger.push({ trialClaimedByTenantId: null, ...d });
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        guard();
        let n = 0;
        for (const r of st.ledger) if (matches(r, where)) (apply(r, data), n++);
        return { count: n };
      }),
    },
    order: { count: vi.fn(async ({ where }: { where: Row }) => st.orders.filter((o) => matches(o, where)).length) },
    store: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => st.stores.find((s) => s.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: { where: { tenantId: string } }) => st.stores.filter((s) => s.tenantId === where.tenantId)),
    },
    usage: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string; month: string; metric: { in: string[] } } }) =>
        where.metric.in.filter((m) => st.usage.has(`${where.tenantId}|${where.month}|${m}`)).map((metric) => ({ metric, count: st.usage.get(`${where.tenantId}|${where.month}|${metric}`)! })),
      ),
      upsert: vi.fn(async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
        const w = where.tenantId_month_metric;
        const k = `${w.tenantId}|${w.month}|${w.metric}`;
        st.usage.set(k, st.usage.has(k) ? st.usage.get(k)! + update.count.increment : create.count);
      }),
    },
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
      const t = st.tenants.get("new1") ?? [...st.tenants.values()][0];
      const q = strings.join("?");
      if (q.includes('"aiStarterGrantedAt" IS NULL')) {
        const id = v[1] as string;
        const row = st.tenants.get(id)!;
        if (row.aiStarterGrantedAt) return 0;
        row.aiStarterGrantedAt = new Date();
        row.aiCreditUsd = ((row.aiCreditUsd as number) ?? 0) + (v[0] as number);
        return 1;
      }
      void t;
      return 1;
    }),
  },
}));

import { creditOf } from "@/lib/ai/credit";
import { chooseTier, recordSpend } from "@/lib/ai/meter";
import { claimTrial, releaseTrialReply, reserveTrialReply, trialOf, trialPhase } from "@/lib/billing/free-trial";
import { STARTER_CREDIT_USD } from "@/lib/billing/prices";
import { TRIAL, TRIAL_AI_CEILING_MICRO } from "@/lib/billing/trial-limits";
import { monthKey } from "@/lib/billing/limits";
import { smartGate } from "@/lib/shop/smart-gate";

const DAY = 86_400_000;
const tenant = (id: string, over: Row = {}) => st.tenants.set(id, { id, kind: "MERCHANT", unlimited: false, aiStarterGrantedAt: null, aiCreditUsd: null, gituasPlan: null, gituasPaidUntil: null, ...over });
const store = (tenantId: string, plan = "FREE", over: Row = {}) => {
  const s = { id: `s-${tenantId}`, tenantId, plan, planPaidUntil: null, fbPageId: null, igUserId: null, waPhoneNumberId: null, ...over };
  st.stores.push(s);
  return s as { id: string; tenantId: string; plan: string };
};
const fb = (externalId: string) => [{ platform: "FB_PAGE" as const, externalId }];
const ig = (externalId: string) => [{ platform: "IG_USER" as const, externalId }];
const wa = (externalId: string) => [{ platform: "WA_NUMBER" as const, externalId }];
const order = (tenantId: string, source = "DM", createdAt = new Date()) => st.orders.push({ tenantId, source, createdAt });

beforeEach(() => {
  st.tenants.clear();
  st.trials.clear();
  st.ledger.length = 0;
  st.orders.length = 0;
  st.stores.length = 0;
  st.usage.clear();
  st.broken = false;
});

describe("starting the trial", () => {
  it("a new Free workspace gets it when its first account is connected", async () => {
    tenant("new1");
    expect(await trialOf("new1")).toEqual({ kind: "none", reason: "waiting" });
    expect(await claimTrial("new1", fb("PAGE1"))).toBe("claimed");
    expect(await trialOf("new1")).toEqual({ kind: "active", orders: 0, replies: 0 });
    // Connecting again, or a second account, never starts a second trial or moves the start.
    const startedAt = st.trials.get("new1")!.startedAt;
    expect(await claimTrial("new1", fb("PAGE1"))).toBe("kept");
    expect(await claimTrial("new1", ig("IG1"))).toBe("kept");
    expect(st.trials.get("new1")!.startedAt).toBe(startedAt);
  });

  it("two connects at once start it once", async () => {
    tenant("new1");
    const r = await Promise.all([claimTrial("new1", fb("P")), claimTrial("new1", fb("P")), claimTrial("new1", ig("I"))]);
    expect(r.filter((x) => x === "claimed")).toHaveLength(1);
  });

  it("reconnecting the same Page, Instagram account or WhatsApp number in a new workspace gets no second trial", async () => {
    for (const [make, id] of [[fb, "PAGE1"], [ig, "IG1"], [wa, "WA1"]] as const) {
      tenant("a");
      tenant("b");
      expect(await claimTrial("a", make(id))).toBe("claimed");
      // The first workspace disconnects (nothing is deleted from the ledger) and the account is connected to another one.
      expect(await claimTrial("b", make(id))).toBe("denied");
      expect(await trialOf("b")).toEqual({ kind: "none", reason: "denied" });
      // Denied stays denied, even when a fresh account is connected afterwards.
      expect(await claimTrial("b", make(`${id}-other`))).toBe("denied");
      st.tenants.clear();
      st.trials.clear();
      st.ledger.length = 0;
    }
  });

  it("a workspace that reconnects its own account keeps its trial", async () => {
    tenant("a");
    await claimTrial("a", fb("P"));
    expect(await claimTrial("a", fb("P"))).toBe("kept");
    expect(await trialOf("a")).toMatchObject({ kind: "active" });
  });

  it("an account an existing (legacy) workspace holds cannot start a trial elsewhere", async () => {
    tenant("old", { aiStarterGrantedAt: new Date() });
    tenant("new1");
    // The backfill of the SQL claims the legacy workspace's accounts for it.
    st.ledger.push({ platform: "FB_PAGE", externalId: "OLDPAGE", firstTenantId: "old", trialClaimedByTenantId: "old" });
    expect(await claimTrial("new1", fb("OLDPAGE"))).toBe("denied");
    expect(await smartGate({ id: "s", tenantId: "new1", plan: "FREE" })).toMatchObject({ kind: "blocked" });
  });

  it("a newsroom and a test account never get a trial", async () => {
    tenant("news", { kind: "NEWS" });
    tenant("test", { unlimited: true });
    expect(await claimTrial("news", fb("P"))).toBe("off");
    expect(await claimTrial("test", fb("Q"))).toBe("off");
    expect(await trialOf("news")).toEqual({ kind: "off" });
    expect(await trialOf("test")).toEqual({ kind: "off" });
  });
});

describe("existing users are unchanged", () => {
  it("a workspace with a legacy row, or one that already had its starter, is legacy", async () => {
    tenant("old1");
    st.trials.set("old1", { legacy: true, startedAt: null, deniedAt: null, endedAt: null, endedBy: null, replies: 0, aiMicro: 0 });
    tenant("old2", { aiStarterGrantedAt: new Date() });
    expect(await trialOf("old1")).toEqual({ kind: "legacy" });
    expect(await trialOf("old2")).toEqual({ kind: "legacy" });
    // Connecting an account never turns a legacy workspace into a trial one.
    expect(await claimTrial("old2", fb("P"))).toBe("legacy");
    expect(await trialOf("old2")).toEqual({ kind: "legacy" });
  });

  it("they keep the one-time starter credit; a new workspace is not given it", async () => {
    tenant("old1");
    st.trials.set("old1", { legacy: true, startedAt: null, deniedAt: null, endedAt: null, endedBy: null, replies: 0, aiMicro: 0 });
    expect(await creditOf("old1")).toBeCloseTo(STARTER_CREDIT_USD);
    tenant("new1");
    await claimTrial("new1", fb("P"));
    expect(await creditOf("new1")).toBe(0);
    expect(st.tenants.get("new1")!.aiStarterGrantedAt).toBeNull();
  });

  it("their AI replies keep the old rule (the plan's monthly count)", async () => {
    tenant("old1");
    st.trials.set("old1", { legacy: true, startedAt: null, deniedAt: null, endedAt: null, endedBy: null, replies: 0, aiMicro: 0 });
    const s = store("old1");
    expect(await smartGate(s)).toMatchObject({ kind: "old" });
  });

  it("when the tables are not there yet, everything reads as before (starter credit and old limits)", async () => {
    st.broken = true;
    tenant("new1");
    store("new1");
    expect(await trialOf("new1")).toEqual({ kind: "off" });
    expect(await claimTrial("new1", fb("P"))).toBe("off");
    expect(await creditOf("new1")).toBeCloseTo(STARTER_CREDIT_USD);
    expect(await smartGate({ id: "s-new1", tenantId: "new1", plan: "FREE" })).toMatchObject({ kind: "old" });
  });
});

describe("the counters", () => {
  it("stops at 15 orders: the 16th is not counted and the trial is over", async () => {
    tenant("new1");
    await claimTrial("new1", fb("P"));
    for (let i = 0; i < 14; i++) order("new1", i % 2 ? "DM" : "COMMENT");
    expect(await trialOf("new1")).toMatchObject({ kind: "active", orders: 14 });
    order("new1");
    expect(await trialOf("new1")).toMatchObject({ kind: "used", orders: 15, by: "orders" });
    order("new1");
    order("new1");
    expect(await trialOf("new1")).toMatchObject({ kind: "used", orders: TRIAL.orders, by: "orders" });
    expect(st.trials.get("new1")!.endedBy).toBe("orders");
    // No more replies can be taken once it is over.
    expect(await reserveTrialReply("new1")).toBe(false);
  });

  it("orders typed in by hand, or opened before the trial began, are not counted", async () => {
    tenant("new1");
    await claimTrial("new1", fb("P"));
    const before = new Date((st.trials.get("new1")!.startedAt as Date).getTime() - DAY);
    for (let i = 0; i < 20; i++) order("new1", "MANUAL");
    for (let i = 0; i < 20; i++) order("new1", "DM", before);
    order("other", "DM");
    expect(await trialOf("new1")).toEqual({ kind: "active", orders: 0, replies: 0 });
  });

  it("stops at 300 AI replies, even when many arrive at once", async () => {
    tenant("new1");
    await claimTrial("new1", fb("P"));
    const got = await Promise.all(Array.from({ length: TRIAL.replies + 25 }, () => reserveTrialReply("new1")));
    expect(got.filter(Boolean)).toHaveLength(TRIAL.replies);
    expect(await trialOf("new1")).toMatchObject({ kind: "used", replies: TRIAL.replies, by: "replies" });
    expect(await reserveTrialReply("new1")).toBe(false);
    expect(st.trials.get("new1")!.replies).toBe(TRIAL.replies);
  });

  it("a reply that was not sent is given back", async () => {
    tenant("new1");
    await claimTrial("new1", fb("P"));
    for (let i = 0; i < TRIAL.replies; i++) await reserveTrialReply("new1");
    expect(await trialOf("new1")).toMatchObject({ kind: "used" });
    await releaseTrialReply("new1");
    expect(await trialOf("new1")).toMatchObject({ kind: "active", replies: TRIAL.replies - 1 });
    expect(await reserveTrialReply("new1")).toBe(true);
  });

  it("the phase is pure: no start, no trial", () => {
    const base = { legacy: false, startedAt: null, deniedAt: null, endedAt: null, endedBy: null, replies: 0 };
    expect(trialPhase(base, 99)).toEqual({ kind: "none", reason: "waiting" });
    expect(trialPhase({ ...base, deniedAt: new Date() }, 0)).toEqual({ kind: "none", reason: "denied" });
    expect(trialPhase({ ...base, startedAt: new Date(), replies: 299 }, 14)).toEqual({ kind: "active", orders: 14, replies: 299 });
  });
});

describe("the trial's own AI fence", () => {
  it("lets Haiku answer until the fence is spent, without touching the monthly allowance", async () => {
    tenant("new1");
    await claimTrial("new1", fb("P"));
    store("new1");
    const meter = { scope: "new1", trial: true };
    expect(await chooseTier(meter, "opus")).toBe("haiku");
    // A call far past the Free plan's $0.08 a month still passes: the trial has its own fence.
    await recordSpend(meter, "haiku", 300_000, 60_000);
    expect(st.trials.get("new1")!.aiMicro).toBeGreaterThan(80_000);
    expect(st.usage.size).toBe(0);
    expect(await chooseTier(meter, "haiku")).toBe("haiku");
    st.trials.get("new1")!.aiMicro = TRIAL_AI_CEILING_MICRO;
    expect(await chooseTier(meter, "haiku")).toBeNull();
  });
});

describe("what stays open after it ends", () => {
  const finish = async (id: string) => {
    tenant(id);
    await claimTrial(id, fb(`P-${id}`));
    for (let i = 0; i < TRIAL.orders; i++) order(id);
    return store(id);
  };

  it("only AI auto-replies stop: the gate says blocked, and the plan's other limits are untouched", async () => {
    const s = await finish("new1");
    expect(await trialOf("new1")).toMatchObject({ kind: "used" });
    expect(await smartGate(s)).toMatchObject({ kind: "blocked" });
    // The monthly allowance of the Free plan (captions, analyses ...) is not tied to the trial: an ordinary call still passes.
    expect(await chooseTier({ scope: "new1" }, "haiku")).toBe("haiku");
  });

  it("a top-up balance turns AI replies back on, paid from the balance", async () => {
    const s = await finish("new1");
    st.tenants.get("new1")!.aiCreditUsd = 2;
    expect(await smartGate(s)).toMatchObject({ kind: "credit" });
  });

  it("a paid plan is never blocked, even after the trial is used", async () => {
    await finish("new1");
    const paid = store("new1", "MERCHANT", { id: "paid-store" });
    expect(await smartGate(paid)).toMatchObject({ kind: "old" });
    const pro = store("new1", "PRO", { id: "pro-store" });
    expect(await smartGate(pro)).toMatchObject({ kind: "old" });
  });

  it("a workspace that pays for one shop keeps the old rules for its other, free shop", async () => {
    const free = await finish("new1");
    store("new1", "PRO", { id: "pro-store" });
    expect(await smartGate(free)).toMatchObject({ kind: "old" });
  });

  it("a paid Gituas AI plan is never blocked either", async () => {
    const s = await finish("new1");
    st.tenants.get("new1")!.gituasPlan = "BASIC";
    st.tenants.get("new1")!.gituasPaidUntil = new Date(Date.now() + DAY);
    expect(await smartGate(s)).toMatchObject({ kind: "old" });
    // ... and when the plan lapses the shop is back to the trial's end.
    st.tenants.get("new1")!.gituasPaidUntil = new Date(Date.now() - DAY);
    expect(await smartGate(s)).toMatchObject({ kind: "blocked" });
  });

  it("while the trial runs a Free shop's reply is a trial reply", async () => {
    tenant("new1");
    await claimTrial("new1", fb("P"));
    const s = store("new1");
    expect(await smartGate(s)).toMatchObject({ kind: "trial", state: { kind: "active" } });
  });

  it("a new workspace whose claim failed is retried on its first buyer", async () => {
    tenant("new1");
    const s = store("new1", "FREE", { fbPageId: "PAGE9" });
    expect(await trialOf("new1")).toMatchObject({ kind: "none", reason: "waiting" });
    expect(await smartGate(s)).toMatchObject({ kind: "trial" });
  });
});
