import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The notice that a shop's AI is nearly used up or used up (src/lib/billing/ai-room.ts): the levels, who is told, once per level
// and purchase, and that a fault only ever means silence.

type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  emailEnabled: true,
  sendOk: true,
  tenant: null as Row | null,
  tenants: [] as { id: string }[],
  email: "owner@example.com" as string | null,
  lang: "en" as string | null,
  budget: { aiUsd: 4, spent: { total: 0, opus: 0 }, period: null as null | { key: string; start: Date; end: Date } },
  balance: 0,
  trial: { kind: "legacy" } as Row,
  shortage: {} as Record<string, string | null>,
  invoice: null as { id: string } | null,
  aiPlanBought: null as string | null,
  now: new Date(0),
  answers: 0,
  reminders: [] as Row[],
  sent: [] as { to: string; subject: string; text: string; html: string }[],
}));

vi.mock("@/lib/db", () => ({
  db: {
    tenant: {
      findUnique: vi.fn(async ({ select }: { select: Row }) => (select.owner ? { owner: { email: m.email } } : m.tenant)),
      findMany: vi.fn(async () => m.tenants),
    },
    tenantUiLang: { findUnique: vi.fn(async () => (m.lang ? { lang: m.lang } : null)) },
    invoice: {
      findFirst: vi.fn(async ({ where }: { where: { product: unknown } }) => (where.product === "AI" ? (m.aiPlanBought ? { plan: m.aiPlanBought } : null) : m.invoice)),
    },
    store: { findMany: vi.fn(async () => [{ id: "s1" }]) },
    outboxJob: { groupBy: vi.fn(async () => Array.from({ length: m.answers }, (_, n) => ({ messageId: `msg${n}` }))) },
    renewalReminder: {
      findMany: vi.fn(async ({ where }: { where: Row & { kind: { in: string[] } } }) =>
        m.reminders
          .filter((r) => r.tenantId === where.tenantId && r.refId === where.refId && (r.periodEnd as Date).getTime() === (where.periodEnd as Date).getTime() && where.kind.in.includes(r.kind as string))
          .map((r) => ({ ...r })),
      ),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; channel: string }; data: Row }) => {
        const found = m.reminders.filter((r) => r.id === where.id && r.channel === where.channel);
        found.forEach((r) => Object.assign(r, data));
        return { count: found.length };
      }),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const same = (r: Row) => ["tenantId", "kind", "product", "refId"].every((k) => r[k] === data[k]) && (r.periodEnd as Date).getTime() === (data.periodEnd as Date).getTime();
        if (m.reminders.some(same)) throw Object.assign(new Error("unique"), { code: "P2002" });
        const row = { ...data, id: `r${m.reminders.length + 1}`, channel: "pending", createdAt: m.now };
        m.reminders.push(row);
        return { id: row.id };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        Object.assign(m.reminders.find((r) => r.id === where.id)!, data);
      }),
    },
  },
}));
vi.mock("@/lib/ai/meter", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/meter")>()), budgetOf: vi.fn(async () => m.budget) }));
vi.mock("@/lib/ai/credit", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/credit")>()), creditOf: vi.fn(async () => m.balance) }));
vi.mock("@/lib/billing/free-trial", async (orig) => ({ ...(await orig<typeof import("@/lib/billing/free-trial")>()), trialOf: vi.fn(async () => m.trial) }));
vi.mock("@/lib/shop/smart-room", () => ({ smartShortage: vi.fn(async (s: { id: string }) => m.shortage[s.id] ?? null) }));
vi.mock("@/lib/mailer", async (orig) => ({
  ...(await orig<typeof import("@/lib/mailer")>()),
  get emailEnabled() {
    return m.emailEnabled;
  },
  sendEmail: vi.fn(async (msg: { to: string; subject: string; text: string; html: string }) => {
    m.sent.push(msg);
    return { ok: m.sendOk };
  }),
}));

import { budgetOf } from "@/lib/ai/meter";
import { aiRoomKey, aiRoomOf, noteAiRoom, roomLevel, roomNotice, sweepAiRoom, tellAiRoom, type AiRoom } from "@/lib/billing/ai-room";
import { addDismissed, parseDismissed } from "@/lib/billing/renew-dismiss";
import { smartShortage } from "@/lib/shop/smart-room";
import { db } from "@/lib/db";

const NOW = new Date("2026-12-25T09:00:00Z");
const DAY = 86_400_000;
const END = new Date("2027-01-10T09:00:00Z");

const store = (over: Row = {}): Row => ({ id: "s1", tenantId: "t1", automationEnabled: true, aiReplies: true, plan: "FREE", planPaidUntil: null, ...over });
const tenant = (over: Row = {}): Row => ({ kind: "MERCHANT", unlimited: false, gituasPlan: null, gituasPaidUntil: null, aiCreditUsd: 0, stores: [store()], ...over });
const paid = (over: Row = {}): Row => tenant({ gituasPlan: "BASIC", gituasPaidUntil: END, ...over });
const spent = (total: number, aiUsd = 4) => ({ aiUsd, spent: { total, opus: 0 }, period: { key: "p", start: new Date(NOW.getTime() - DAY), end: END } });
const freeSpent = (total: number) => ({ aiUsd: 0.08, spent: { total, opus: 0 }, period: null });

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.AI_NOTICES;
  Object.assign(m, {
    emailEnabled: true,
    sendOk: true,
    tenant: paid(),
    tenants: [],
    email: "owner@example.com",
    lang: "en",
    budget: spent(0),
    balance: 0,
    trial: { kind: "legacy" },
    shortage: {},
    invoice: { id: "inv1" },
    aiPlanBought: null,
    now: NOW,
    answers: 0,
    reminders: [],
    sent: [],
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.AI_NOTICES;
  vi.useRealTimers();
});

describe("roomLevel", () => {
  const paidLine = { aiUsd: 4, balanceUsd: 0, giftUsd: 0, optional: true }; // line 2,800,000 micro

  it("optional work: low under 20 % of its 70 % share, out when the share is used and there is no balance", () => {
    expect(roomLevel({ ...paidLine, spentMicro: 0 })).toBe("ok");
    expect(roomLevel({ ...paidLine, spentMicro: 2_240_000 })).toBe("ok"); // exactly 20 % left
    expect(roomLevel({ ...paidLine, spentMicro: 2_240_001 })).toBe("low");
    expect(roomLevel({ ...paidLine, spentMicro: 2_799_999 })).toBe("low");
    expect(roomLevel({ ...paidLine, spentMicro: 2_800_000 })).toBe("out");
    expect(roomLevel({ ...paidLine, spentMicro: 4_000_000 })).toBe("out");
  });

  it("the balance counts for what it can still buy at cost plus the margin", () => {
    expect(roomLevel({ ...paidLine, spentMicro: 2_800_000, balanceUsd: 1.3 })).toBe("ok"); // buys 1.00
    expect(roomLevel({ ...paidLine, spentMicro: 2_800_000, balanceUsd: 0.65 })).toBe("low"); // buys 0.50 of the 0.56
    expect(roomLevel({ ...paidLine, spentMicro: 2_800_000, balanceUsd: 0.0001 })).toBe("low");
  });

  it("when the AI only reads messages the whole allowance is the line", () => {
    const read = { ...paidLine, optional: false };
    expect(roomLevel({ ...read, spentMicro: 2_800_000 })).toBe("ok");
    expect(roomLevel({ ...read, spentMicro: 3_200_001 })).toBe("low");
    expect(roomLevel({ ...read, spentMicro: 4_000_000 })).toBe("out");
  });

  it("a zero allowance: out without a balance; the free gift is part of what there was", () => {
    const zero = { aiUsd: 0, spentMicro: 0, optional: true };
    expect(roomLevel({ ...zero, balanceUsd: 0, giftUsd: 0.14 })).toBe("out");
    expect(roomLevel({ ...zero, balanceUsd: 0.182, giftUsd: 0.14 })).toBe("ok"); // the whole gift
    expect(roomLevel({ ...zero, balanceUsd: 0.013, giftUsd: 0.14 })).toBe("low"); // 0.01 of 0.14
    expect(roomLevel({ ...zero, balanceUsd: 0.01, giftUsd: 0 })).toBe("ok");
  });
});

describe("aiRoomOf: each kind of workspace", () => {
  it("nobody to tell: not a shop workspace, a test account, or neither an automation nor a paid plan, after one query only", async () => {
    for (const t of [
      null,
      tenant({ kind: "CREATOR" }),
      tenant({ unlimited: true }),
      paid({ stores: [store({ plan: "UNLIMITED" })] }),
      tenant({ stores: [store({ automationEnabled: false })] }),
      tenant({ stores: [] }),
    ]) {
      m.tenant = t;
      expect(await aiRoomOf("t1", NOW)).toBeNull();
    }
    expect(budgetOf).not.toHaveBeenCalled();
  });

  it("a paid plan: its level, its plan and its period, even with no shop automation", async () => {
    m.tenant = paid({ stores: [] });
    m.budget = spent(2_800_000);
    expect(await aiRoomOf("t1", NOW)).toEqual({ level: "out", plan: "BASIC", periodEnd: END, optional: true, free: false, refId: "inv1" });
  });

  it("a lapsed plan is not a paid plan", async () => {
    m.tenant = paid({ gituasPaidUntil: new Date(NOW.getTime() - DAY) });
    m.budget = freeSpent(0);
    m.balance = 1;
    expect((await aiRoomOf("t1", NOW))?.plan).toBeNull();
  });

  it("Free with AI replies on is optional; with them off the AI only reads and the line is the whole allowance", async () => {
    m.invoice = null;
    m.budget = freeSpent(60_000); // past 70 % of 0.08, under all of it
    m.tenant = tenant();
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ level: "out", optional: true, free: true, refId: "free" });
    m.tenant = tenant({ stores: [store({ aiReplies: false })] });
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ level: "low", optional: false, free: true });
  });

  it("an older shop plan or bought credit is not called the free AI", async () => {
    m.budget = freeSpent(80_000);
    m.invoice = null;
    m.tenant = tenant({ stores: [store({ plan: "MERCHANT", planPaidUntil: END })] });
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ level: "out", plan: null, free: false, refId: "free" });
    m.tenant = tenant();
    m.invoice = { id: "pack1" };
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ level: "out", free: false, refId: "pack1" });
  });

  it("a running Free trial is ok, whatever the allowance says", async () => {
    m.tenant = tenant();
    m.budget = freeSpent(80_000);
    m.trial = { kind: "active", orders: 1, replies: 1 };
    expect((await aiRoomOf("t1", NOW))?.level).toBe("ok");
  });

  it("out also when every shop that answers has a shortage, not when one of them can still answer", async () => {
    m.tenant = tenant({ stores: [store(), store({ id: "s2" }), store({ id: "s3", aiReplies: false })] });
    m.budget = freeSpent(0);
    m.shortage = { s1: "trial_over" };
    expect((await aiRoomOf("t1", NOW))?.level).toBe("ok");
    m.shortage = { s1: "trial_over", s2: "count" };
    expect((await aiRoomOf("t1", NOW))?.level).toBe("out");
    expect(vi.mocked(smartShortage).mock.calls.map((c) => c[0].id)).not.toContain("s3");
  });

  it("a plan whose own dollars are not in the budget was not read: nothing is said", async () => {
    // What budgetOf gives when only the read of the plan failed: the shop's free cents against the period's spend.
    m.budget = spent(200_000, 0.08);
    expect(await aiRoomOf("t1", NOW)).toBeNull();
    expect(await tellAiRoom("t1", NOW)).toBe("quiet");
    expect(m.reminders).toHaveLength(0);
    m.budget = spent(200_000);
    expect((await aiRoomOf("t1", NOW))?.level).toBe("ok");
    m.tenant = paid({ gituasPlan: "PRO" });
    m.budget = spent(200_000, 4);
    expect(await aiRoomOf("t1", NOW)).toBeNull();
  });

  it("without a plan in force the AI plan it had last is offered, when that one is still for sale", async () => {
    m.tenant = tenant();
    m.budget = freeSpent(80_000);
    const offered = async () => (await aiRoomOf("t1", NOW))?.offer;
    expect(await offered()).toBeUndefined();
    m.aiPlanBought = "PRO";
    expect(await offered()).toBe("PRO");
    expect(vi.mocked(db.invoice.findFirst).mock.calls.at(-1)![0]).toMatchObject({ where: { tenantId: "t1", status: "PAID", env: "live", product: "AI" }, orderBy: { paidAt: "desc" } });
    m.aiPlanBought = "MAX";
    vi.stubEnv("MAX_PLAN_ENABLED", "0");
    expect(await offered()).toBeUndefined();
    vi.stubEnv("MAX_PLAN_ENABLED", "1");
    vi.stubEnv("AI_OPUS_ENABLED", "1");
    expect(await offered()).toBe("MAX");
  });

  it("says it is the monthly count only when that is what stops every shop that answers", async () => {
    m.tenant = tenant({ stores: [store(), store({ id: "s2" })] });
    m.budget = freeSpent(0);
    m.shortage = { s1: "count", s2: "count" };
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ level: "out", count: true });
    m.shortage = { s1: "count", s2: "trial_over" };
    expect((await aiRoomOf("t1", NOW))?.count).toBeUndefined();
    m.budget = freeSpent(80_000); // the money is used up too: the general words
    m.shortage = { s1: "count", s2: "count" };
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ level: "out" });
    expect((await aiRoomOf("t1", NOW))?.count).toBeUndefined();
  });

  it("a plan next to an older shop plan is marked: renewing opens no new allowance now", async () => {
    m.budget = spent(2_800_000);
    expect((await aiRoomOf("t1", NOW))?.calendar).toBeUndefined();
    m.tenant = paid({ stores: [store({ plan: "MERCHANT", planPaidUntil: END })] });
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ plan: "BASIC", calendar: true, free: false });
    m.tenant = paid({ stores: [store({ plan: "MERCHANT", planPaidUntil: new Date(NOW.getTime() - DAY) })] });
    expect((await aiRoomOf("t1", NOW))?.calendar).toBeUndefined();
  });

  it("a plan given by hand for longer than a payment buys offers no renewal: the confirm page would refuse it", async () => {
    m.budget = spent(2_800_000);
    m.tenant = paid({ gituasPaidUntil: new Date(NOW.getTime() + 90 * DAY) });
    expect(await aiRoomOf("t1", NOW)).toMatchObject({ plan: "BASIC", calendar: true });
    m.tenant = paid({ gituasPaidUntil: new Date(NOW.getTime() + 30 * DAY) });
    expect((await aiRoomOf("t1", NOW))?.calendar).toBeUndefined();
  });

  it("the balance of the row read first keeps a failing credit read from saying used up", async () => {
    m.tenant = paid({ aiCreditUsd: 5 });
    m.budget = spent(2_800_000);
    m.balance = 0;
    expect((await aiRoomOf("t1", NOW))?.level).toBe("ok");
  });

  it("a failing read gives null, and AI_NOTICES=0 reads nothing", async () => {
    vi.mocked(budgetOf).mockRejectedValueOnce(new Error("down"));
    expect(await aiRoomOf("t1", NOW)).toBeNull();
    m.budget = spent(2_800_000);
    vi.mocked(db.invoice.findFirst).mockRejectedValueOnce(new Error("down"));
    expect(await aiRoomOf("t1", NOW)).toBeNull();
    process.env.AI_NOTICES = "0";
    vi.clearAllMocks();
    expect(await aiRoomOf("t1", NOW)).toBeNull();
    expect(db.tenant.findUnique).not.toHaveBeenCalled();
  });
});

