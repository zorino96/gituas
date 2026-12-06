import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: {
    oAuthCredential: { findMany: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn() },
  },
}));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: vi.fn(() => "old-token"), vaultEncrypt: vi.fn((t: string) => `enc:${t}`) }));

import { db } from "@/lib/db";
import { igUpkeep } from "@/lib/publishers/ig-upkeep";

const m = db as unknown as {
  oAuthCredential: { findMany: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  auditLog: { create: ReturnType<typeof vi.fn> };
};
const now = new Date("2026-12-06T00:00:00Z");
const row = { id: "c1", tenantId: "t1", providerAccountId: "ig1", tokenEncrypted: "x", expiresAt: new Date(now.getTime() + 4 * 86_400_000) };

describe("igUpkeep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.oAuthCredential.findMany.mockResolvedValue([row]);
  });

  it("stores the fresh token and expiry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ access_token: "new", expires_in: 5184000 }), { status: 200 })));
    const r = await igUpkeep(now);
    expect(r).toEqual({ checked: 1, refreshed: 1, failed: 0 });
    const data = m.oAuthCredential.update.mock.calls[0][0].data;
    expect(data.tokenEncrypted).toBe("enc:new");
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
    expect(m.auditLog.create).not.toHaveBeenCalled();
  });

  it("writes one audit row without the token and does not throw on failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: {} }), { status: 400 })));
    const r = await igUpkeep(now);
    expect(r).toEqual({ checked: 1, refreshed: 0, failed: 1 });
    expect(m.auditLog.create).toHaveBeenCalledTimes(1);
    const d = m.auditLog.create.mock.calls[0][0].data;
    expect(d.action).toBe("integrations.refresh_failed");
    expect(JSON.stringify(d)).not.toContain("old-token");
  });

  it("survives a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    await expect(igUpkeep(now)).resolves.toMatchObject({ failed: 1 });
  });
});
