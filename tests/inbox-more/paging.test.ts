import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeGraph, fortyFive, TOKEN, type FakeChat, type FakeOptions } from "./fake-graph";

const h = vi.hoisted(() => ({
  lang: "en",
  ws: { id: "t1", slug: "shop", role: "OWNER" } as { id: string; slug: string; role: string } | null,
  db: {
    order: { findMany: vi.fn() },
    conversationMessage: { findMany: vi.fn() },
    oAuthCredential: { findMany: vi.fn(), findFirst: vi.fn() },
  },
  igCred: vi.fn(),
  fbCred: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })), ensureWorkspace: vi.fn() }));
vi.mock("@/lib/workspace/pick", () => ({ pickWorkspace: vi.fn(() => h.ws) }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/publishers/instagram", () => ({ getIgCred: h.igCred, V: "https://ig.example/v1" }));
vi.mock("@/lib/publishers/facebook", () => ({ loadFbCred: h.fbCred, FB_V: "https://fb.example/v1" }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => h.lang };
});

import { loadConnections, loadConversations } from "@/app/app/data";
import { moreConversationsAction, olderMessagesAction } from "@/app/app/messages/more-action";
import { fetchConversations } from "@/lib/publishers/instagram-engage";

let graph: ReturnType<typeof fakeGraph>;
const serve = (chats: FakeChat[], opts: FakeOptions = {}) => {
  graph = fakeGraph("ig1", chats, opts);
  vi.stubGlobal("fetch", graph.fetcher);
};

const rows = [{ provider: "META_INSTAGRAM", providerAccountId: "ig1", providerAccountName: "shop", avatarUrl: null, expiresAt: null, refreshTokenEncrypted: null }];

beforeEach(async () => {
  const { auth } = await import("@/auth");
  vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
  h.ws = { id: "t1", slug: "shop", role: "OWNER" };
  Object.assign(h.db, { membership: { findMany: vi.fn(async () => [{ role: "OWNER", tenant: { id: "t1", slug: "shop" } }]) } });
  h.db.oAuthCredential.findMany.mockResolvedValue(rows);
  h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string } }) => (where.provider === "META_INSTAGRAM" ? rows[0] : null));
  h.db.order.findMany.mockResolvedValue([{ buyerKey: "b26" }]);
  h.db.conversationMessage.findMany.mockResolvedValue([{ authorId: "b44", outcomeReason: "unclear" }]);
  h.igCred.mockResolvedValue({ token: TOKEN, igUserId: "ig1" });
  h.fbCred.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllGlobals());

const conns = () => loadConnections("t1");

describe("45 chats over 3 pages", () => {
  it("are all reachable, 20 a page", async () => {
    serve(fortyFive());
    const first = await loadConversations("t1", await conns());
    expect(first.conversations).toHaveLength(20);
    expect(first.next).toEqual({ IG: "c20" });
    const second = await loadConversations("t1", await conns(), { after: first.next });
    const third = await loadConversations("t1", await conns(), { after: second.next });
    expect(third.next).toEqual({});
    const ids = [first, second, third].flatMap((p) => p.conversations.map((c) => c.id));
    expect(new Set(ids).size).toBe(45);
  });

  it("never more than 6 message calls at once for one account, also with two reads side by side", async () => {
    serve(fortyFive());
    await Promise.all([fetchConversations("t1"), fetchConversations("t1")]);
    expect(graph.seen.most).toBe(6);
  });

  it("other callers get the same shape, and reading on stops at 100 chats", async () => {
    serve(Array.from({ length: 140 }, (_, i) => ({ id: `t_${i}`, buyer: `b${i}`, waiting: false })));
    const plain = await loadConversations("t1", await conns());
    expect(plain.conversations[0]).toMatchObject({ platform: "IG", id: "t_0", participantId: "b0", participantName: "name-b0", withinWindow: true });
    expect(plain.conversations[0].messages.map((m) => m.fromUs)).toEqual([false, true]);
    const all = await loadConversations("t1", await conns(), { until: () => false });
    expect(all.conversations).toHaveLength(100);
    expect(all.next).toEqual({ IG: "c100" });
  });
});

