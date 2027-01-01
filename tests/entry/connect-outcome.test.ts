import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Entry audit E2, E3, E7, bg-9, E8: a connect says what it did not give, and never says "connected" for nothing.

const m = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    db: {
      oAuthState: { findUnique: fn(), deleteMany: fn() },
      oAuthCredential: { findMany: fn(), upsert: fn(), deleteMany: fn() },
      oAuthPageChoice: { findUnique: fn(), delete: fn() },
      auditLog: { create: fn(), findMany: fn(), findFirst: fn() },
      membership: { findUnique: fn() },
      tenant: { findUnique: fn() },
      tenantUiLang: { findUnique: fn() },
      store: { findFirst: fn(), findMany: fn(), create: fn(), update: fn() },
    },
    push: fn(), subscribe: fn(), accountFor: fn(), room: fn(),
  };
});
vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/lib/push/send", () => ({ sendPush: m.push }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: m.accountFor, subscribeWebhooks: m.subscribe }));
vi.mock("@/lib/billing/promo", () => ({ claimLaunchPromo: vi.fn() }));
vi.mock("@/lib/billing/free-trial", () => ({ claimTrial: vi.fn(async () => "claimed") }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/oauth/account-limit", async (original) => ({ ...(await original<typeof import("@/lib/oauth/account-limit")>()), accountRoom: m.room }));

import { ConnectRefusedError } from "@/lib/oauth/callback-error";
import { completeFacebookPageChoice, completeOAuth } from "@/lib/oauth/flow";
import { connectGaps, missingFeatures } from "@/lib/oauth/gaps";
import { connectStore } from "@/lib/shop/store";

const UP = "https://www.googleapis.com/auth/youtube.upload";
const READ = "https://www.googleapis.com/auth/youtube.readonly";
const actions = () => m.db.auditLog.create.mock.calls.map((c) => `${c[0].data.tenantId}:${c[0].data.action}`);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_GOOGLE_ID", "g");
  vi.stubEnv("AUTH_GOOGLE_SECRET", "s");
  m.db.auditLog.create.mockResolvedValue({});
  m.db.auditLog.findFirst.mockResolvedValue(null);
  m.db.oAuthCredential.upsert.mockResolvedValue({});
  m.db.oAuthCredential.deleteMany.mockResolvedValue({ count: 0 });
  m.db.oAuthState.deleteMany.mockResolvedValue({ count: 1 });
  m.db.oAuthState.findUnique.mockResolvedValue({ provider: "YOUTUBE", tenantId: "t1", userId: "u1", codeVerifier: "v", redirectTo: "/app/settings", expiresAt: new Date(Date.now() + 60_000) });
  m.db.tenant.findUnique.mockResolvedValue({ kind: "MERCHANT", unlimited: false, ownerId: "u1" });
  m.db.tenantUiLang.findUnique.mockResolvedValue({ lang: "en" });
  m.db.store.findFirst.mockResolvedValue(null);
  m.db.store.findMany.mockResolvedValue([]);
  m.db.store.create.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: "PAGE1", igUserId: null });
  m.db.store.update.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: "PAGE1", igUserId: null });
  m.room.mockResolvedValue({ ok: true });
  m.accountFor.mockResolvedValue({ platform: "META_FACEBOOK", accountId: "PAGE1", token: "x" });
  m.subscribe.mockResolvedValue({ ok: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function google(scope: string, channels: { status: number; items?: unknown[] }) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).includes("oauth2.googleapis.com")
      ? new Response(JSON.stringify({ access_token: "a", scope, expires_in: 3600 }))
      : new Response(JSON.stringify({ items: channels.items ?? [] }), { status: channels.status })));
}
const youtube = () => completeOAuth("YOUTUBE", "c", "st", "u1").then(() => "connected", (e) => (e instanceof ConnectRefusedError ? e.code : "other"));

describe("YouTube says connected only when a channel can be used", () => {
  it("saves nothing without a channel, without a permission, or when YouTube does not answer", async () => {
    google(`${UP} ${READ}`, { status: 200 });
    expect(await youtube()).toBe("youtube_no_channel");
    google(UP, { status: 200, items: [{ id: "UC1" }] });
    expect(await youtube()).toBe("youtube_permission");
    google(READ, { status: 200, items: [{ id: "UC1" }] });
    expect(await youtube()).toBe("youtube_permission");
    google(`${UP} ${READ}`, { status: 403 });
    expect(await youtube()).toBe("youtube_failed");
    expect(m.db.oAuthCredential.upsert).not.toHaveBeenCalled();
    expect(m.db.auditLog.create).not.toHaveBeenCalled();
  });
  it("connects a channel with both permissions", async () => {
    google(`${UP} ${READ}`, { status: 200, items: [{ id: "UC1", snippet: { title: "Shop" } }] });
    expect(await youtube()).toBe("connected");
    expect(m.db.oAuthCredential.upsert).toHaveBeenCalledTimes(1);
  });
});

