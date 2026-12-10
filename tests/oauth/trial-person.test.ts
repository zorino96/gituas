import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Who connects a Facebook Page is passed to the shop (and so to the Free trial): the Gituas user and the Meta person from /me.
// A failed /me never stops the connect; the trial then rests on the Gituas user id alone.
const db = vi.hoisted(() => ({
  oAuthPageChoice: { findUnique: vi.fn(), delete: vi.fn(async () => ({})) },
  membership: { findUnique: vi.fn(async () => null) },
  tenant: { findUnique: vi.fn(async () => ({ ownerId: "u1" })) },
  oAuthCredential: { upsert: vi.fn(async () => ({})), deleteMany: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/shop/store", () => ({ connectStore: vi.fn(async () => "s1") }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountRoom: vi.fn(async () => ({ ok: true })), AccountLimitError: class extends Error {} }));

import { connectStore } from "@/lib/shop/store";
import { completeFacebookPageChoice, fetchMetaUserId } from "@/lib/oauth/flow";

function graph(me: "ok" | "fail" | "throw") {
  return vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/me/accounts")) return Response.json({ data: [{ id: "PAGE1", name: "Shop", access_token: "PAGETOKEN" }] });
    if (url.includes("/me?fields=id&")) {
      if (me === "throw") throw new Error("network down");
      return me === "ok" ? Response.json({ id: "4242" }) : Response.json({ error: { message: "bad" } }, { status: 400 });
    }
    // The Page's own profile (fetchProviderAccount with the Page token).
    return Response.json({ id: "PAGE1", name: "Shop" });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  db.oAuthPageChoice.findUnique.mockResolvedValue({
    id: "c1",
    tenantId: "t1",
    redirectTo: "/app",
    pages: [{ id: "PAGE1", name: "Shop" }],
    scopes: ["pages_show_list"],
    userTokenEncrypted: "USERTOKEN",
    expiresAt: new Date(Date.now() + 60_000),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("who connects a Facebook Page", () => {
  it("passes the Gituas user and the Meta person on to the shop", async () => {
    vi.stubGlobal("fetch", graph("ok"));
    expect(await completeFacebookPageChoice("c1", ["PAGE1"], "u1")).toEqual({ redirectTo: "/app" });
    expect(connectStore).toHaveBeenCalledWith("t1", "META_FACEBOOK", "PAGE1", "Shop", { userId: "u1", personId: "meta:4242" });
  });

  it("a failed /me still connects, with the Gituas user id only", async () => {
    for (const mode of ["fail", "throw"] as const) {
      vi.stubGlobal("fetch", graph(mode));
      expect(await completeFacebookPageChoice("c1", ["PAGE1"], "u1")).toEqual({ redirectTo: "/app" });
      expect(connectStore).toHaveBeenLastCalledWith("t1", "META_FACEBOOK", "PAGE1", "Shop", { userId: "u1", personId: null });
      expect(db.oAuthCredential.upsert).toHaveBeenCalled();
    }
  });

  it("fetchMetaUserId never throws and accepts only a numeric id", async () => {
    vi.stubGlobal("fetch", graph("throw"));
    expect(await fetchMetaUserId("T")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ id: "not-a-number" })));
    expect(await fetchMetaUserId("T")).toBeNull();
    vi.stubGlobal("fetch", graph("ok"));
    expect(await fetchMetaUserId("T")).toBe("4242");
  });
});