describe("a failing thread and a rate limit", () => {
  it("one thread that fails never fails the page", async () => {
    serve(fortyFive(), { broken: new Set(["t_3"]) });
    const page = await loadConversations("t1", await conns());
    expect(page.errors).toEqual([]);
    expect(page.conversations).toHaveLength(19);
    expect(page.unreadable).toBe(1);
  });

  it("a rate limit on a thread keeps what was read and asks for the same page again", async () => {
    serve(fortyFive(), { limited: new Set(["t_30"]) });
    const first = await loadConversations("t1", await conns());
    const second = await loadConversations("t1", await conns(), { after: first.next });
    expect(second.rateLimited).toEqual(["IG"]);
    expect(second.next).toEqual({ IG: "c20" });
    expect(second.conversations.map((c) => c.id)).toContain("t_21");
    // Not counted as chats the platform will not show: they come again.
    expect(second.unreadable).toBe(0);
  });

  it("a rate limit on the list of a later page keeps its cursor, and reading on stops there", async () => {
    serve(fortyFive(), { listLimitedAfter: "c20" });
    const all = await loadConversations("t1", await conns(), { until: () => false });
    expect(all.conversations).toHaveLength(20);
    expect(all.rateLimited).toEqual(["IG"]);
    expect(all.next).toEqual({ IG: "c20" });
    expect(all.errors).toHaveLength(1);
  });
});

describe("the screen's actions", () => {
  it("give the next page with its marks, and no token", async () => {
    serve(fortyFive());
    const r = await moreConversationsAction({ IG: "c20" }, { IG: "ig1" });
    if (!r.ok) throw new Error(r.error);
    expect(r.conversations).toHaveLength(20);
    expect(r.conversations.map((c) => c.id)).toContain("t_26");
    expect(r.orderBuyers).toEqual(["b26"]);
    expect(r.next).toEqual({ IG: "c40" });
    expect(h.db.order.findMany.mock.calls.at(-1)![0].where.tenantId).toBe("t1");
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("no token in a refusal either", async () => {
    serve(fortyFive(), { listLimitedAfter: "c20" });
    const r = await moreConversationsAction({ IG: "c20" }, { IG: "ig1" });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(r.ok && r.rateLimited).toEqual(["IG"]);
  });

  it("refuse an account that is not connected here, and call nothing", async () => {
    serve(fortyFive());
    const r = await moreConversationsAction({ IG: "c20" }, { IG: "someone-else" });
    expect(r.ok).toBe(false);
    expect(graph.calls).toEqual([]);
  });

  it("give a chat's older messages: Instagram its 20 newest and no page after", async () => {
    serve([{ id: "t_1", buyer: "b1", waiting: true, count: 30 }]);
    const r = await olderMessagesAction("IG", "t_1", undefined, { IG: "ig1" });
    if (!r.ok) throw new Error(r.error);
    expect(r.messages).toHaveLength(20);
    expect(r.messages.at(-1)!.id).toBe("t_1-m29");
    expect(r.next).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("page Messenger's older messages", async () => {
    h.fbCred.mockResolvedValue({ token: TOKEN, pageId: "page1" });
    h.db.oAuthCredential.findMany.mockResolvedValue([{ ...rows[0], provider: "META_FACEBOOK", providerAccountId: "page1" }]);
    serve([{ id: "t_1", buyer: "b1", waiting: true, count: 30 }]);
    const first = await olderMessagesAction("FB", "t_1", undefined, { FB: "page1" });
    if (!first.ok) throw new Error(first.error);
    expect(first.next).toBe("c20");
    const second = await olderMessagesAction("FB", "t_1", first.next, { FB: "page1" });
    if (!second.ok) throw new Error(second.error);
    expect(second.messages).toHaveLength(10);
    expect(second.next).toBeUndefined();
  });

  it("refuse an id that is not one of Meta's", async () => {
    serve([]);
    for (const id of ["../me", "a?fields=x", "a/b", ""]) expect((await olderMessagesAction("IG", id, undefined, {})).ok).toBe(false);
    expect(graph.calls).toEqual([]);
  });
});