describe("a return address opened a second time by a link scanner, without the person's session", () => {
  it("is refused and leaves the person's own connect usable", async () => {
    google(`${UP} ${READ}`, { status: 200, items: [{ id: "UC1", snippet: { title: "Shop" } }] });
    await expect(completeOAuth("YOUTUBE", "c", "st", null)).rejects.toThrow("Session mismatch");
    await expect(completeOAuth("YOUTUBE", "c", "st", "somebody-else")).rejects.toThrow("Session mismatch");
    expect(m.db.oAuthState.deleteMany).not.toHaveBeenCalled();
    expect(m.db.oAuthCredential.upsert).not.toHaveBeenCalled();
    expect(await youtube()).toBe("connected");
  });
  it("cannot turn a saved account into an error when the row is already gone", async () => {
    google(`${UP} ${READ}`, { status: 200, items: [{ id: "UC1", snippet: { title: "Shop" } }] });
    m.db.oAuthState.deleteMany.mockResolvedValue({ count: 0 });
    expect(await youtube()).toBe("connected");
    expect(m.db.oAuthCredential.upsert).toHaveBeenCalledTimes(1);
  });
});

describe("notifications Meta did not switch on", () => {
  it("are tried twice, then written down for the person", async () => {
    m.subscribe.mockResolvedValue({ ok: false });
    await connectStore("t1", "META_FACEBOOK", "PAGE1", "Shop");
    expect(m.subscribe).toHaveBeenCalledTimes(2);
    expect(actions()).toEqual(["t1:integrations.webhook_failed"]);
  });
  it("say nothing when the second try works", async () => {
    m.subscribe.mockResolvedValueOnce({ ok: false });
    await connectStore("t1", "META_FACEBOOK", "PAGE1", "Shop");
    expect(actions()).toEqual([]);
    expect(m.db.store.update.mock.calls.at(-1)![0].data.webhooksAt).toBeInstanceOf(Date);
  });
});

describe("an account another workspace held", () => {
  beforeEach(() => m.db.store.findFirst.mockResolvedValue({ id: "old", tenantId: "t0", fbPageId: "PAGE1", igUserId: null }));
  it("is written in both workspaces and pushed to the owner who lost it", async () => {
    await connectStore("t1", "META_FACEBOOK", "PAGE1", "Shop");
    expect(actions()).toEqual(["t0:integrations.account_moved_away", "t1:integrations.account_moved_here"]);
    expect(m.push).toHaveBeenCalledTimes(1);
    expect(m.push.mock.calls[0][1]).toMatchObject({ url: "/app/settings", body: expect.stringContaining("Shop") });
    expect(m.push.mock.calls[0][2]).toEqual({ tenantId: "t0" });
  });
  it("is pushed once an hour at most", async () => {
    m.db.auditLog.findFirst.mockResolvedValue({ id: "a1" });
    await connectStore("t1", "META_FACEBOOK", "PAGE1", "Shop");
    expect(m.push).not.toHaveBeenCalled();
  });
});

describe("what a workspace is told", () => {
  const cred = (provider: string, id: string, scopes: string[]) => ({ provider, providerAccountId: id, providerAccountName: id, scopes });
  const event = (action: string, accountId: string, at: number) => ({ action, metadata: { accountId }, createdAt: new Date(at) });
  it("names the permissions left off", () => {
    expect(missingFeatures("META_FACEBOOK", ["pages_manage_posts"])).toEqual(["messages", "comments"]);
    expect(missingFeatures("META_INSTAGRAM", ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_comments"])).toEqual(["messages"]);
    expect(missingFeatures("META_FACEBOOK", [])).toEqual([]);
  });
  it("shows a failed subscription and a moved account until the account is connected again", async () => {
    const full = ["pages_messaging", "pages_manage_engagement", "pages_manage_posts"];
    m.db.oAuthCredential.findMany.mockResolvedValue([cred("META_FACEBOOK", "P1", full), cred("META_FACEBOOK", "P2", full), cred("META_FACEBOOK", "P3", full)]);
    const now = Date.now();
    m.db.auditLog.findMany.mockResolvedValue([
      event("integrations.connected", "P3", now),
      event("integrations.account_moved_away", "P2", now - 10),
      event("integrations.webhook_failed", "P1", now - 20),
      event("integrations.webhook_failed", "P3", now - 25),
      event("integrations.connected", "P1", now - 30),
      event("integrations.connected", "P2", now - 30),
    ]);
    const gaps = await connectGaps("t1");
    expect(gaps.map((g) => [g.accountId, g.notSubscribed, g.movedAway])).toEqual([["P1", true, false], ["P2", false, true]]);
  });
});

describe("the Page chooser over the plan's limit", () => {
  it("keeps the choice, so fewer can be ticked", async () => {
    m.db.oAuthPageChoice.findUnique.mockResolvedValue({ tenantId: "t1", redirectTo: "/app", pages: [], scopes: [], userTokenEncrypted: "u", expiresAt: new Date(Date.now() + 60_000) });
    m.db.membership.findUnique.mockResolvedValue({ role: "OWNER" });
    m.db.oAuthPageChoice.delete.mockResolvedValue({});
    m.room.mockResolvedValue({ ok: false, cap: 2, have: 0 });
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      new Response(JSON.stringify(String(url).includes("/me/accounts") ? { data: [{ id: "p1", name: "One", access_token: "t" }] } : { data: [] }))));
    expect(await completeFacebookPageChoice("c1", ["p1"], "u1")).toEqual({ redirectTo: "/app", limit: 2 });
    expect(m.db.oAuthPageChoice.delete).not.toHaveBeenCalled();
  });
});
