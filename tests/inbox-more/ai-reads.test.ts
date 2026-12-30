import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeGraph, fortyFive, TOKEN, type FakeOptions } from "./fake-graph";

const h = vi.hoisted(() => ({
  db: {
    order: { findMany: vi.fn(async () => []) },
    conversationMessage: { findMany: vi.fn(async () => []) },
    oAuthCredential: { findMany: vi.fn(), findFirst: vi.fn() },
    store: { findFirst: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(), ensureWorkspace: vi.fn() }));
vi.mock("@/lib/publishers/instagram", () => ({ getIgCred: vi.fn(async () => ({ token: "SECRET-TOKEN-123", igUserId: "ig1" })), V: "https://ig.example/v1" }));
vi.mock("@/lib/publishers/facebook", () => ({ loadFbCred: vi.fn(async () => null), FB_V: "https://fb.example/v1" }));

import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { findConversation } from "@/lib/chat/tools/writes-new";
import type { ReadTool, ToolCtx } from "@/lib/chat/types";

const tool = (name: string) => READ_TOOLS.find((t) => t.name === name) as ReadTool;
const ctx = (): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 25_000 });
const run = (name: string, args: object) => tool(name).run(ctx(), tool(name).schema.parse(args));

let graph: ReturnType<typeof fakeGraph>;
const serve = (opts: FakeOptions = {}) => {
  graph = fakeGraph("ig1", fortyFive(), opts);
  vi.stubGlobal("fetch", graph.fetcher);
};
const lists = () => graph.calls.filter((c) => c.includes("/conversations"));
type Data = { conversations: { id: string }[]; chatsLooked: number; olderChatsExist: boolean; problems?: { platform: string }[] };

beforeEach(() => {
  const row = { provider: "META_INSTAGRAM", providerAccountId: "ig1", providerAccountName: "shop", avatarUrl: null, expiresAt: null, refreshTokenEncrypted: null };
  h.db.oAuthCredential.findMany.mockResolvedValue([row]);
  h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string } }) => (where.provider === "META_INSTAGRAM" ? row : null));
});
afterEach(() => vi.unstubAllGlobals());

describe("list_conversations reads further back", () => {
  it("finds the second page's waiting chat", async () => {
    serve();
    const r = await run("list_conversations", { limit: 1 });
    const d = r.data as Data;
    expect(d.conversations.map((c) => c.id)).toEqual(["t_26"]);
    expect(d.chatsLooked).toBe(40);
    expect(d.olderChatsExist).toBe(true);
    expect(lists()).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("reads to the end when there are fewer than asked, and says so", async () => {
    serve();
    const d = (await run("list_conversations", {})).data as Data;
    expect(d.conversations.map((c) => c.id)).toEqual(["t_26", "t_44"]);
    expect(d.chatsLooked).toBe(45);
    expect(d.olderChatsExist).toBe(false);
  });

  it("reads one page when it already has enough", async () => {
    serve();
    const d = (await run("list_conversations", { unanswered: false, limit: 5 })).data as Data;
    expect(d.conversations).toHaveLength(5);
    expect(d.chatsLooked).toBe(20);
    expect(lists()).toHaveLength(1);
  });

  it("keeps what it read when Meta asks to slow down", async () => {
    serve({ limited: new Set(["t_41"]) });
    const d = (await run("list_conversations", {})).data as Data;
    expect(d.conversations.map((c) => c.id)).toContain("t_26");
    expect(d.olderChatsExist).toBe(true);
    expect(d.problems).toEqual([expect.objectContaining({ platform: "IG" })]);
  });

  it("opens a chat it found on a later page", async () => {
    serve();
    const d = (await run("get_conversation", { id: "t_44", platform: "IG" })).data as { id: string; messages: unknown[] };
    expect(d.id).toBe("t_44");
    expect(d.messages).toHaveLength(2);
  });
});

describe("a chat from a later page is opened by its id, with no listing first", () => {
  it("can be written to, as list_conversations gave it", async () => {
    serve();
    const found = await findConversation(ctx(), "IG", "t_26");
    expect(found.recipient).toBe("b26");
    expect(lists()).toHaveLength(0);
    expect(graph.calls).toHaveLength(1);
  });

  it("is refused when there is no such chat", async () => {
    serve();
    await expect(findConversation(ctx(), "IG", "t_999")).rejects.toThrow("was not found");
    expect(graph.calls).toHaveLength(1);
  });
});
