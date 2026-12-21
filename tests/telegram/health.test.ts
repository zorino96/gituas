import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn(), update: vi.fn() },
  oAuthCredential: { findFirst: vi.fn() },
  telegramChat: { findMany: vi.fn() },
  auditLog: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/vault", () => ({ vaultEncrypt: (s: string) => s, vaultDecrypt: () => "123:TEST" }));

import { checkBot, repairWebhook } from "@/lib/telegram/health";

const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
const err = (status: number, description: string) =>
  new Response(JSON.stringify({ ok: false, error_code: status, description }), { status });
const ORIGIN = "https://app.example.com";
const HOOK = `${ORIGIN}/api/webhooks/telegram/777`;

function fetchBy(map: Record<string, () => Response>) {
  return vi.fn(async (url: string) => (map[String(url).split("/").pop() as string] ?? (() => ok(true)))());
}
const me = () => ok({ id: 777, username: "shopbot", is_bot: true });
const info = (o: object) => () => ok({ url: HOOK, pending_update_count: 0, ...o });

beforeEach(() => {
  vi.stubEnv("TELEGRAM_ENABLED", "1");
  vi.stubEnv("TELEGRAM_BUSINESS", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", ORIGIN);
  for (const m of Object.values(h)) for (const f of Object.values(m)) f.mockReset();
  h.store.findFirst.mockResolvedValue({ tenantId: "t1", tgBotId: "777", tgBotUsername: "shopbot", tgWebhookVer: 2, id: "s1" });
  h.store.update.mockResolvedValue({});
  h.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: "x" });
  h.telegramChat.findMany.mockResolvedValue([{ id: "r1", chatId: "-100", kind: "channel", title: "News", canPost: true }]);
  h.auditLog.create.mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("checkBot", () => {
  it("ok when the webhook is ours and clean", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: me, getWebhookInfo: info({}) }));
    const r = await checkBot("s1");
    expect(r.state).toBe("ok");
    expect(r.username).toBe("shopbot");
    expect(r.allowedUpdatesOk).toBe(true);
    expect(r.channels).toEqual([{ id: "r1", title: "News", canPost: true }]);
  });

  it("token_revoked on 401", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: () => err(401, "Unauthorized") }));
    expect((await checkBot("s1")).state).toBe("token_revoked");
  });

  it("webhook_missing when no url is set", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: me, getWebhookInfo: info({ url: "" }) }));
    expect((await checkBot("s1")).state).toBe("webhook_missing");
  });

  it("webhook_other when another service owns the bot", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: me, getWebhookInfo: info({ url: "https://other.example/hook" }) }));
    expect((await checkBot("s1")).state).toBe("webhook_other");
  });

  it("errors on a fresh last error, ok on an old one", async () => {
    const now = Math.floor(Date.now() / 1000);
    vi.stubGlobal("fetch", fetchBy({ getMe: me, getWebhookInfo: info({ last_error_message: "Wrong response 500", last_error_date: now - 60 }) }));
    const fresh = await checkBot("s1");
    expect(fresh.state).toBe("errors");
    expect(fresh.lastError).toContain("500");
    expect(fresh.lastErrorAt).toBeInstanceOf(Date);
    vi.stubGlobal("fetch", fetchBy({ getMe: me, getWebhookInfo: info({ last_error_message: "Wrong response 500", last_error_date: now - 86400 }) }));
    expect((await checkBot("s1")).state).toBe("ok");
  });

  it("reports an old allowed-updates version", async () => {
    h.store.findFirst.mockResolvedValue({ tenantId: "t1", tgBotId: "777", tgBotUsername: "shopbot", tgWebhookVer: null });
    vi.stubGlobal("fetch", fetchBy({ getMe: me, getWebhookInfo: info({}) }));
    expect((await checkBot("s1")).allowedUpdatesOk).toBe(false);
  });

  it("off with the flag off: no db, no fetch", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await checkBot("s1");
    expect(r.state).toBe("off");
    expect(f).not.toHaveBeenCalled();
  });

  it("off for a tenant outside the canary list", async () => {
    vi.stubEnv("TELEGRAM_TENANTS", "other");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect((await checkBot("s1")).state).toBe("off");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("repairWebhook", () => {
  it("re-sets with the current updates, bumps the version, keeps the token out of the audit", async () => {
    vi.stubEnv("TELEGRAM_BUSINESS", "1");
    const f = vi.fn(async (url: string, init?: { body?: string }) => {
      const m = String(url).split("/").pop();
      if (m === "getMe") return me();
      if (m === "setWebhook") {
        const b = JSON.parse(String(init?.body));
        expect(b.url).toBe(HOOK);
        expect(b.allowed_updates).toContain("my_chat_member");
        expect(b.allowed_updates).toContain("business_message");
        expect(b.secret_token).toMatch(/^[0-9a-f]{64}$/);
      }
      return ok(true);
    });
    vi.stubGlobal("fetch", f);
    const r = await repairWebhook("s1");
    expect(r).toEqual({ ok: true });
    const data = h.store.update.mock.calls[0][0].data;
    expect(data.tgWebhookVer).toBe(3);
    expect(data.tgWebhookSecretHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never rotates a revoked token", async () => {
    const f = fetchBy({ getMe: () => err(401, "Unauthorized") });
    vi.stubGlobal("fetch", f);
    expect(await repairWebhook("s1")).toEqual({ ok: false, code: "token_revoked" });
    expect(f.mock.calls.some((c) => String(c[0]).endsWith("setWebhook"))).toBe(false);
    expect(h.store.update).not.toHaveBeenCalled();
  });

  it("retries the hash write once, then audits the failure", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: me }));
    h.store.update.mockRejectedValue(new Error("db down"));
    const r = await repairWebhook("s1");
    expect(r).toEqual({ ok: false, code: "save_failed" });
    expect(h.store.update).toHaveBeenCalledTimes(2);
    expect(h.auditLog.create.mock.calls[0][0].data.action).toBe("app.telegram_webhook_rotate_failed");
    expect(JSON.stringify(h.auditLog.create.mock.calls)).not.toContain("123:TEST");
  });

  it("a write that works on the retry is a success", async () => {
    vi.stubGlobal("fetch", fetchBy({ getMe: me }));
    h.store.update.mockRejectedValueOnce(new Error("blip")).mockResolvedValueOnce({});
    expect(await repairWebhook("s1")).toEqual({ ok: true });
    expect(h.auditLog.create).not.toHaveBeenCalled();
  });

  it("does nothing with the flag off", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await repairWebhook("s1")).toEqual({ ok: false, code: "off" });
    expect(f).not.toHaveBeenCalled();
    expect(h.store.update).not.toHaveBeenCalled();
  });
});
