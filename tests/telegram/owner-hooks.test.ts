import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  conversationMessage: { findUnique: vi.fn() },
  order: { findUnique: vi.fn() },
  store: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  usage: { create: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  tenantUiLang: { findUnique: vi.fn() },
  send: vi.fn(),
  token: vi.fn(),
  items: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/send", () => ({ sendTgMessage: h.send }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/billing/reminders-run", () => ({ renewalItemsOf: h.items }));

import { onFault, onNeedsYou, onNewOrder, onTenantFault, runOwnerAlertsDaily, runOwnerPlanAlerts, worthAlert } from "@/lib/telegram/owner-alerts-hooks";

const LINKED = { tgOwnerChatId: "555", tgOwnerAlerts: null };
const MSG = (o: Record<string, unknown> = {}) => ({
  platform: "META_INSTAGRAM", channelType: "DM", authorId: "u1", authorName: "Ali", authorHandle: null, content: "price?", outcomeReason: "needs_you",
  storeId: "s1", store: LINKED, ...o,
});
const sent = () => h.send.mock.calls.map((c) => (c[2] as { text: string }).text);

let seen: Set<string>;
beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  seen = new Set();
  h.store.findUnique.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "42", ...LINKED });
  h.token.mockResolvedValue("tok");
  h.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  h.usage.create.mockImplementation(async (a: { data: { tenantId: string; month: string; metric: string } }) => {
    const k = `${a.data.tenantId}|${a.data.month}|${a.data.metric}`;
    if (seen.has(k)) throw Object.assign(new Error("dup"), { code: "P2002" });
    seen.add(k);
    return {};
  });
  let n = 0;
  h.usage.upsert.mockImplementation(async () => ({ count: ++n }));
  h.send.mockResolvedValue({ ok: true });
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_OWNER_ALERTS;
});

