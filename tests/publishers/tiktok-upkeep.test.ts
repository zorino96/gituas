import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(async (_a: unknown) => ({})),
}));
vi.mock("@/lib/db", () => ({ db: { oAuthCredential: { findMany: m.findMany, update: m.update } } }));
vi.mock("@/lib/vault", () => ({
  vaultDecrypt: (s: string) => s.replace(/^enc:/, ""),
  vaultEncrypt: (s: string) => `enc:${s}`,
}));

import { tiktokUpkeep } from "@/lib/publishers/tiktok-upkeep";

const now = new Date("2026-12-06T00:00:00Z");
const row = (id: string) => ({ id, tenantId: "t1", refreshTokenEncrypted: "enc:OLD-REFRESH", scopes: ["video.publish", "app:production"], expiresAt: new Date(now.getTime() - 3_600_000) });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TIKTOK_CLIENT_KEY = "k";
  process.env.TIKTOK_CLIENT_SECRET = "s";
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("tiktokUpkeep", () => {
  it("queries a bounded batch of TikTok rows expiring within 6 h", async () => {
    m.findMany.mockResolvedValue([]);
    await expect(tiktokUpkeep(now)).resolves.toEqual({ checked: 0, refreshed: 0, failed: 0 });
    const q = m.findMany.mock.calls[0][0];
    expect(q.where.provider).toBe("TIKTOK");
    expect(q.take).toBe(50);
    expect(q.where.expiresAt.lt.getTime()).toBe(now.getTime() + 6 * 3_600_000);
  });

  it("refreshes, stores the rotated tokens, and counts failures without throwing", async () => {
    m.findMany.mockResolvedValue([row("a"), row("b")]);
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      n++;
      return n === 1
        ? new Response(JSON.stringify({ access_token: "NEW", refresh_token: "ROT", expires_in: 86400 }), { status: 200 })
        : new Response(JSON.stringify({ error: "server_error" }), { status: 500 });
    }));
    const r = await tiktokUpkeep(now);
    expect(r).toEqual({ checked: 2, refreshed: 1, failed: 1 });
    const data = (m.update.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data.tokenEncrypted).toBe("enc:NEW");
    expect(data.refreshTokenEncrypted).toBe("enc:ROT");
    expect(m.update).toHaveBeenCalledTimes(1);
  });

  it("survives a network error and never logs a token", async () => {
    m.findMany.mockResolvedValue([row("a")]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    const r = await tiktokUpkeep(now);
    expect(r).toMatchObject({ failed: 1, refreshed: 0 });
    expect(JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls)).not.toContain("OLD-REFRESH");
  });
});
