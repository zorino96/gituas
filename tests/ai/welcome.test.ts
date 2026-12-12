import { beforeEach, describe, expect, it, vi } from "vitest";

// 2026-12-12: Haiku was booked at the old $1 / $5 price (ten times Haiku 5.5's), no-shop workspaces had 3 turns a day, and the first
// ad's sign-ups ran out of chat after one to three messages. These pin the fix: the real price, room for a real conversation before
// anything is connected, and the one-time welcome gift that the chat may spend after a Free workspace's small allowance.

const st = vi.hoisted(() => ({
  usage: new Map<string, number>(),
  tenant: { kind: "MERCHANT", aiCreditUsd: null as number | null, aiStarterGrantedAt: null as Date | null, gituasPlan: null as string | null, gituasPaidUntil: null as Date | null, unlimited: false },
  stores: [] as { plan: string; planPaidUntil: Date | null }[],
}));

vi.mock("@/lib/db", () => {
  const k = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      usage: {
        findMany: vi.fn(async ({ where }: { where: { tenantId: string; month: string; metric: { in: string[] } } }) =>
          where.metric.in.filter((m) => st.usage.has(k({ tenantId: where.tenantId, month: where.month, metric: m }))).map((metric) => ({ metric, count: st.usage.get(k({ tenantId: where.tenantId, month: where.month, metric }))! })),
        ),
        findUnique: vi.fn(async ({ where }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } } }) => {
          const c = st.usage.get(k(where.tenantId_month_metric));
          return c === undefined ? null : { count: c };
        }),
        upsert: vi.fn(async ({ where, create, update }: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
          const key = k(where.tenantId_month_metric);
          st.usage.set(key, st.usage.has(key) ? st.usage.get(key)! + update.count.increment : create.count);
        }),
      },
      store: { findMany: vi.fn(async () => st.stores.map((s) => ({ ...s }))) },
      tenant: { findUnique: vi.fn(async () => ({ ...st.tenant })) },
      tenantTrial: { findUnique: vi.fn(async () => null) },
      // Mirrors credit.ts's raw statements: the welcome mark + grant (one statement), the starter grant, the clamped spend, a top-up.
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
        const q = strings.join("?");
        if (q.includes("WITH mark")) {
          const key = k({ tenantId: v[0] as string, month: v[1] as string, metric: v[2] as string });
          if (st.usage.has(key)) return 0;
          st.usage.set(key, v[3] as number);
          st.tenant.aiCreditUsd = (st.tenant.aiCreditUsd ?? 0) + (v[4] as number);
          return 1;
        }
        if (q.includes('"aiStarterGrantedAt" IS NULL')) {
          if (st.tenant.aiStarterGrantedAt) return 0;
          st.tenant.aiStarterGrantedAt = new Date();
          st.tenant.aiCreditUsd = (st.tenant.aiCreditUsd ?? 0) + (v[0] as number);
          return 1;
        }
        if (q.includes("GREATEST")) {
          st.tenant.aiCreditUsd = Math.max(0, (st.tenant.aiCreditUsd ?? 0) - (v[0] as number));
          return 1;
        }
        st.tenant.aiCreditUsd = (st.tenant.aiCreditUsd ?? 0) + (v[0] as number);
        return 1;
      }),
    },
  };
});

import { creditCharge, creditOf, grantWelcomeCredit } from "@/lib/ai/credit";
import { chooseTier, OPTIONAL_SHARE, recordSpend, TOTAL } from "@/lib/ai/meter";
import { LIST_PRICE_PER_MTOK, microUsd } from "@/lib/ai/models";
import { NO_SHOP_CAPS } from "@/lib/assistant/caps";
import { monthKey } from "@/lib/billing/month";
import { STARTER_CREDIT_USD } from "@/lib/billing/prices";
import { WELCOME_CREDIT_USD, WELCOME_MIX, WELCOME_TOKENS, WELCOME_USD } from "@/lib/billing/welcome";
import { NO_SHOP_CHAT_CAPS, TURN_COST_MICRO } from "@/lib/chat/budget";
import { bookNoShop, NO_SHOP_AI_USD, noShopRoom } from "@/lib/chat/no-shop-budget";
import { SHOP_LIMITS } from "@/lib/shop/plans";

const total = () => st.usage.get(`t1|${monthKey()}|${TOTAL}`) ?? 0;

beforeEach(() => {
  st.usage.clear();
  st.tenant = { kind: "MERCHANT", aiCreditUsd: null, aiStarterGrantedAt: null, gituasPlan: null, gituasPaidUntil: null, unlimited: false };
  st.stores = [];
  vi.unstubAllEnvs();
});

describe("Haiku's price", () => {
  it("is Claude Haiku 5.5's list price, $0.10 in and $0.50 out per million tokens", () => {
    expect(LIST_PRICE_PER_MTOK.haiku).toEqual({ in: 0.1, out: 0.5 });
    expect(microUsd("haiku", 1000, 100)).toBe(150);
    expect(microUsd("haiku", 27_000, 0)).toBe(2700); // no floating-point micro-dollar on top
  });

  it("makes a 9,000-token chat call a tenth of what it was booked at", () => {
    const before = 9000 * 1 + 1000 * 5; // the old $1 / $5
    expect(microUsd("haiku", 9000, 1000)).toBe(1400);
    expect(microUsd("haiku", 9000, 1000) / before).toBeCloseTo(0.1, 5);
  });

  it("gives a turn estimate that follows it", () => {
    expect(TURN_COST_MICRO).toBe(3950);
  });
});