describe("the notice's words and links", () => {
  const room = (over: Partial<AiRoom> = {}): AiRoom => ({ level: "out", plan: null, periodEnd: null, optional: true, free: true, refId: "free", ...over });

  it("Free: the Basic plan's confirm page, with the price in dollars", () => {
    const n = roomNotice(room(), "en", "t1");
    expect(n.title).toBe("Your AI is used up");
    expect(n.body).toContain("The free AI is used up");
    expect(n.body).toContain("With the Basic plan ($9.00 a month)");
    expect(n.button).toEqual({ label: "Get the Basic plan", path: "/app/billing/confirm?product=AI&plan=BASIC&ws=t1" });
    expect(n.second).toBeUndefined();
    expect(roomNotice(room({ free: false }), "en", "t1").body).toMatch(/^The AI is used up/);
    expect(roomNotice(room({ optional: false, level: "low" }), "en", "t1").body).toContain("can no longer read buyers' messages with AI");
  });

  it("paid: top up first, renew second", () => {
    const n = roomNotice(room({ plan: "PRO", level: "low", free: false }), "en", "t1");
    expect(n.title).toBe("Your AI is nearly used up");
    expect(n.body).toContain("The AI of your Pro plan is nearly used up");
    expect(n.button).toEqual({ label: "Top up", path: "/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=t1" });
    expect(n.second).toEqual({ label: "Renew", path: "/app/billing/confirm?product=AI&plan=PRO&ws=t1" });
  });

  it("the plan it had last: its name, price and link", () => {
    const n = roomNotice(room({ offer: "PRO", free: false }), "en", "t1");
    expect(n.body).toContain("With the Pro plan ($19.00 a month)");
    expect(n.button).toEqual({ label: "Get the Pro plan", path: "/app/billing/confirm?product=AI&plan=PRO&ws=t1" });
  });

  it("the monthly count: its own title and first sentence, then the plan sentence", () => {
    const n = roomNotice(room({ count: true, free: false }), "en", "t1");
    expect(n.title).toBe("This month's smart replies are used up");
    expect(n.body).toBe(
      "This month's smart replies are used up, so smart replies have stopped. Your fixed replies, posts and orders keep working. With the Basic plan ($9.00 a month) smart replies start again at once.",
    );
    expect(n.button.path).toBe("/app/billing/confirm?product=AI&plan=BASIC&ws=t1");
  });

  it("paid next to an older shop plan: the top-up only, and no word of renewing", () => {
    for (const level of ["low", "out"] as const) {
      const n = roomNotice(room({ plan: "BASIC", level, calendar: true, free: false }), "en", "t1");
      expect(n.second).toBeUndefined();
      expect(n.button.label).toBe("Top up");
      expect(n.body).toMatch(/top up your balance\.$/);
      expect(n.body).not.toContain("renew");
    }
  });

  it("the dismiss key: one for each workspace, low for its period or month, out for the day (Baghdad)", () => {
    expect(aiRoomKey({ level: "low", periodEnd: END }, NOW, "t1")).toBe("AI.low-t1.2027-01-10");
    expect(aiRoomKey({ level: "low", periodEnd: null }, NOW, "t1")).toBe("AI.low-t1.2026-12-01");
    expect(aiRoomKey({ level: "out", periodEnd: END }, new Date("2026-12-25T22:00:00Z"), "t1")).toBe("AI.out-t1.2026-12-26");
    const cookie = addDismissed("", aiRoomKey({ level: "out", periodEnd: null }, NOW, "cmabc123"));
    expect(parseDismissed(cookie).has(aiRoomKey({ level: "out", periodEnd: null }, NOW, "cmabc123"))).toBe(true);
    expect(parseDismissed(cookie).has(aiRoomKey({ level: "out", periodEnd: null }, NOW, "cmother"))).toBe(false);
  });
});

