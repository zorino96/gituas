import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ update: vi.fn(async (_a: { data: Record<string, unknown> }) => ({})) }));
vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { update: m.update } } }));
vi.mock("@/lib/vault", () => ({
  vaultDecrypt: (s: string) => s.replace(/^enc:/, ""),
  vaultEncrypt: (s: string) => `enc:${s}`,
}));

import { refreshTikTokToken } from "@/lib/publishers/tiktok-token";
import { activeTikTokApp, tiktokAppOf, withTikTokAppMarker } from "@/lib/oauth/tiktok-app";

const KEYS = ["TIKTOK_SANDBOX", "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "TIKTOK_SANDBOX_CLIENT_KEY", "TIKTOK_SANDBOX_CLIENT_SECRET"] as const;
const saved: Record<string, string | undefined> = {};
const fetchMock = vi.fn();

const ok = (extra: object = {}) => ({ ok: true, status: 200, json: async () => ({ access_token: "NEW", refresh_token: "ROT", expires_in: 86400, ...extra }) });
const fail = (error: string, status = 400) => ({ ok: false, status, json: async () => ({ error, error_description: "nope" }) });
const keyUsed = (call: number) => new URLSearchParams(fetchMock.mock.calls[call]![1].body as string).get("client_key");

const cred = (scopes?: string[]) => ({ id: "c1", refreshTokenEncrypted: "enc:OLD", scopes });

beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.TIKTOK_CLIENT_KEY = "prod-key";
  process.env.TIKTOK_CLIENT_SECRET = "prod-secret";
  process.env.TIKTOK_SANDBOX_CLIENT_KEY = "sbx-key";
  process.env.TIKTOK_SANDBOX_CLIENT_SECRET = "sbx-secret";
  fetchMock.mockReset();
  m.update.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("TikTok refresh uses the key of the app that issued the token", () => {
  it("marker sandbox: only the sandbox key, one call", async () => {
    fetchMock.mockResolvedValueOnce(ok());
    expect(await refreshTikTokToken(cred(["video.publish", "gituas:app=sandbox"]))).toBe("NEW");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(keyUsed(0)).toBe("sbx-key");
  });

  it("marker production: only the production key, and no retry when it is refused", async () => {
    fetchMock.mockResolvedValueOnce(fail("invalid_client"));
    expect(await refreshTikTokToken(cred(["gituas:app=production"]))).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(keyUsed(0)).toBe("prod-key");
    expect(m.update).not.toHaveBeenCalled();
  });

  it("unmarked: production works first time and the marker is recorded", async () => {
    fetchMock.mockResolvedValueOnce(ok());
    expect(await refreshTikTokToken(cred(["video.publish"]))).toBe("NEW");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(keyUsed(0)).toBe("prod-key");
    expect(m.update.mock.calls[0]![0].data.scopes).toEqual(["video.publish", "gituas:app=production"]);
  });

  it("unmarked: production refused as the wrong client, then the sandbox key works", async () => {
    fetchMock.mockResolvedValueOnce(fail("invalid_client")).mockResolvedValueOnce(ok());
    expect(await refreshTikTokToken(cred(["video.publish"]))).toBe("NEW");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(keyUsed(0)).toBe("prod-key");
    expect(keyUsed(1)).toBe("sbx-key");
    expect(m.update.mock.calls[0]![0].data.scopes).toEqual(["video.publish", "gituas:app=sandbox"]);
  });

  it("unmarked: an invalid refresh token is retried once with the sandbox key; both failing gives null and keeps the row", async () => {
    fetchMock.mockResolvedValueOnce(fail("invalid_grant")).mockResolvedValueOnce(fail("invalid_grant"));
    expect(await refreshTikTokToken(cred([]))).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("unmarked: a server error or network failure is not retried with the other key", async () => {
    fetchMock.mockResolvedValueOnce(fail("server_error", 500));
    expect(await refreshTikTokToken(cred([]))).toBeNull();
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    expect(await refreshTikTokToken(cred([]))).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("unmarked without a sandbox key: one call only", async () => {
    delete process.env.TIKTOK_SANDBOX_CLIENT_KEY;
    fetchMock.mockResolvedValueOnce(fail("invalid_client"));
    expect(await refreshTikTokToken(cred([]))).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("writes back the rotated refresh token and never logs secrets or tokens", async () => {
    fetchMock.mockResolvedValueOnce(ok());
    await refreshTikTokToken(cred(["gituas:app=production"]));
    const data = m.update.mock.calls[0]![0].data;
    expect(data.refreshTokenEncrypted).toBe("enc:ROT");
    expect(data.tokenEncrypted).toBe("enc:NEW");
    // marker already there: scopes are left alone
    expect(data.scopes).toBeUndefined();

    fetchMock.mockResolvedValueOnce(fail("invalid_client"));
    await refreshTikTokToken(cred(["gituas:app=sandbox"]));
    const logged = JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls);
    for (const secret of ["prod-secret", "sbx-secret", "OLD", "NEW"]) expect(logged).not.toContain(secret);
  });

  it("returns null without a refresh token", async () => {
    expect(await refreshTikTokToken({ id: "c1", refreshTokenEncrypted: null, scopes: [] })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("TikTok app marker helpers", () => {
  it("activeTikTokApp follows TIKTOK_SANDBOX", () => {
    expect(activeTikTokApp({})).toBe("production");
    expect(activeTikTokApp({ TIKTOK_SANDBOX: "0" })).toBe("production");
    expect(activeTikTokApp({ TIKTOK_SANDBOX: "1" })).toBe("sandbox");
  });
  it("withTikTokAppMarker keeps one marker and tiktokAppOf reads it back", () => {
    const a = withTikTokAppMarker(["video.publish"], "sandbox");
    expect(tiktokAppOf(a)).toBe("sandbox");
    const b = withTikTokAppMarker(a, "production");
    expect(b).toEqual(["video.publish", "gituas:app=production"]);
    expect(tiktokAppOf(["video.publish"])).toBeNull();
  });
});