describe("a workspace with nothing connected yet", () => {
  it("is not stopped by a turn count before twenty turns a day", () => {
    expect(NO_SHOP_CHAT_CAPS.day).toBeGreaterThanOrEqual(20);
    expect(NO_SHOP_CAPS.day).toBeGreaterThanOrEqual(20);
    expect(NO_SHOP_CHAT_CAPS.month).toBeGreaterThanOrEqual(NO_SHOP_CHAT_CAPS.day);
  });

  it("has budget for 20+ turns, and never less than the welcome gift", async () => {
    expect(NO_SHOP_AI_USD).toBeGreaterThanOrEqual(WELCOME_USD);
    for (let i = 0; i < 25; i++) {
      expect(await noShopRoom("w1")).toBe(true);
      await bookNoShop("w1", TURN_COST_MICRO);
    }
  });
});

describe("the welcome gift", () => {
  it("is WELCOME_TOKENS at Haiku's price and a 9:1 mix, plus the margin the balance is spent at", () => {
    expect(WELCOME_MIX.in + WELCOME_MIX.out).toBeCloseTo(1);
    expect(WELCOME_USD).toBeCloseTo((WELCOME_TOKENS * (0.9 * 0.1 + 0.1 * 0.5)) / 1e6, 10);
    expect(creditCharge(WELCOME_USD)).toBeCloseTo(WELCOME_CREDIT_USD, 10);
  });

  it("is given once, however often the balance is read or the grant is tried, and leaves the Free trial alone", async () => {
    expect(await creditOf("t1")).toBeCloseTo(WELCOME_CREDIT_USD, 10);
    await Promise.all([creditOf("t1"), creditOf("t1"), grantWelcomeCredit("t1")]);
    expect(await grantWelcomeCredit("t1")).toBe(false);
    expect(st.tenant.aiCreditUsd).toBeCloseTo(WELCOME_CREDIT_USD, 10);
    // The trial tells old workspaces from new ones by aiStarterGrantedAt: the gift must not set it.
    expect(st.tenant.aiStarterGrantedAt).toBeNull();
  });

  it("is not given twice even after the balance is spent", async () => {
    expect(await creditOf("t1")).toBeGreaterThan(0);
    st.tenant.aiCreditUsd = 0;
    expect(await creditOf("t1")).toBe(0);
  });

  it("waits while an old workspace still has its starter credit", async () => {
    st.tenant.aiCreditUsd = STARTER_CREDIT_USD;
    st.tenant.aiStarterGrantedAt = new Date();
    expect(await creditOf("t1")).toBeCloseTo(STARTER_CREDIT_USD);
    expect(st.usage.has("t1|welcome|welcome_tokens")).toBe(false);
  });
});

describe("a connected Free workspace's chat", () => {
  const chat = { scope: "t1", creditPastShare: true } as const;
  beforeEach(() => {
    st.stores = [{ plan: "FREE", planPaidUntil: null }];
  });

  it("runs ten typical turns on the Free allowance alone", async () => {
    for (let turn = 0; turn < 10; turn++) {
      for (let call = 0; call < 3; call++) {
        expect(await chooseTier(chat, "haiku", { essential: false })).toBe("haiku");
        await recordSpend(chat, "haiku", 9000, 830);
      }
    }
    expect(total()).toBeLessThan(SHOP_LIMITS.FREE.aiUsd * 1e6 * OPTIONAL_SHARE);
  });

  it("goes on past the optional share on the welcome gift, without touching the part kept for buyers", async () => {
    const share = Math.round(SHOP_LIMITS.FREE.aiUsd * 1e6 * OPTIONAL_SHARE);
    st.usage.set(`t1|${monthKey()}|${TOTAL}`, share);
    // Any other optional feature still stops at the share.
    expect(await chooseTier({ scope: "t1" }, "haiku", { essential: false })).toBeNull();
    expect(await chooseTier(chat, "haiku", { essential: false })).toBe("haiku");
    expect(await chooseTier(chat, "opus", { essential: false })).toBe("haiku"); // never Opus from the balance
    await recordSpend(chat, "haiku", 900, 100); // 140 micro-dollars, paid by the gift
    expect(total()).toBe(share);
    expect(st.tenant.aiCreditUsd).toBeCloseTo(WELCOME_CREDIT_USD - creditCharge(140 / 1e6), 10);
    // The essential work still has the rest of the allowance.
    expect(await chooseTier({ scope: "t1" }, "haiku", { essential: true })).toBe("haiku");
  });

  it("spends exactly the gift's tokens and then stops", async () => {
    st.usage.set(`t1|${monthKey()}|${TOTAL}`, Math.round(SHOP_LIMITS.FREE.aiUsd * 1e6 * OPTIONAL_SHARE));
    let tokens = 0;
    while ((await chooseTier(chat, "haiku", { essential: false })) && tokens < WELCOME_TOKENS * 10) {
      await recordSpend(chat, "haiku", 900, 100);
      tokens += 1000;
    }
    // (a balance left at a rounding crumb may pay for one call more)
    expect(tokens).toBeGreaterThanOrEqual(WELCOME_TOKENS);
    expect(tokens).toBeLessThanOrEqual(WELCOME_TOKENS + 1000);
  });
});