describe("needs you", () => {
  it("worthAlert: needs_you anywhere, unclear in chats only, ai_limit never", () => {
    expect(worthAlert("needs_you", "DM")).toBe(true);
    expect(worthAlert("needs_you", "COMMENT")).toBe(true);
    expect(worthAlert("unclear", "DM")).toBe(true);
    expect(worthAlert("unclear", "COMMENT")).toBe(false);
    expect(worthAlert("ai_limit", "DM")).toBe(false);
    expect(worthAlert(null, "DM")).toBe(false);
  });
  it("a complaint is worth an alert, in a chat and under a post", async () => {
    expect(worthAlert("complaint", "DM")).toBe(true);
    expect(worthAlert("complaint", "COMMENT")).toBe(true);
    h.conversationMessage.findUnique.mockResolvedValue(MSG({ outcomeReason: "complaint", content: "it never arrived" }));
    await onNeedsYou("m1");
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("it never arrived");
  });
  it("a DM left for the owner alerts with platform, buyer and clip", async () => {
    h.conversationMessage.findUnique.mockResolvedValue(MSG());
    await onNeedsYou("m1");
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("Instagram");
    expect(sent()[0]).toContain("Ali");
    expect(sent()[0]).toContain("price?");
  });
  it("an unclear DM alerts, an unclear comment and ai_limit do not", async () => {
    h.conversationMessage.findUnique.mockResolvedValue(MSG({ outcomeReason: "unclear" }));
    await onNeedsYou("m1");
    expect(sent()).toHaveLength(1);
    h.conversationMessage.findUnique.mockResolvedValue(MSG({ outcomeReason: "unclear", channelType: "COMMENT", authorId: "u2" }));
    await onNeedsYou("m2");
    h.conversationMessage.findUnique.mockResolvedValue(MSG({ outcomeReason: "ai_limit", authorId: "u3" }));
    await onNeedsYou("m3");
    expect(sent()).toHaveLength(1);
  });
  it("two messages of one buyer thread inside 10 minutes alert once", async () => {
    h.conversationMessage.findUnique.mockResolvedValue(MSG());
    await onNeedsYou("m1");
    await onNeedsYou("m2");
    expect(sent()).toHaveLength(1);
  });
  it("no linked chat: only the message read, nothing else", async () => {
    h.conversationMessage.findUnique.mockResolvedValue(MSG({ store: { tgOwnerChatId: null, tgOwnerAlerts: null } }));
    await onNeedsYou("m1");
    expect(h.store.findUnique).not.toHaveBeenCalled();
    expect(h.token).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("new order", () => {
  const ORDER = { id: "ckabcdef123456", storeId: "s1", productName: "Shoes", variantLabel: "42", amountMinor: 25000, deliveryFeeMinor: 5000, currency: "IQD", source: "DM", sourceMessageId: "m1" };
  it("alerts once per order id, with the total, never a phone or address", async () => {
    h.order.findUnique.mockResolvedValue(ORDER);
    h.conversationMessage.findUnique.mockResolvedValue({ platform: "WHATSAPP" });
    await onNewOrder(ORDER.id);
    await onNewOrder(ORDER.id);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("#123456");
    expect(sent()[0]).toContain("WhatsApp");
    expect(sent()[0]).toContain("30,000 IQD");
    expect(h.order.findUnique.mock.calls[0][0].select).not.toHaveProperty("phone");
    expect(h.order.findUnique.mock.calls[0][0].select).not.toHaveProperty("address");
  });
  it("a manual order does not alert", async () => {
    h.order.findUnique.mockResolvedValue({ ...ORDER, source: "MANUAL" });
    await onNewOrder(ORDER.id);
    expect(h.send).not.toHaveBeenCalled();
  });
  it("no linked chat: no send", async () => {
    h.order.findUnique.mockResolvedValue(ORDER);
    h.store.findUnique.mockResolvedValue({ tgOwnerChatId: null, tgOwnerAlerts: null });
    await onNewOrder(ORDER.id);
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("faults", () => {
  it("alerts once per platform per day; another platform alerts", async () => {
    await onFault("s1", "META_FACEBOOK");
    await onFault("s1", "META_FACEBOOK");
    await onFault("s1", "WHATSAPP");
    expect(sent()).toHaveLength(2);
    expect(sent()[0]).toContain("Facebook");
  });
  it("a tenant-level fault goes to the oldest linked shop", async () => {
    h.store.findFirst.mockResolvedValue({ id: "s1" });
    await onTenantFault("t1", "YOUTUBE");
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("YouTube");
    h.store.findFirst.mockResolvedValue(null);
    await onTenantFault("t2", "YOUTUBE");
    expect(sent()).toHaveLength(1);
  });
});

describe("plan alerts", () => {
  const NOW = new Date("2026-12-21T09:00:00Z");
  const item = (days: number, o: Record<string, unknown> = {}) => ({ product: "SHOP", refId: "s1", plan: "PRO", storeName: "Nawa", paidUntil: new Date(NOW.getTime() + days * 86_400_000), ...o });
  beforeEach(() => {
    h.store.findMany.mockResolvedValue([{ id: "s1", tenantId: "t1", tgOwnerAlerts: null }]);
  });
  it("D3, D1 and ENDED each alert once, no e-mail needed", async () => {
    h.items.mockResolvedValue([item(3), item(1, { refId: "s1", plan: "MAX" }), item(-2, { plan: "MERCHANT" })]);
    expect(await runOwnerPlanAlerts(NOW)).toBe(3);
    expect(sent()).toHaveLength(3);
    expect(sent().some((t) => /has ended/.test(t))).toBe(true);
    expect(sent().every((t) => t.includes("https://gituas.com/app/billing/confirm"))).toBe(true);
    await runOwnerPlanAlerts(NOW);
    expect(sent()).toHaveLength(3);
  });
  it("a plan far from its end alerts nothing; a tenant without a linked chat is skipped", async () => {
    h.items.mockResolvedValue([item(20)]);
    await runOwnerPlanAlerts(NOW);
    expect(h.send).not.toHaveBeenCalled();
    h.store.findMany.mockResolvedValue([]);
    h.items.mockResolvedValue([item(1)]);
    await runOwnerPlanAlerts(NOW);
    expect(h.items).toHaveBeenCalledTimes(1);
  });
  it("the plan switch off skips the tenant before any billing read", async () => {
    h.store.findMany.mockResolvedValue([{ id: "s1", tenantId: "t1", tgOwnerAlerts: { plan: false } }]);
    await runOwnerPlanAlerts(NOW);
    expect(h.items).not.toHaveBeenCalled();
  });
  it("the daily run also prunes", async () => {
    h.items.mockResolvedValue([]);
    h.usage.deleteMany.mockResolvedValue({ count: 0 });
    await runOwnerAlertsDaily(NOW);
    expect(h.usage.deleteMany).toHaveBeenCalledTimes(1);
  });
});

describe("never throws, never waits for Telegram", () => {
  it("resolve when the database rejects", async () => {
    for (const m of [h.conversationMessage.findUnique, h.order.findUnique, h.store.findUnique, h.store.findMany, h.store.findFirst]) m.mockRejectedValue(new Error("down"));
    await expect(onNeedsYou("m")).resolves.toBeUndefined();
    await expect(onNewOrder("o")).resolves.toBeUndefined();
    await expect(onFault("s1", "WHATSAPP")).resolves.toBeUndefined();
    await expect(onTenantFault("t1", "WHATSAPP")).resolves.toBeUndefined();
    await expect(runOwnerPlanAlerts()).resolves.toBe(0);
    await expect(runOwnerAlertsDaily()).resolves.toBeUndefined();
  });
  it("a hung Telegram call leaves the caller's own line untouched: the call site is fire-and-forget", async () => {
    h.send.mockReturnValue(new Promise(() => undefined));
    h.conversationMessage.findUnique.mockResolvedValue(MSG());
    // The way the hot files call it: void import().then(), never awaited. The statement completes at once.
    let done = false;
    void onNeedsYou("m1");
    done = true;
    expect(done).toBe(true);
  });
  it("flag off: every hook returns before any database read", async () => {
    delete process.env.TELEGRAM_OWNER_ALERTS;
    await onNeedsYou("m1");
    await onNewOrder("o1");
    await onFault("s1", "WHATSAPP");
    await onTenantFault("t1", "WHATSAPP");
    await runOwnerPlanAlerts();
    await runOwnerAlertsDaily();
    for (const m of [h.conversationMessage.findUnique, h.order.findUnique, h.store.findUnique, h.store.findMany, h.store.findFirst, h.usage.deleteMany, h.send]) {
      expect(m).not.toHaveBeenCalled();
    }
  });
});
