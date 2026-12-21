import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  usage: { create: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
  tenantUiLang: { findUnique: vi.fn() },
  token: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.token }));
vi.mock("@/lib/telegram/send", () => ({ sendTgMessage: h.send }));

import { DAILY_CAP, pruneOwnerAlertRows, sendOwnerAlert, sendOwnerAlertToTenant } from "@/lib/telegram/owner-alerts";

const STORE = { id: "s1", tenantId: "t1", tgBotId: "42", tgOwnerChatId: "555", tgOwnerAlerts: null };
const MSG = { platform: "META_INSTAGRAM", buyer: "Ali", text: "price?" };
const TOKEN = "123456:SECRET_TOKEN_VALUE_aaaaaaaaaaaaaaaaaaaaaa";

let seen: Set<string>;
let count: number;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  seen = new Set();
  count = 0;
  h.store.findUnique.mockResolvedValue({ ...STORE });
  h.token.mockResolvedValue(TOKEN);
  h.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  h.usage.create.mockImplementation(async (a: { data: { tenantId: string; month: string; metric: string } }) => {
    const k = `${a.data.tenantId}|${a.data.month}|${a.data.metric}`;
    if (seen.has(k)) throw Object.assign(new Error("dup"), { code: "P2002" });
    seen.add(k);
    return {};
  });
  h.usage.upsert.mockImplementation(async () => ({ count: ++count }));
  h.send.mockResolvedValue({ ok: true, id: "1", recipientId: "555" });
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_OWNER_ALERTS;
});

