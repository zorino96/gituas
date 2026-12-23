import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  enabled: true,
  tenants: [] as Row[],
  invoices: [] as Row[],
  langs: [] as Row[],
  reminders: [] as Row[],
  sent: [] as { to: string; subject: string; html: string }[],
  sendOk: true,
  allowance: { totalUsd: 10, usedUsd: 0, creditUsd: 0 },
}));

vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findMany: vi.fn(async () => m.tenants), findUnique: vi.fn(async () => m.tenants[0] ?? null) },
    invoice: { findMany: vi.fn(async () => m.invoices) },
    tenantUiLang: { findMany: vi.fn(async () => m.langs) },
    renewalReminder: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const dup = m.reminders.some((r) => ["tenantId", "kind", "product", "refId"].every((k) => r[k] === data[k]) && (r.periodEnd as Date).getTime() === (data.periodEnd as Date).getTime());
        if (dup) throw Object.assign(new Error("unique"), { code: "P2002" });
        const row = { ...data, id: `r${m.reminders.length + 1}`, channel: "pending" };
        m.reminders.push(row);
        return { id: row.id };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        Object.assign(m.reminders.find((r) => r.id === where.id)!, data);
      }),
    },
  },
}));
vi.mock("@/lib/mailer", async (orig) => ({
  ...(await orig<typeof import("@/lib/mailer")>()),
  get emailEnabled() {
    return m.enabled;
  },
  sendEmail: vi.fn(async (msg: { to: string; subject: string; html: string }) => {
    m.sent.push(msg);
    return { ok: m.sendOk };
  }),
}));
vi.mock("@/lib/ai/meter", () => ({ allowanceOf: vi.fn(async () => m.allowance) }));

import { buildDue, itemsFromRows, renewalItemsOf, runReminders } from "@/lib/billing/reminders-run";

const NOW = new Date("2026-12-19T04:30:00Z"); // 07:30 in Baghdad, the daily run
const at = (iso: string) => new Date(iso);
const tenant = (over: Row = {}): Row => ({
  id: "t1",
  kind: "MERCHANT",
  unlimited: false,
  gituasPlan: null,
  gituasPaidUntil: null,
  mcpPlan: null,
  mcpPaidUntil: null,
  owner: { email: "owner@example.com" },
  stores: [],
  ...over,
});
const paidAi = { tenantId: "t1", product: "AI", plan: "PRO", storeId: null };
const paidShop = { tenantId: "t1", product: "SHOP", plan: "MERCHANT", storeId: "s1" };

beforeEach(() => {
  m.enabled = true;
  m.tenants = [];
  m.invoices = [];
  m.langs = [];
  m.reminders = [];
  m.sent = [];
  m.sendOk = true;
  m.allowance = { totalUsd: 10, usedUsd: 0, creditUsd: 0 };
});

describe("which plans are reminded", () => {
  const t = { id: "t1", gituasPlan: "PRO", gituasPaidUntil: at("2026-12-21T09:00:00Z"), mcpPlan: null, mcpPaidUntil: null };

  it("only a plan that was paid for in a live checkout (a launch week, a test code or a free grant has nothing to renew)", () => {
    const store = { id: "s1", name: "Bazaar", plan: "PRO", planPaidUntil: at("2026-12-21T09:00:00Z") };
    expect(itemsFromRows({ ...t, gituasPlan: null, gituasPaidUntil: null }, [store], new Map(), NOW)).toEqual([]);
    const paid = new Map([["SHOP|s1", "PRO"]]);
    expect(itemsFromRows({ ...t, gituasPlan: null, gituasPaidUntil: null }, [store], paid, NOW).map((i) => i.product)).toEqual(["SHOP"]);
  });

  it("never a test-code (UNLIMITED) shop", () => {
    const store = { id: "s1", name: "Bazaar", plan: "UNLIMITED", planPaidUntil: at("2026-12-21T09:00:00Z") };
    expect(itemsFromRows({ ...t, gituasPlan: null, gituasPaidUntil: null }, [store], new Map([["SHOP|s1", "PRO"]]), NOW)).toEqual([]);
  });

  it("an MCP plan is left out while a live PRO or MAX AI plan already includes MCP", () => {
    const withMcp = { ...t, mcpPlan: "UNLIMITED", mcpPaidUntil: at("2026-12-20T09:00:00Z") };
    const paid = new Map([["AI|", "PRO"], ["MCP|", "UNLIMITED"]]);
    expect(itemsFromRows(withMcp, [], paid, NOW).map((i) => i.product)).toEqual(["AI"]);
    expect(itemsFromRows({ ...withMcp, gituasPlan: null, gituasPaidUntil: null }, [], paid, NOW).map((i) => i.product)).toEqual(["MCP"]);
  });

  it("an ended shop plan (back on FREE) keeps the name of the plan that was bought", () => {
    const store = { id: "s1", name: "Bazaar", plan: "FREE", planPaidUntil: at("2026-12-17T09:00:00Z") };
    const [i] = itemsFromRows({ ...t, gituasPlan: null, gituasPaidUntil: null }, [store], new Map([["SHOP|s1", "MAX"]]), NOW);
    expect(i.plan).toBe("MAX");
  });
});

