import { beforeEach, describe, expect, it, vi } from "vitest";

// The actor bridge: an MCP call acts as the token's person in the token's workspace, with the role read from Membership. The session, the
// cookie jar and the database are replaced; what is tested is the part that is ours.

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  cookieGet: vi.fn(),
  membershipFindMany: vi.fn(),
  replyToComment: vi.fn(),
  auditCreate: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: h.auth, ensureWorkspace: vi.fn(), MAX_FAILURES: 5, WINDOW_MS: 1000 }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: h.cookieGet }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { membership: { findMany: h.membershipFindMany }, auditLog: { create: h.auditCreate } } }));
vi.mock("@/lib/i18n", async (orig) => ({ ...(await orig<typeof import("@/lib/i18n")>()), getLang: async () => "en" }));
vi.mock("@/lib/publishers/instagram-engage", () => ({ replyToComment: h.replyToComment, sendInstagramDM: vi.fn(), setCommentHidden: vi.fn(), deleteIgComment: vi.fn() }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: vi.fn() }));

import { currentWorkspace, listWorkspaces } from "@/app/app/data";
import { replyToCommentAction } from "@/app/app/actions";
import { currentActor, withActor } from "@/lib/mcp/actor";

const tenant = (id: string) => ({ id, slug: id, name: id, whatsappNumber: null, kind: "MERCHANT", kindChosen: true });
const rows = [
  { role: "VIEWER", createdAt: new Date(1), tenant: tenant("t-old") },
  { role: "OWNER", createdAt: new Date(2), tenant: tenant("t-new") },
];

beforeEach(() => {
  vi.resetAllMocks();
  h.membershipFindMany.mockImplementation(async ({ where }: { where: { userId: string } }) => (where.userId === "u1" ? rows : []));
  h.auth.mockResolvedValue({ user: { id: "session-user" } });
  h.cookieGet.mockReturnValue({ value: "t-old" });
});

describe("withActor", () => {
  it("without an actor the session and cookie decide, as before", async () => {
    h.auth.mockResolvedValue({ user: { id: "u1" } });
    const ws = await currentWorkspace();
    expect(ws?.id).toBe("t-old");
    expect(h.auth).toHaveBeenCalled();
  });

  it("with an actor, returns exactly that tenant with the Membership role, ignoring session and cookie", async () => {
    const ws = await withActor({ userId: "u1", tenantId: "t-new" }, () => currentWorkspace());
    expect(ws).toMatchObject({ id: "t-new", role: "OWNER" });
    expect(h.auth).not.toHaveBeenCalled();
    expect(h.cookieGet).not.toHaveBeenCalled();
    expect(await withActor({ userId: "u1", tenantId: "t-new" }, () => listWorkspaces())).toHaveLength(2);
  });

  it("a user without membership of that tenant gets null", async () => {
    expect(await withActor({ userId: "u1", tenantId: "t-other" }, () => currentWorkspace())).toBeNull();
    expect(await withActor({ userId: "nobody", tenantId: "t-new" }, () => currentWorkspace())).toBeNull();
  });

  it("parallel actors do not leak into each other", async () => {
    const run = (tenantId: string, ms: number) =>
      withActor({ userId: "u1", tenantId }, async () => {
        await new Promise((r) => setTimeout(r, ms));
        return [currentActor()?.tenantId, (await currentWorkspace())?.id];
      });
    const [a, b] = await Promise.all([run("t-old", 15), run("t-new", 1)]);
    expect(a).toEqual(["t-old", "t-old"]);
    expect(b).toEqual(["t-new", "t-new"]);
    expect(currentActor()).toBeUndefined();
  });

  it("replyToCommentAction runs as the actor's workspace", async () => {
    h.replyToComment.mockResolvedValue({ ok: true });
    const r = await withActor({ userId: "u1", tenantId: "t-new" }, () => replyToCommentAction("IG", "c1", "thanks"));
    expect(r).toEqual({ ok: true });
    expect(h.replyToComment).toHaveBeenCalledWith("t-new", "c1", "thanks");
    expect(h.auditCreate).toHaveBeenCalled();
    // A viewer-role membership is refused by the same action.
    const denied = await withActor({ userId: "u1", tenantId: "t-old" }, () => replyToCommentAction("IG", "c2", "hi"));
    expect(denied.ok).toBe(false);
    expect(h.replyToComment).toHaveBeenCalledTimes(1);
  });
});
