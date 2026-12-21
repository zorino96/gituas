import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared send path: a TELEGRAM job goes through the Bot API only, and a dead bot never pauses the store's other platforms.

const db = vi.hoisted(() => ({
  outboxJob: { updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  threadPause: { count: vi.fn() },
  conversationMessage: { update: vi.fn(), count: vi.fn() },
  order: { count: vi.fn() },
  store: { update: vi.fn() },
  oAuthCredential: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/vault", () => ({ vaultEncrypt: (s: string) => `enc(${s})`, vaultDecrypt: (s: string) => s.replace(/^enc\((.*)\)$/, "$1") }));

const TOKEN = "123:TEST";
const reply = (status: number, body: unknown) => vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify(body), { status }));
const urls = (f: ReturnType<typeof reply>) => f.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TELEGRAM_ENABLED", "1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("sendDm", () => {
  it("a TELEGRAM account sends through api.telegram.org and never touches Graph", async () => {
    const f = reply(200, { ok: true, result: { message_id: 5 } });
    vi.stubGlobal("fetch", f);
    const { sendDm } = await import("@/lib/shop/meta-client");
    const r = await sendDm({ platform: "TELEGRAM", accountId: "123", token: TOKEN }, "42", { text: "hi" });
    expect(r).toMatchObject({ ok: true, id: "5" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(urls(f)[0]).toContain("https://api.telegram.org/");
    expect(urls(f).some((u) => u.includes("graph.facebook.com"))).toBe(false);
  });

  it("a Facebook account still sends through Graph", async () => {
    const f = reply(200, { message_id: "m1", recipient_id: "u1" });
    vi.stubGlobal("fetch", f);
    const { sendDm } = await import("@/lib/shop/meta-client");
    await sendDm({ platform: "META_FACEBOOK", accountId: "p1", token: "tok" }, "u1", { text: "hi" });
    expect(urls(f)[0]).toContain("graph.facebook.com");
    expect(urls(f)[0]).not.toContain("api.telegram.org");
  });
});

describe("accountFor", () => {
  it("TELEGRAM: the bot token from its own credential, null without a bot or credential", async () => {
    const { accountFor } = await import("@/lib/shop/meta-client");
    db.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: `enc(${TOKEN})` });
    expect(await accountFor({ tenantId: "t1", fbPageId: null, igUserId: null, tgBotId: "123" }, "TELEGRAM")).toEqual({ platform: "TELEGRAM", accountId: "123", token: TOKEN });
    expect(db.oAuthCredential.findFirst.mock.calls[0][0].where).toMatchObject({ tenantId: "t1", provider: "TELEGRAM", providerAccountId: "123" });
    expect(await accountFor({ tenantId: "t1", fbPageId: null, igUserId: null, tgBotId: null }, "TELEGRAM")).toBeNull();
    db.oAuthCredential.findFirst.mockResolvedValue(null);
    expect(await accountFor({ tenantId: "t1", fbPageId: null, igUserId: null, tgBotId: "123" }, "TELEGRAM")).toBeNull();
  });

  it("TELEGRAM: null while the flag is off", async () => {
    vi.stubEnv("TELEGRAM_ENABLED", "");
    db.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: `enc(${TOKEN})` });
    const { accountFor } = await import("@/lib/shop/meta-client");
    expect(await accountFor({ tenantId: "t1", fbPageId: null, igUserId: null, tgBotId: "123" }, "TELEGRAM")).toBeNull();
  });

  it("Facebook keeps its own lookup", async () => {
    const { accountFor } = await import("@/lib/shop/meta-client");
    db.oAuthCredential.findFirst.mockResolvedValue({ id: "c1", tokenEncrypted: "enc(fbtok)", expiresAt: null });
    expect(await accountFor({ tenantId: "t1", fbPageId: "p1", igUserId: null }, "META_FACEBOOK")).toEqual({ platform: "META_FACEBOOK", accountId: "p1", token: "fbtok" });
    expect(db.oAuthCredential.findFirst.mock.calls[0][0].where).toMatchObject({ provider: "META_FACEBOOK", providerAccountId: "p1" });
  });
});

describe("runJob", () => {
  const job = (platform: string) => ({
    id: "j1", kind: "DM_ANSWER", status: "PENDING", attempts: 0, messageId: "m1", storeId: "s1", recipientId: "42", createdAt: new Date(),
    payload: { recipientId: "42", message: { text: "hi" } },
    store: { id: "s1", tenantId: "t1", fbPageId: "fb1", igUserId: "ig1", waPhoneNumberId: null, tgBotId: "123", automationEnabled: true },
    message: { platform, channelType: "DM" },
  });
  const updates = () => db.outboxJob.update.mock.calls.map((c) => c[0]);
  const pausedWrites = () => db.store.update.mock.calls.filter((c) => JSON.stringify(c[0]).includes("pausedReason"));

  beforeEach(() => {
    db.outboxJob.updateMany.mockResolvedValue({ count: 1 });
    db.threadPause.count.mockResolvedValue(0);
  });

  it("TELEGRAM job without a credential is SKIPPED telegram_disconnected and pauses nothing", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("TELEGRAM"));
    db.oAuthCredential.findFirst.mockResolvedValue(null);
    await runJob("j1", { immediate: true });
    expect(updates()).toHaveLength(1);
    expect(updates()[0].data).toMatchObject({ status: "SKIPPED", lastError: "telegram_disconnected" });
    expect(pausedWrites()).toHaveLength(0);
  });

  it("TELEGRAM job with a revoked token (401) is SKIPPED and pauses nothing", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("TELEGRAM"));
    db.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: `enc(${TOKEN})` });
    vi.stubGlobal("fetch", reply(401, { ok: false, error_code: 401, description: "Unauthorized" }));
    await runJob("j1", { immediate: true });
    expect(updates()).toHaveLength(1);
    expect(updates()[0].data).toMatchObject({ status: "SKIPPED" });
    expect(String(updates()[0].data.lastError)).toMatch(/^token: /);
    expect(String(updates()[0].data.lastError)).not.toContain(TOKEN);
    expect(pausedWrites()).toHaveLength(0);
  });

  it("TELEGRAM job that sends ends SENT", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("TELEGRAM"));
    db.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: `enc(${TOKEN})` });
    const f = reply(200, { ok: true, result: { message_id: 9 } });
    vi.stubGlobal("fetch", f);
    await runJob("j1", { immediate: true });
    expect(updates()[0].data).toMatchObject({ status: "SENT", sentId: "9" });
    expect(urls(f).every((u) => u.startsWith("https://api.telegram.org/"))).toBe(true);
  });

  it("regression: a Facebook job with a token failure still pauses the store", async () => {
    const { runJob } = await import("@/lib/shop/outbox");
    db.outboxJob.findUnique.mockResolvedValue(job("META_FACEBOOK"));
    db.oAuthCredential.findFirst.mockResolvedValue({ id: "c1", tokenEncrypted: "enc(fbtok)", expiresAt: null });
    vi.stubGlobal("fetch", reply(400, { error: { message: "Invalid OAuth access token", code: 190, type: "OAuthException" } }));
    await runJob("j1", { immediate: true });
    expect(pausedWrites()).toHaveLength(1);
    expect(JSON.stringify(pausedWrites()[0][0])).toContain("token");
  });
});