describe("the e-mail due", () => {
  it("is built in the owner's language with the confirm link on the shop's domain", () => {
    const items = itemsFromRows(
      { id: "t1", gituasPlan: "PRO", gituasPaidUntil: at("2026-12-22T09:00:00Z"), mcpPlan: null, mcpPaidUntil: null },
      [],
      new Map([["AI|", "PRO"]]),
      NOW,
    );
    const [en] = buildDue({ tenantId: "t1", email: "a@b.c", lang: "en" }, items, NOW, null);
    expect(en.kind).toBe("D3");
    expect(en.message.subject).toBe("Your AI plan (Pro) ends in 3 days — Gituas");
    expect(en.message.text).toContain("https://gituas.com/app/billing/confirm?product=AI&plan=PRO&ws=t1");
    const [ar] = buildDue({ tenantId: "t1", email: "a@b.c", lang: "ar" }, items, NOW, null);
    expect(ar.message.html).toContain('lang="ar" dir="rtl"');
    expect(ar.message.subject).toContain("الذكاء الاصطناعي");
  });

  it("a low credit inside a paid period is once per that period: a payment in the same month may run low again", () => {
    const due = (startsAgain: Date) => buildDue({ tenantId: "t1", email: "a@b.c", lang: "en" }, [], NOW, { totalUsd: 10, usedUsd: 9, creditUsd: 0, startsAgain })[0].periodEnd.toISOString();
    expect(due(at("2027-01-05T10:00:00Z"))).toBe("2027-01-05T10:00:00.000Z");
    expect(due(at("2027-01-17T10:00:00Z"))).toBe("2027-01-17T10:00:00.000Z");
  });

  it("a low credit adds one reminder per usage month; a plenty-of-credit plan adds none", () => {
    const low = buildDue({ tenantId: "t1", email: "a@b.c", lang: "en" }, [], NOW, { totalUsd: 10, usedUsd: 9, creditUsd: 0 });
    expect(low).toHaveLength(1);
    expect(low[0].kind).toBe("LOW_CREDIT");
    expect(low[0].periodEnd.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(low[0].message.text).toContain("product=CREDITS&plan=CREDITS_5");
    expect(buildDue({ tenantId: "t1", email: "a@b.c", lang: "en" }, [], NOW, { totalUsd: 10, usedUsd: 2, creditUsd: 0 })).toEqual([]);
  });
});

describe("the daily run", () => {
  function aiTenant(until = "2026-12-22T09:00:00Z"): Row {
    return tenant({ gituasPlan: "PRO", gituasPaidUntil: at(until) });
  }

  it("sends once per plan and period: the same run again sends nothing", async () => {
    m.tenants = [aiTenant()];
    m.invoices = [paidAi];
    const first = await runReminders(NOW);
    expect(first).toMatchObject({ due: 1, sent: 1, failed: 0, duplicates: 0 });
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0].to).toBe("owner@example.com");
    const again = await runReminders(NOW);
    expect(again).toMatchObject({ due: 1, sent: 0, duplicates: 1 });
    expect(m.sent).toHaveLength(1);
    // The next day (D3 turns into D3 again, still the same period) and a renewal (a new date) differ:
    expect((await runReminders(new Date(NOW.getTime() + 86_400_000))).sent).toBe(0);
    m.tenants = [aiTenant("2027-01-21T09:00:00Z")];
    expect((await runReminders(new Date("2027-01-19T04:30:00Z"))).sent).toBe(1);
  });

  it("D3 and D1 are two reminders for the same period", async () => {
    m.tenants = [aiTenant()];
    m.invoices = [paidAi];
    await runReminders(NOW);
    const d1 = await runReminders(new Date("2026-12-21T04:30:00Z"));
    expect(d1.sent).toBe(1);
    expect(m.reminders.map((r) => r.kind)).toEqual(["D3", "D1"]);
  });

  it("writes the row before it sends, and records how it went", async () => {
    m.tenants = [aiTenant()];
    m.invoices = [paidAi];
    await runReminders(NOW);
    expect(m.reminders[0]).toMatchObject({ tenantId: "t1", kind: "D3", product: "AI", refId: "", channel: "email" });
    m.reminders = [];
    m.sendOk = false;
    const r = await runReminders(NOW);
    expect(r.failed).toBe(1);
    expect(m.reminders[0].channel).toBe("failed");
  });

  it("sends nothing and writes nothing while e-mail is off (they start by themselves once it is on)", async () => {
    m.enabled = false;
    m.tenants = [aiTenant()];
    m.invoices = [paidAi];
    const r = await runReminders(NOW);
    expect(r).toMatchObject({ disabled: true, due: 1, sent: 0 });
    expect(m.sent).toHaveLength(0);
    expect(m.reminders).toHaveLength(0);
  });

  it("no reminder for a plan nobody paid for (free grant, launch week, test code)", async () => {
    m.tenants = [aiTenant()];
    m.invoices = [];
    expect((await runReminders(NOW)).due).toBe(0);
    m.invoices = [{ ...paidAi, tenantId: "other" }];
    expect((await runReminders(NOW)).due).toBe(0);
  });

  it("an owner without an e-mail address is counted, not written to", async () => {
    m.tenants = [{ ...aiTenant(), owner: { email: null } }];
    m.invoices = [paidAi];
    const r = await runReminders(NOW);
    expect(r).toMatchObject({ due: 1, sent: 0, noEmail: 1 });
    expect(m.reminders).toHaveLength(0);
  });

  it("uses the owner's stored language, Sorani when none is stored", async () => {
    m.tenants = [aiTenant()];
    m.invoices = [paidAi];
    m.langs = [{ tenantId: "t1", lang: "en" }];
    await runReminders(NOW);
    expect(m.sent[0].subject).toMatch(/^Your AI plan/);
    m.sent = [];
    m.reminders = [];
    m.langs = [];
    await runReminders(NOW);
    expect(m.sent[0].html).toContain('lang="ckb"');
  });

  it("reminds a shop plan with the store in the link, and a low AI credit once a month", async () => {
    m.tenants = [
      tenant({
        gituasPlan: "BASIC",
        gituasPaidUntil: at("2027-01-30T09:00:00Z"),
        stores: [{ id: "s1", name: "Bazaar", plan: "MERCHANT", planPaidUntil: at("2026-12-20T09:00:00Z") }],
      }),
    ];
    m.invoices = [paidShop, { ...paidAi, plan: "BASIC" }];
    m.allowance = { totalUsd: 4, usedUsd: 3.9, creditUsd: 0 };
    const r = await runReminders(NOW);
    expect(r.sent).toBe(2);
    expect(m.reminders.map((x) => `${x.kind}:${x.product}`).sort()).toEqual(["D1:SHOP", "LOW_CREDIT:AI"]);
    expect(m.sent.find((s) => s.subject.includes("Bazaar") || s.html.includes("Bazaar"))).toBeTruthy();
    expect((await runReminders(NOW)).sent).toBe(0);
  });

  it("a database error (the tables are not there yet) ends the run with an error and never throws out of the batch", async () => {
    const { db } = await import("@/lib/db");
    m.tenants = [aiTenant()];
    m.invoices = [paidAi];
    vi.mocked(db.renewalReminder.create).mockRejectedValueOnce(new Error('relation "RenewalReminder" does not exist'));
    const r = await runReminders(NOW);
    expect(r.error).toMatch(/RenewalReminder/);
    expect(r.sent).toBe(0);
  });
});

describe("the banner reader", () => {
  it("reads the workspace's own plans, only when a date is near, and fails soft", async () => {
    m.tenants = [tenant({ gituasPlan: "PRO", gituasPaidUntil: at("2026-12-20T09:00:00Z") })];
    m.invoices = [paidAi];
    const items = await renewalItemsOf("t1", NOW);
    expect(items.map((i) => i.product)).toEqual(["AI"]);

    m.tenants = [tenant({ gituasPlan: "PRO", gituasPaidUntil: at("2027-06-01T09:00:00Z") })];
    expect(await renewalItemsOf("t1", NOW)).toEqual([]);

    m.tenants = [tenant({ unlimited: true, gituasPlan: "PRO", gituasPaidUntil: at("2026-12-20T09:00:00Z") })];
    expect(await renewalItemsOf("t1", NOW)).toEqual([]);

    const { db } = await import("@/lib/db");
    vi.mocked(db.tenant.findUnique).mockRejectedValueOnce(new Error("down"));
    expect(await renewalItemsOf("t1", NOW)).toEqual([]);
  });
});
