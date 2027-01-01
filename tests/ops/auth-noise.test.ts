// What a stranger's request makes Auth.js log is not a fault; a real sign-in fault is told under its Auth.js type, and a TikTok permission
// that is over is told as a reconnect, once a day for each credential.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reportFault: vi.fn(), createMany: vi.fn(), findUnique: vi.fn() }));
vi.mock("@/lib/ops/fault", () => ({ reportFault: h.reportFault, reportingFault: () => false, faultsOn: () => true, scrubKey: (s: string) => s }));
vi.mock("@/lib/db", () => ({ db: { modelOverlay: { createMany: h.createMany }, oAuthCredential: { findUnique: h.findUnique } } }));

import { CallbackRouteError, InvalidCheck, InvalidProvider, MissingSecret, OAuthCallbackError, UnknownAction } from "@auth/core/errors";

import { catchConsole, lineFault } from "@/lib/ops/catch-all";
import { watchCallbacks } from "@/lib/ops/auth-noise";
import { tellReconnect } from "@/lib/ops/tiktok-reconnect";

/** As the built server has them: the class name is one letter, the Auth.js type stays. */
const minified = <T extends Error>(e: T): T => Object.assign(e, { name: "w" });
const noIssuer = (parameters: URLSearchParams) =>
  new CallbackRouteError(Object.assign(new Error('response parameter "iss" (issuer) missing', { cause: { parameters } }), { code: "OAUTH_INVALID_RESPONSE" }) as never, { provider: "google" } as never);

beforeEach(() => {
  h.reportFault.mockReset();
  h.createMany.mockReset().mockResolvedValue({ count: 1 });
  h.findUnique.mockReset().mockResolvedValue({ tenantId: "t1" });
});

describe("Auth.js errors", () => {
  it("leaves out what a stranger's request causes by itself", () => {
    expect(lineFault([minified(new UnknownAction("Cannot parse action at /api/auth/.env"))])).toBeNull();
    expect(lineFault([minified(new UnknownAction("Unsupported action"))])).toBeNull();
    expect(lineFault([noIssuer(new URLSearchParams())])).toBeNull();
    expect(lineFault([minified(new InvalidProvider("Callback for provider type (credentials) is not supported"))])).toBeNull();
  });

  it("tells a real one, with its Auth.js type", () => {
    expect(lineFault([minified(new InvalidCheck("state value could not be parsed"))])?.key).toBe("log auth InvalidCheck");
    expect(lineFault([noIssuer(new URLSearchParams("code=abc"))])?.key).toBe("log auth CallbackRouteError OAUTH_INVALID_RESPONSE");
    expect(lineFault([minified(new OAuthCallbackError("OAuth Provider returned an error", { error: "invalid_scope" } as never))])?.key).toBe("log auth OAuthCallbackError");
    expect(lineFault([minified(new MissingSecret("Please define a secret"))])?.key).toBe("log auth MissingSecret");
    expect(lineFault([minified(new InvalidProvider("Something else"))])?.key).toBe("log auth InvalidProvider");
  });

  it("knows a callback that arrived with no parameters at all", async () => {
    watchCallbacks();
    const seen: (string | null)[] = [];
    const server = createServer((_req, res) => {
      void Promise.resolve().then(() => {
        seen.push(lineFault([minified(new InvalidCheck("state value could not be parsed"))])?.key ?? null);
        res.end();
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/callback/google`;
    for (const url of [base, `${base}?code=abc&state=def`]) await fetch(url);
    server.close();
    expect(seen).toEqual([null, "log auth InvalidCheck"]);
  });
});

describe("a TikTok permission that is over", () => {
  it("is told as a reconnect, not as a server fault", async () => {
    const target = { error: vi.fn() };
    catchConsole(target);
    target.error("[tiktok] refresh failed (production app) for credential cred_one: invalid_grant Refresh token is invalid or expired.");
    await vi.waitFor(() => expect(h.reportFault).toHaveBeenCalledTimes(1));
    expect(h.reportFault.mock.calls[0][0]).toMatchObject({ tenantId: "t1", text: expect.stringContaining("تیکتۆک") });
    expect(h.reportFault.mock.calls[0][0].key).toMatch(/^tiktok reconnect [a-z]{10}$/);
  });

  it("is told once a day for each credential, also after a restart", async () => {
    const day = Date.UTC(2026, 11, 30, 9);
    await tellReconnect("cred_two", day);
    await tellReconnect("cred_two", day + 3_600_000);
    expect(h.reportFault).toHaveBeenCalledTimes(1);
    await tellReconnect("cred_two", day + 86_400_000);
    expect(h.reportFault).toHaveBeenCalledTimes(2);
    h.createMany.mockResolvedValue({ count: 0 });
    await tellReconnect("cred_three", day);
    expect(h.reportFault).toHaveBeenCalledTimes(2);
  });
});
