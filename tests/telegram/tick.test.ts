import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  oAuthCredential: { findFirst: vi.fn() },
  telegramChat: { findMany: vi.fn(), update: vi.fn() },
  telegramChatStat: { upsert: vi.fn(), findMany: vi.fn() },
  auditLog: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/vault", () => ({ vaultEncrypt: (s: string) => s, vaultDecrypt: () => "123:TEST" }));

import { resetTickState, runTelegramTick } from "@/lib/telegram/tick";

const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const err = (status: number, description: string) =>
  new Response(JSON.stringify({ ok: false, error_code: status, description }), { status });
const ORIGIN = "https://app.example.com";

const calls = (f: ReturnType<typeof vi.fn>, method: string) => f.mock.calls.filter((c) => String(c[0]).endsWith(`/${method}`)).length;

beforeEach(() => {
  resetTickState();
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("TELEGRAM_BUSINESS", "");
  vi.stubEnv("TELEGRAM_TENANTS", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", ORIGIN);
  for (const m of Object.values(h)) for (const f of Object.values(m)) f.mockReset();
  h.store.findMany.mockResolvedValue([]);
  h.store.findFirst.mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "777" });
  h.store.update.mockResolvedValue({});
  h.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: "x", updatedAt: new Date(0) });
  h.telegramChat.findMany.mockResolvedValue([]);
  h.telegramChatStat.findMany.mockResolvedValue([]);
  h.auditLog.findMany.mockResolvedValue([]);
  h.auditLog.findFirst.mockResolvedValue(null);
  h.auditLog.create.mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("runTelegramTick", () => {
  it("is a no-op with the flag off: zero db calls, zero fetch calls", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await runTelegramTick(new Date());
    expect(r).toEqual({ repaired: 0, sampled: 0, tokenChecked: 0, revoked: 0, rotatedAfter401: 0 });
    expect(f).not.toHaveBeenCalled();
    for (const m of Object.values(h)) for (const fn of Object.values(m)) expect(fn).not.toHaveBeenCalled();
  });

  it("repairs at most 5 stale stores per tick and continues on the next tick", async () => {
    const stale = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, tenantId: "t1" }));
    h.store.findMany.mockImplementation(async (a: { where: { OR?: unknown } }) => (a.where.OR ? stale : []));
    h.store.findFirst.mockImplementation(async (a: { where: { id: string } }) => ({ id: a.where.id, tenantId: "t1", tgBotId: "777" }));
    const f = vi.fn(async (url: string) =>
      String(url).endsWith("/getMe") ? ok({ id: 777, username: "b" }) : ok(true),
    );
    vi.stubGlobal("fetch", f);
    const now = new Date();
    const r1 = await runTelegramTick(now);
    expect(r1.repaired).toBe(5);
    expect(calls(f, "setWebhook")).toBe(5);
    const r2 = await runTelegramTick(new Date(now.getTime() + 60_000));
    expect(r2.repaired).toBe(3);
    // The 5 already tried are not retried for 6 hours.
    expect(calls(f, "setWebhook")).toBe(8);
    const r3 = await runTelegramTick(new Date(now.getTime() + 120_000));
    expect(r3.repaired).toBe(0);
  });

  it("does not repair a tenant outside the canary list", async () => {
    vi.stubEnv("TELEGRAM_TENANTS", "t9");
    h.store.findMany.mockImplementation(async (a: { where: { OR?: unknown } }) => (a.where.OR ? [{ id: "s1", tenantId: "t1" }] : []));
    const f = vi.fn(async () => ok(true));
    vi.stubGlobal("fetch", f);
    const r = await runTelegramTick(new Date());
    expect(r.repaired).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it("samples members of channels not sampled today, once per store", async () => {
    h.telegramChat.findMany.mockImplementation(async (a: { where: { canPost?: boolean } }) =>
      a.where.canPost
        ? [
            { storeId: "s1", tenantId: "t1" },
            { storeId: "s1", tenantId: "t1" },
          ]
        : [{ id: "r1", chatId: "-100", title: "N", canPost: true }],
    );
    const f = vi.fn(async (url: string) => (String(url).endsWith("/getChatMemberCount") ? ok(42) : ok(true)));
    vi.stubGlobal("fetch", f);
    const r = await runTelegramTick(new Date());
    expect(r.sampled).toBe(1);
    expect(h.telegramChatStat.upsert).toHaveBeenCalledTimes(1);
  });

  it("writes one audit line per revocation, not one per week", async () => {
    h.store.findMany.mockImplementation(async (a: { where: { OR?: unknown } }) => (a.where.OR ? [] : [{ id: "s1", tenantId: "t1", tgBotId: "777" }]));
    vi.stubGlobal("fetch", vi.fn(async () => err(401, "Unauthorized")));
    const r = await runTelegramTick(new Date());
    expect(r.revoked).toBe(1);
    expect(h.auditLog.create).toHaveBeenCalledTimes(1);
    const d = h.auditLog.create.mock.calls[0][0].data;
    expect(d.action).toBe("app.telegram_token_revoked");
    expect(JSON.stringify(d)).not.toContain("123:TEST");

    // A week later the same dead token: already reported, token not replaced.
    h.auditLog.create.mockClear();
    h.auditLog.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() + 1000) });
    await runTelegramTick(new Date(Date.now() + 8 * 24 * 3600 * 1000));
    expect(h.auditLog.create).not.toHaveBeenCalled();
  });

  it("a token that is alive writes nothing", async () => {
    h.store.findMany.mockImplementation(async (a: { where: { OR?: unknown } }) => (a.where.OR ? [] : [{ id: "s1", tenantId: "t1", tgBotId: "777" }]));
    vi.stubGlobal("fetch", vi.fn(async () => ok({ id: 777, username: "b" })));
    const r = await runTelegramTick(new Date());
    expect(r.tokenChecked).toBe(1);
    expect(r.revoked).toBe(0);
    expect(h.auditLog.create).not.toHaveBeenCalled();
  });

  it("never throws when the database fails", async () => {
    h.store.findMany.mockRejectedValue(new Error("db down"));
    vi.stubGlobal("fetch", vi.fn());
    await expect(runTelegramTick(new Date())).resolves.toBeTruthy();
  });
});
