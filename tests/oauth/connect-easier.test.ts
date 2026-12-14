import { beforeEach, describe, expect, it, vi } from "vitest";

// Connecting made easier: no forced Instagram password on a first connect, a note for whoever comes back unfinished, a link for another
// device, and two audit rows that tell where people stop.

const m = vi.hoisted(() => ({
  db: {
    oAuthState: { create: vi.fn(), findUnique: vi.fn() },
    oAuthCredential: { count: vi.fn() },
    tenant: { findUnique: vi.fn(), findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
  },
  actor: vi.fn(),
  linkRoom: vi.fn(),
  createLink: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: m.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })) }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: vi.fn(async () => ({ id: "t1", role: "OWNER", kind: "MERCHANT" })) }));
vi.mock("@/lib/platform/coming-soon-facts", () => ({ loadSoonFacts: vi.fn(async () => ({})) }));
vi.mock("@/lib/chat/session", () => ({ actorFromSession: m.actor }));
vi.mock("@/lib/mcp/links", () => ({ linkRoom: m.linkRoom, createLink: m.createLink }));

import { GET as callback } from "@/app/api/oauth/[provider]/callback/route";
import { GET as start } from "@/app/api/oauth/[provider]/start/route";
import { forgetStarted, rememberStarted, STARTED_FOR_MS, unfinishedIn } from "@/app/app/assistant/connect-resume";
import { deviceLinkAction } from "@/app/app/assistant/device-link-action";
import { isInAppBrowser } from "@/app/login/in-app";
import { deviceOf } from "@/lib/oauth/connect-steps";

const IPHONE_IG = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Instagram 400.0";
const ctx = (provider: string) => ({ params: Promise.resolve({ provider }) });
const go = async (query = "", provider = "meta_instagram") =>
  new URL((await start(new Request(`https://gituas.com/api/oauth/${provider}/start?next=/app/assistant${query}`, { headers: { "user-agent": IPHONE_IG } }), ctx(provider))).headers.get("location")!);