describe("the e-mail", () => {
  it("is sent once for a level and period, the row written first", async () => {
    m.budget = spent(2_500_000);
    expect(await tellAiRoom("t1", NOW)).toBe("sent");
    expect(await tellAiRoom("t1", NOW)).toBe("duplicate");
    expect(m.sent).toHaveLength(1);
    expect(m.reminders[0]).toMatchObject({ tenantId: "t1", kind: "AI_LOW", product: "AI", refId: "inv1", periodEnd: END, channel: "email" });
    expect(m.sent[0]).toMatchObject({ to: "owner@example.com", subject: "Your AI is nearly used up" });
  });

  it("used up after nearly used up is told too; nearly used up after used up is not", async () => {
    m.budget = spent(2_500_000);
    await tellAiRoom("t1", NOW);
    m.budget = spent(2_800_000);
    expect(await tellAiRoom("t1", NOW)).toBe("sent");
    expect(m.reminders.map((r) => r.kind)).toEqual(["AI_LOW", "AI_OUT"]);
    m.reminders = [];
    m.sent = [];
    await tellAiRoom("t1", NOW); // straight from ok to out: only out
    m.budget = spent(2_500_000);
    expect(await tellAiRoom("t1", NOW)).toBe("duplicate");
    expect(m.reminders.map((r) => r.kind)).toEqual(["AI_OUT"]);
    expect(m.sent).toHaveLength(1);
  });

  it("is told again after something was bought, and only then for a Free workspace", async () => {
    m.tenant = tenant();
    m.invoice = null;
    m.budget = freeSpent(80_000);
    expect(await tellAiRoom("t1", NOW)).toBe("sent");
    expect(m.reminders[0]).toMatchObject({ refId: "free", periodEnd: new Date(0) });
    expect(await tellAiRoom("t1", new Date("2027-03-01T09:00:00Z"))).toBe("duplicate"); // not every month
    m.invoice = { id: "pack1" };
    expect(await tellAiRoom("t1", NOW)).toBe("sent");
  });

  it("two calls at once send one e-mail", async () => {
    m.budget = spent(2_800_000);
    const r = await Promise.all([tellAiRoom("t1", NOW), tellAiRoom("t1", NOW)]);
    expect(r.sort()).toEqual(["duplicate", "sent"]);
    expect(m.sent).toHaveLength(1);
  });

  it("a mail that failed is tried again, three times in all, a day apart", async () => {
    m.budget = spent(2_800_000);
    m.sendOk = false;
    const at = (ms: number) => tellAiRoom("t1", new Date(NOW.getTime() + ms));
    expect(await at(0)).toBe("failed");
    expect(await at(DAY)).toBe("duplicate"); // not older than a day yet
    expect(await at(DAY + 1)).toBe("failed");
    expect(m.reminders[0].channel).toBe("failed2");
    expect(await at(2 * DAY)).toBe("duplicate");
    expect(await at(2 * DAY + 1)).toBe("failed");
    expect(m.reminders[0].channel).toBe("failed3");
    m.sendOk = true;
    expect(await at(30 * DAY)).toBe("duplicate"); // the end
    expect(m.sent).toHaveLength(3);
    expect(m.reminders).toHaveLength(1);
  });

  it("a second try that works is recorded, and two servers make it once", async () => {
    m.budget = spent(2_800_000);
    m.sendOk = false;
    await tellAiRoom("t1", NOW);
    m.sendOk = true;
    const later = new Date(NOW.getTime() + DAY + 1);
    const r = await Promise.all([tellAiRoom("t1", later), tellAiRoom("t1", later)]);
    expect(r.sort()).toEqual(["duplicate", "sent"]);
    expect(m.sent).toHaveLength(2);
    expect(m.reminders[0]).toMatchObject({ channel: "email", sentAt: expect.any(Date) });
    expect(await tellAiRoom("t1", new Date(NOW.getTime() + 9 * DAY))).toBe("duplicate");
  });

  it("a failed used-up mail is not followed by a nearly-used-up one", async () => {
    m.budget = spent(2_800_000);
    m.sendOk = false;
    await tellAiRoom("t1", NOW);
    m.sendOk = true;
    m.budget = spent(2_500_000);
    expect(await tellAiRoom("t1", new Date(NOW.getTime() + 3 * DAY))).toBe("duplicate");
    expect(m.sent).toHaveLength(1);
  });

  it("says how often buyers were answered from 5 on, and leaves the sentence out under 5 or when it cannot be counted", async () => {
    m.budget = spent(2_800_000);
    m.answers = 1234;
    await tellAiRoom("t1", NOW);
    expect(m.sent[0].text).toContain("In the last 30 days Gituas answered buyers 1,234 times for you.");
    // By message, so a comment answered publicly and privately counts once.
    const grouped = vi.mocked(db.outboxJob.groupBy as unknown as (q: unknown) => Promise<unknown[]>);
    expect(grouped.mock.calls[0]![0]).toMatchObject({ by: ["messageId"], where: { status: "SENT", kind: { in: ["DM_ANSWER", "PRIVATE_REPLY", "PUBLIC_REPLY"] }, storeId: { in: ["s1"] } } });
    for (const setup of [() => (m.answers = 4), () => grouped.mockRejectedValueOnce(new Error("down"))]) {
      m.reminders = [];
      m.sent = [];
      m.answers = 9;
      setup();
      expect(await tellAiRoom("t1", NOW)).toBe("sent");
      expect(m.sent[0].text).not.toContain("30 days");
    }
  });

  it("paid: the top-up button and a plain renew link, the confirm page only, with the service line", async () => {
    m.budget = spent(2_800_000);
    await tellAiRoom("t1", NOW);
    const mail = m.sent[0];
    expect(mail.text).toContain("Top up: https://gituas.com/app/billing/confirm?product=CREDITS&plan=CREDITS_5&ws=t1");
    expect(mail.text).toContain("Renew: https://gituas.com/app/billing/confirm?product=AI&plan=BASIC&ws=t1");
    expect(mail.text).toContain("Nothing is charged until you confirm");
    expect(mail.text).toContain("This is a service notice about the AI in your Gituas account.");
    expect(mail.html).toContain("product=CREDITS&amp;plan=CREDITS_5");
  });

  it("is written in the owner's language, Sorani when none is stored", async () => {
    m.budget = spent(2_800_000);
    m.lang = "ar";
    await tellAiRoom("t1", NOW);
    expect(m.sent[0].html).toContain('lang="ar" dir="rtl"');
    m.lang = null;
    m.reminders = [];
    await tellAiRoom("t1", NOW);
    expect(m.sent[1].html).toContain('lang="ckb" dir="rtl"');
    expect(m.sent[1].subject).toBe("AI ـەکەت تەواو بوو");
  });

  it("nothing is written without an address or without an e-mail key; a failing mailer is recorded, not thrown", async () => {
    m.budget = spent(2_800_000);
    m.email = null;
    expect(await tellAiRoom("t1", NOW)).toBe("quiet");
    m.email = "owner@example.com";
    m.emailEnabled = false;
    expect(await tellAiRoom("t1", NOW)).toBe("quiet");
    expect(m.reminders).toHaveLength(0);
    m.emailEnabled = true;
    m.sendOk = false;
    expect(await tellAiRoom("t1", NOW)).toBe("failed");
    expect(m.reminders[0].channel).toBe("failed");
  });

  it("AI_NOTICES=0 sends nothing", async () => {
    process.env.AI_NOTICES = "0";
    m.budget = spent(2_800_000);
    expect(await tellAiRoom("t1", NOW)).toBe("quiet");
    expect(m.sent).toHaveLength(0);
  });
});

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

