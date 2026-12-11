import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ws: null as any, user: "u1" as string | null, enabled: true }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => h.ws }));
vi.mock("@/auth", () => ({ auth: async () => (h.user ? { user: { id: h.user } } : null) }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/chat/enabled", () => ({ chatEnabled: () => h.enabled }));

import { actorFromSession } from "@/lib/chat/session";

beforeEach(() => {
  h.user = "u1";
  h.enabled = true;
  h.ws = { id: "t1", name: "Shop", kind: "MERCHANT", role: "MEMBER" };
});

describe("who may use the chat", () => {
  it("lets the staff role in, with its role on the actor so the tool list is cut", async () => {
    const r = await actorFromSession();
    expect(r).toMatchObject({ ok: true, actor: { tenantId: "t1", userId: "u1", role: "MEMBER", kind: "shop" } });
  });
  it("lets owners and admins in", async () => {
    for (const role of ["OWNER", "ADMIN"]) {
      h.ws = { ...h.ws, role };
      expect((await actorFromSession()).ok).toBe(true);
    }
  });
  it("still needs a sign-in and a shop", async () => {
    h.user = null;
    expect(await actorFromSession()).toMatchObject({ ok: false, code: "signin" });
    h.user = "u1";
    h.ws = { ...h.ws, kind: "OTHER" };
    expect(await actorFromSession()).toMatchObject({ ok: false, code: "forbidden" });
  });
});