describe("sendOwnerAlert", () => {
  it("sends one alert to the owner chat", async () => {
    await sendOwnerAlert("s1", "needs_you", { ...MSG, key: "m1" });
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[0][0]).toBe(TOKEN);
    expect(h.send.mock.calls[0][1]).toBe("555");
    expect((h.send.mock.calls[0][2] as { text: string }).text).toContain("price?");
  });

  it("flag off: no database read, no network", async () => {
    delete process.env.TELEGRAM_OWNER_ALERTS;
    await sendOwnerAlert("s1", "needs_you", MSG);
    expect(h.store.findUnique).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("no linked chat: no token read and no send", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, tgOwnerChatId: null });
    await sendOwnerAlert("s1", "needs_you", MSG);
    expect(h.token).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("a kind switched off sends nothing and reads no token", async () => {
    h.store.findUnique.mockResolvedValue({ ...STORE, tgOwnerAlerts: { needs_you: false } });
    await sendOwnerAlert("s1", "needs_you", MSG);
    expect(h.token).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    await sendOwnerAlert("s1", "fault", { platform: "WHATSAPP" });
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("the same key twice in the window sends once; another key sends", async () => {
    await sendOwnerAlert("s1", "needs_you", { ...MSG, key: "m1" });
    await sendOwnerAlert("s1", "needs_you", { ...MSG, key: "m1" });
    expect(h.send).toHaveBeenCalledTimes(1);
    await sendOwnerAlert("s1", "needs_you", { ...MSG, key: "m2" });
    expect(h.send).toHaveBeenCalledTimes(2);
  });

  it("windows use their own month values", async () => {
    await sendOwnerAlert("s1", "order", { ref: "#A1", key: "o1", window: "once" });
    await sendOwnerAlert("s1", "fault", { platform: "WHATSAPP", key: "WHATSAPP", window: "day" });
    await sendOwnerAlert("s1", "needs_you", { ...MSG, key: "m1" });
    const months = h.usage.create.mock.calls.map((c) => (c[0] as { data: { month: string } }).data.month);
    expect(months[0]).toBe("once");
    expect(months[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const metrics = h.usage.create.mock.calls.map((c) => (c[0] as { data: { metric: string } }).data.metric);
    expect(metrics[0]).toMatch(/^tg_alert_k:order:[0-9a-f]{12}:$/);
    expect(metrics[2]).toMatch(/^tg_alert_k:needs_you:[0-9a-f]{12}:\d+$/);
  });

  it("the daily cap: 60 alerts, one 'more waiting' line, then nothing", async () => {
    for (let i = 0; i < DAILY_CAP + 3; i++) await sendOwnerAlert("s1", "needs_you", { ...MSG, key: `m${i}` });
    expect(h.send).toHaveBeenCalledTimes(DAILY_CAP + 1);
    const last = (h.send.mock.calls[DAILY_CAP][2] as { text: string }).text;
    expect(last).toMatch(/More is waiting/);
    expect(last).not.toContain("price?");
  });

  it("403 clears the owner chat only while it is still that chat", async () => {
    h.send.mockResolvedValue({ ok: false, failure: "gone", error: "blocked" });
    await sendOwnerAlert("s1", "needs_you", { ...MSG, key: "m1" });
    expect(h.store.updateMany).toHaveBeenCalledWith({ where: { id: "s1", tgOwnerChatId: "555" }, data: { tgOwnerChatId: null, tgOwnerLinkedAt: null } });
  });

  it("rate, token and other failures are dropped without a throw or a clear", async () => {
    for (const failure of ["rate", "token", "other"]) {
      h.send.mockResolvedValue({ ok: false, failure, error: "x" });
      await expect(sendOwnerAlert("s1", "needs_you", { ...MSG, key: failure })).resolves.toBeUndefined();
    }
    expect(h.store.updateMany).not.toHaveBeenCalled();
  });

  it("resolves when the database or the network throws, and the token never leaks", async () => {
    h.store.findUnique.mockRejectedValueOnce(new Error("db down"));
    await expect(sendOwnerAlert("s1", "fault", { platform: "WHATSAPP" })).resolves.toBeUndefined();
    h.send.mockRejectedValueOnce(new Error(`boom ${TOKEN}`));
    await expect(sendOwnerAlert("s1", "fault", { platform: "WHATSAPP", key: "z" })).resolves.toBeUndefined();
    h.usage.create.mockRejectedValueOnce(new Error("db down"));
    await expect(sendOwnerAlert("s1", "fault", { platform: "WHATSAPP", key: "y" })).resolves.toBeUndefined();
    for (const [, , m] of h.send.mock.calls) expect((m as { text: string }).text).not.toContain("SECRET_TOKEN");
  });

  it("an alert text has no phone number even when the buyer wrote one", async () => {
    await sendOwnerAlert("s1", "needs_you", { ...MSG, text: "call me 0770 123 4567", key: "p" });
    expect((h.send.mock.calls[0][2] as { text: string }).text).not.toMatch(/4567/);
  });
});

describe("sendOwnerAlertToTenant", () => {
  it("picks the oldest linked store only", async () => {
    h.store.findFirst.mockResolvedValue({ id: "s9" });
    h.store.findUnique.mockResolvedValue({ ...STORE, id: "s9" });
    await sendOwnerAlertToTenant("t1", "fault", { platform: "INSTAGRAM", window: "day", key: "INSTAGRAM" });
    expect(h.store.findFirst).toHaveBeenCalledWith({ where: { tenantId: "t1", tgOwnerChatId: { not: null } }, orderBy: { createdAt: "asc" }, select: { id: true } });
    expect(h.store.findUnique.mock.calls[0][0].where.id).toBe("s9");
    expect(h.send).toHaveBeenCalledTimes(1);
  });
  it("no linked store: nothing happens", async () => {
    h.store.findFirst.mockResolvedValue(null);
    await sendOwnerAlertToTenant("t1", "fault", { platform: "INSTAGRAM" });
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("pruneOwnerAlertRows", () => {
  it("deletes only dedupe, cap and help rows older than 3 days", async () => {
    h.usage.deleteMany.mockResolvedValue({ count: 4 });
    expect(await pruneOwnerAlertRows(Date.parse("2026-12-21T12:00:00Z"))).toBe(4);
    const w = h.usage.deleteMany.mock.calls[0][0].where;
    expect(w.month).toEqual({ lt: "2026-12-18" });
    expect(JSON.stringify(w.OR)).toContain("tg_alert_k:");
    h.usage.deleteMany.mockRejectedValue(new Error("x"));
    expect(await pruneOwnerAlertRows()).toBe(0);
  });
});