describe("noteAiRoom", () => {
  it("returns at once, checks a workspace at most every 5 minutes, after a shortage every minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    m.budget = spent(2_800_000);
    const checks = () => vi.mocked(budgetOf).mock.calls.length;
    expect(noteAiRoom("tA")).toBeUndefined();
    await settle();
    expect(checks()).toBe(1);
    expect(m.sent).toHaveLength(1);
    noteAiRoom("tA");
    vi.setSystemTime(new Date(NOW.getTime() + 59_000));
    noteAiRoom("tA", { short: true });
    await settle();
    expect(checks()).toBe(1);
    vi.setSystemTime(new Date(NOW.getTime() + 61_000));
    noteAiRoom("tA"); // without a shortage still 5 minutes
    noteAiRoom("tA", { short: true });
    await settle();
    expect(checks()).toBe(2);
    vi.setSystemTime(new Date(NOW.getTime() + 61_000 + 300_000));
    noteAiRoom("tA");
    await settle();
    expect(checks()).toBe(3);
  });

  it("never throws, whatever fails behind it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    m.budget = spent(2_800_000);
    vi.mocked(db.renewalReminder.findMany).mockRejectedValueOnce(new Error('relation "RenewalReminder" does not exist'));
    expect(() => noteAiRoom("tB")).not.toThrow();
    await settle();
    expect(m.sent).toHaveLength(0);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("the daily sweep", () => {
  it("looks at paid plans, and at other shops only when a buyer wrote in the last 14 days; one failure never stops the rest", async () => {
    m.tenants = [{ id: "a" }, { id: "b" }, { id: "c" }];
    m.budget = spent(2_800_000);
    vi.mocked(db.renewalReminder.findMany).mockRejectedValueOnce(new Error("down"));
    const r = await sweepAiRoom(NOW);
    expect(r).toEqual({ checked: 3, sent: 2, failed: 1 });
    const where = vi.mocked(db.tenant.findMany).mock.calls[0]![0]!.where as { OR: Row[]; unlimited: boolean; kind: string };
    expect(where).toMatchObject({ kind: "MERCHANT", unlimited: false });
    expect(JSON.stringify(where.OR)).toContain(new Date(NOW.getTime() - 14 * DAY).toISOString());
    expect(JSON.stringify(where.OR)).toContain('"automationEnabled":true');
  });

  it("does nothing without an e-mail key or with AI_NOTICES=0", async () => {
    m.emailEnabled = false;
    expect(await sweepAiRoom(NOW)).toMatchObject({ disabled: true, checked: 0 });
    m.emailEnabled = true;
    process.env.AI_NOTICES = "0";
    expect(await sweepAiRoom(NOW)).toMatchObject({ disabled: true });
    expect(db.tenant.findMany).not.toHaveBeenCalled();
  });
});
