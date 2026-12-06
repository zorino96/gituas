import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { oAuthCredential: { findFirst: vi.fn(async () => ({ tokenEncrypted: "enc:T", expiresAt: null })) } },
}));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s.replace(/^enc:/, ""), vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/oauth/account-scope", () => ({ accountWhere: () => ({}) }));

import { fetchTikTokPostStatus } from "@/lib/publishers/tiktok";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("tiktok publisher fetch safety", () => {
  it("a 502 with an HTML body resolves to an error, never throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
    const r = await fetchTikTokPostStatus("t1", "p1");
    expect(r).toHaveProperty("error");
  });

  it("a never-resolving fetch ends within the timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_u: string, init: RequestInit) =>
          new Promise((_res, rej) => {
            init.signal!.addEventListener("abort", () => rej(new Error("aborted")));
          }),
      ),
    );
    const t0 = Date.now();
    const r = await fetchTikTokPostStatus("t1", "p1");
    expect(r).toHaveProperty("error");
    expect(Date.now() - t0).toBeLessThan(17_000);
  }, 20_000);
});
