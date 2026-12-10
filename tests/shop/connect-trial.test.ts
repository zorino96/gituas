import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: {
    tenant: { findUnique: vi.fn() },
    store: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}));
vi.mock("@/lib/billing/promo", () => ({ claimLaunchPromo: vi.fn() }));
vi.mock("@/lib/billing/free-trial", () => ({ claimTrial: vi.fn(async () => "claimed") }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: vi.fn(async () => null), subscribeWebhooks: vi.fn() }));

import { db } from "@/lib/db";
import { claimTrial } from "@/lib/billing/free-trial";
import { connectStore } from "@/lib/shop/store";

const m = db as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;

beforeEach(() => {
  vi.clearAllMocks();
  m.tenant.findUnique.mockResolvedValue({ kind: "MERCHANT", unlimited: false });
  m.store.findFirst.mockResolvedValue(null);
  m.store.findMany.mockResolvedValue([]);
  m.store.create.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: "PAGE1", igUserId: null });
  m.store.update.mockResolvedValue({ id: "s1", tenantId: "t1", fbPageId: "PAGE1", igUserId: null });
});

describe("connecting an account starts the Free trial", () => {
  it("writes a Facebook Page and an Instagram account into the ledger for the workspace", async () => {
    await connectStore("t1", "META_FACEBOOK", "PAGE1", "Botolio");
    expect(claimTrial).toHaveBeenLastCalledWith("t1", [{ platform: "FB_PAGE", externalId: "PAGE1" }], {});
    await connectStore("t1", "META_INSTAGRAM", "IG1", "@botolio");
    expect(claimTrial).toHaveBeenLastCalledWith("t1", [{ platform: "IG_USER", externalId: "IG1" }], {});
  });

  it("passes who connected on to the trial (one trial per person)", async () => {
    await connectStore("t1", "META_FACEBOOK", "PAGE1", "Botolio", { userId: "u1", personId: "meta:42" });
    expect(claimTrial).toHaveBeenLastCalledWith("t1", [{ platform: "FB_PAGE", externalId: "PAGE1" }], { userId: "u1", personId: "meta:42" });
  });

  it("does nothing for a newsroom workspace", async () => {
    m.tenant.findUnique.mockResolvedValue({ kind: "NEWS", unlimited: false });
    expect(await connectStore("t1", "META_FACEBOOK", "PAGE1", "Page")).toBeNull();
    expect(claimTrial).not.toHaveBeenCalled();
  });
});