beforeEach(() => {
  vi.resetAllMocks();
  process.env.INSTAGRAM_APP_ID = "ig1";
  process.env.MCP_ENABLED = "1";
  delete process.env.MCP_TENANTS;
  m.db.oAuthState.create.mockResolvedValue({});
  m.db.auditLog.create.mockResolvedValue({});
  m.db.oAuthCredential.count.mockResolvedValue(0);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("the Instagram sign-in", () => {
  it("is not forced on a first connect", async () => {
    const to = await go();
    expect(to.hostname).toBe("www.instagram.com");
    expect(to.searchParams.has("force_reauth")).toBe(false);
  });
  it("is forced for another account, for a workspace that already has one, and when that cannot be read", async () => {
    expect((await go("&switch=1")).searchParams.get("force_reauth")).toBe("true");
    m.db.oAuthCredential.count.mockResolvedValue(1);
    expect((await go()).searchParams.get("force_reauth")).toBe("true");
    m.db.oAuthCredential.count.mockRejectedValue(new Error("down"));
    expect((await go()).searchParams.get("force_reauth")).toBe("true");
  });
});

describe("where people stop", () => {
  it("writes a row when a connect starts, and still connects when the row cannot be written", async () => {
    await go();
    expect(m.db.auditLog.create.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", action: "integrations.connect_started", metadata: { provider: "META_INSTAGRAM", device: "iphone", inApp: true } });
    m.db.auditLog.create.mockRejectedValue(new Error("down"));
    expect((await go()).hostname).toBe("www.instagram.com");
  });
  const back = (q: string) => callback(new Request(`https://gituas.com/api/oauth/meta_facebook/callback?${q}`), ctx("meta_facebook"));
  it("writes our own code when the platform sends them back without a connect, and lands where they started", async () => {
    m.db.oAuthState.findUnique.mockResolvedValue({ redirectTo: "/app/assistant", tenantId: "t1", userId: "u1" });
    const res = await back("state=S&error=access_denied&error_description=secret");
    expect(res.headers.get("location")).toBe("https://gituas.com/app/assistant?error=access_denied");
    const row = m.db.auditLog.create.mock.calls[0][0].data;
    expect(row).toMatchObject({ tenantId: "t1", action: "integrations.connect_stopped", metadata: { provider: "META_FACEBOOK", code: "access_denied" } });
    expect(JSON.stringify(row)).not.toContain("secret");
  });
  it("writes nothing for an unknown state", async () => {
    m.db.oAuthState.findUnique.mockResolvedValue(null);
    await back("state=made-up&error=access_denied");
    expect(m.db.auditLog.create).not.toHaveBeenCalled();
  });
  it("tells the device kinds apart, with the sign-in page's own list of in-app browsers", () => {
    for (const ua of [IPHONE_IG, "Mozilla/5.0 (Linux; Android 16; wv) FBAV/500", "Mozilla/5.0 (Windows NT 10.0) Chrome/150", ""]) expect(deviceOf(ua).inApp).toBe(isInAppBrowser(ua));
    expect(deviceOf("Mozilla/5.0 (Linux; Android 16)").device).toBe("android");
    expect(deviceOf(null)).toEqual({ device: "computer", inApp: false });
  });
});

describe("coming back unfinished", () => {
  const none = { facebook: false, instagram: false, tiktok: false, youtube: false };
  const box = () => {
    const d = new Map<string, string>();
    return { getItem: (k: string) => d.get(k) ?? null, setItem: (k: string, v: string) => void d.set(k, v), removeItem: (k: string) => void d.delete(k) };
  };
  it("names the platform until it is connected, dismissed or old", () => {
    const s = box();
    expect(unfinishedIn(s, none, 1e9)).toBeNull();
    rememberStarted(s, "FB", 1e9);
    expect(unfinishedIn(s, none, 1e9 + 5000)).toBe("FB");
    expect(unfinishedIn(s, { ...none, facebook: true }, 1e9 + 5000)).toBeNull();
    expect(unfinishedIn(s, none, 1e9 + STARTED_FOR_MS + 1)).toBeNull();
    forgetStarted(s);
    expect(unfinishedIn(s, none, 1e9 + 5000)).toBeNull();
  });
  it("ignores a broken or made-up row", () => {
    for (const v of ["x", "{}", '{"p":"constructor","at":1}', '{"p":"FB"}', "null"]) {
      const s = box();
      s.setItem("gm_connect_started", v);
      expect(unfinishedIn(s, none, 1)).toBeNull();
    }
  });
});

describe("finish on another device", () => {
  const who = (role: string) => m.actor.mockResolvedValue({ ok: true, actor: { tenantId: "t1", userId: "u1", role } });
  it("makes a link for this person and workspace, with a picture of it", async () => {
    who("OWNER");
    m.linkRoom.mockResolvedValue(3);
    m.createLink.mockResolvedValue({ url: "https://gituas.com/mcp-link/connect?t=" + "a".repeat(76), expiresAt: new Date() });
    const r = await deviceLinkAction();
    expect(m.createLink).toHaveBeenCalledWith({ purpose: "connect", userId: "u1", tenantId: "t1", payload: { from: "device" } });
    if (!r.ok) throw new Error("no link");
    expect(r.qr.path).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
    expect(r.qr.size).toBeGreaterThan(40);
  });
  it("refuses a person who may not connect, a signed-out one, and too many links", async () => {
    who("VIEWER");
    expect(await deviceLinkAction()).toEqual({ ok: false, code: "failed" });
    m.actor.mockResolvedValue({ ok: false, code: "session" });
    expect(await deviceLinkAction()).toEqual({ ok: false, code: "failed" });
    who("OWNER");
    m.linkRoom.mockResolvedValue(0);
    expect(await deviceLinkAction()).toEqual({ ok: false, code: "busy" });
    expect(m.createLink).not.toHaveBeenCalled();
  });
});
