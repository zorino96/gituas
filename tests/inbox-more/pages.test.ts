// Every chat is reachable over /mcp: list_conversations gives next_page (passed back as `id`), and a chat opens straight by its id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeGraph, TOKEN, type FakeChat, type FakeOptions } from "./fake-graph";

const h = vi.hoisted(() => ({
  accounts: [] as { provider: string; providerAccountId: string }[],
  db: {
    order: { findMany: vi.fn(async () => []) },
    conversationMessage: { findMany: vi.fn(async () => []) },
    oAuthCredential: { findMany: vi.fn(), findFirst: vi.fn() },
    store: { findFirst: vi.fn(async () => null) },
  },
  send: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(), ensureWorkspace: vi.fn() }));
vi.mock("@/app/app/actions", () => ({ sendMessageAction: h.send, replyToCommentAction: vi.fn(), setCommentHiddenAction: vi.fn() }));
vi.mock("@/lib/chat/tools/reads-wa-live", async (orig) => ({ ...(await orig<object>()), readWhatsApp: async () => ({ state: "off" }) }));
// The token is the account's: ig1 has the plain one, another account "token-<id>".
vi.mock("@/lib/publishers/instagram", async () => {
  const { scopedAccount } = await import("@/lib/oauth/account-scope");
  return {
    V: "https://ig.example/v1",
    getIgCred: vi.fn(async () => {
      const id = scopedAccount("META_INSTAGRAM") ?? "ig1";
      return { token: id === "ig1" ? "SECRET-TOKEN-123" : `SECRET-TOKEN-123-${id}`, igUserId: id };
    }),
  };
});
vi.mock("@/lib/publishers/facebook", () => ({ loadFbCred: vi.fn(async () => ({ token: "SECRET-TOKEN-123-fb", pageId: "page1" })), FB_V: "https://fb.example/v1" }));

import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { findConversation, NEW_WRITE_TOOLS } from "@/lib/chat/tools/writes-new";
import type { ReadTool, ToolCtx } from "@/lib/chat/types";
import { refusalLine } from "@/lib/mcp/refusal-log";
import { readTools } from "@/lib/mcp/tools/reads";
import type { McpToolCtx } from "@/lib/mcp/tools/types";
import { parsePage } from "@/lib/merchant/chat-pages";
import { sendInstagramDM } from "@/lib/publishers/instagram-engage";

const list = readTools.find((t) => t.name === "list_conversations")!;
const mcp = { auth: { tenantId: "t1", userId: "u1", role: "OWNER", client: "chatgpt" } } as unknown as McpToolCtx;
const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "mcp", attachments: [], review: false, deadline: Date.now() + 25_000, ...over });
const chatTool = (name: string) => READ_TOOLS.find((t) => t.name === name) as ReadTool;
const sendMessage = NEW_WRITE_TOOLS.find((t) => t.name === "send_message")!;

interface Item {
  id: string;
  platform: string;
  lastFrom: string;
  at?: string;
  canReply: boolean;
}
interface Data {
  conversations: Item[];
  shown: number;
  chatsLooked: number;
  olderChatsExist: boolean;
  next_page?: string | Record<string, string>;
  problems?: { platform: string }[];
  available?: boolean;
}

const results: string[] = [];
async function call(args: Record<string, unknown>): Promise<{ data: Data; text: string; isError?: boolean }> {
  const r = await list.run(args as never, mcp);
  results.push(r.text);
  return { data: r.isError ? ({} as Data) : (JSON.parse(r.text.split("\n")[0]) as { data: Data }).data, text: r.text, isError: r.isError };
}

let graph: ReturnType<typeof fakeGraph>;
const serve = (chats: FakeChat[], opts: FakeOptions = {}) => {
  graph = fakeGraph("ig1", chats, opts);
  vi.stubGlobal("fetch", graph.fetcher);
};
const made = (n: number, over: (i: number) => Partial<FakeChat> = () => ({})): FakeChat[] => Array.from({ length: n }, (_, i) => ({ id: `t_${i + 1}`, buyer: `b${i + 1}`, waiting: false, ...over(i) }));
const connect = (...accounts: [string, string][]) => {
  h.accounts = accounts.map(([provider, id]) => ({ provider, providerAccountId: id }));
};

/** Follows next_page to the end; `between` runs after each page. */
async function walk(args: Record<string, unknown>, between: (page: number) => void = () => {}) {
  const ids: string[] = [];
  const pages: Data[] = [];
  let id: string | undefined;
  for (let page = 0; page < 200; page++) {
    const r = await call({ ...args, ...(id ? { id } : {}) });
    expect(r.isError).toBeUndefined();
    pages.push(r.data);
    ids.push(...r.data.conversations.map((c) => c.id));
    const next = r.data.next_page;
    if (!next) return { ids, pages };
    expect(typeof next).toBe("string");
    expect((next as string).length).toBeLessThanOrEqual(200);
    expect(r.text).toContain(`To read the older chats call list_conversations again with id set to "${next as string}" (same platform and the same unanswered value).`);
    id = next as string;
    between(page);
  }
  throw new Error("no end");
}

beforeEach(() => {
  connect(["META_INSTAGRAM", "ig1"]);
  const rows = (provider?: string) =>
    h.accounts.filter((a) => !provider || a.provider === provider).map((a) => ({ ...a, providerAccountName: a.providerAccountId, avatarUrl: null, expiresAt: null, refreshTokenEncrypted: null }));
  h.db.oAuthCredential.findMany.mockImplementation(async () => rows());
  h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string; providerAccountId?: string } }) => rows(where.provider).find((r) => !where.providerAccountId || r.providerAccountId === where.providerAccountId) ?? null);
  h.send.mockReset();
  h.send.mockImplementation(async (_p: string, to: string, text: string) => ({ ok: (await sendInstagramDM("t1", to, text)).ok }));
});
afterEach(() => {
  // No result, whatever happened, holds a token.
  expect(results.join("\n")).not.toContain(TOKEN);
  results.length = 0;
  vi.unstubAllGlobals();
});

describe("620 chats, followed with next_page", () => {
  it("reaches every chat exactly once", async () => {
    serve(made(620));
    const { ids, pages } = await walk({ unanswered: false, limit: 25 });
    expect(ids).toHaveLength(620);
    expect(new Set(ids).size).toBe(620);
    expect(pages.at(-1)!.olderChatsExist).toBe(false);
    for (const c of pages.flatMap((p) => p.conversations)) expect(c).toMatchObject({ platform: "IG", lastFrom: "shop", canReply: true, at: expect.any(String) });
  });

  it("also while 5 chats are answered between two pages and move to the top", async () => {
    const chats = made(620);
    serve(chats);
    let next = 25;
    const { ids } = await walk({ unanswered: false, limit: 25 }, (page) => {
      // Five that were handed out already, then one far down that a customer writes in (it is then above the place, as a new message is).
      for (let k = 0; k < 5; k++) chats[(page * 25 + k * 3) % next].at = Date.UTC(2026, 11, 30) + page * 100 + k;
      next += 25;
    });
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(620);
  });

  it("skips none and repeats none when many share one second", async () => {
    // 130 chats in one second (more than two pages of the list), others in pairs.
    const base = Date.UTC(2026, 11, 29);
    serve(made(300, (i) => ({ at: i >= 40 && i < 170 ? base - 40_000 : base - Math.floor(i / 2) * 2_000 })));
    const { ids } = await walk({ unanswered: false, limit: 25 });
    expect(ids).toHaveLength(300);
    expect(new Set(ids).size).toBe(300);
  });

  it("skips none when one second runs past the chats the first read took", async () => {
    // The first read takes 40 chats; chats 25 to 70 share a second, so some of that second are not listed yet.
    const base = Date.UTC(2026, 11, 29);
    serve(made(90, (i) => ({ at: i >= 24 && i < 70 ? base - 24_000 : base - i * 1_000 })));
    const { ids } = await walk({ unanswered: false, limit: 25 });
    expect(new Set(ids).size).toBe(90);
    expect(ids).toHaveLength(90);
  });

  it("skips none when 25 long chats are more than one result holds", async () => {
    const long = (i: number) => `t_${String(i).padStart(3, "0")}${"x".repeat(175)}`;
    serve(made(60, (i) => ({ id: long(i), text: '"'.repeat(400) })));
    const { ids, pages } = await walk({ unanswered: false, limit: 25 });
    expect(ids).toEqual(made(60).map((_, i) => long(i)));
    // Each result holds the chats it says it holds: none was cut off on the way out.
    for (const p of pages) expect(p.conversations).toHaveLength(p.shown);
    expect(pages[0].shown).toBeLessThan(25);
  });

  it("tries a thread that did not answer again, and goes past one that never does", async () => {
    const opts: FakeOptions = { broken: new Set(["t_50"]) };
    serve(made(80), opts);
    let pagesRead = 0;
    const once = await walk({ unanswered: false, limit: 25 }, () => {
      // It answers again after the page that met it.
      if (++pagesRead === 2) opts.broken!.clear();
    });
    expect(once.ids).toHaveLength(80);
    expect(new Set(once.ids).size).toBe(80);
    opts.broken!.add("t_50");
    const never = await walk({ unanswered: false, limit: 25 });
    expect(never.ids).toHaveLength(79);
  });

  it("is not thrown off by a chat with no updated_time", async () => {
    const base = Date.UTC(2026, 11, 29);
    serve(made(130, (i) => (i === 5 ? { noTime: true, at: base - 5_000 } : { at: i >= 30 && i < 110 ? base - 30_000 : base - i * 1_000 })));
    const { ids } = await walk({ unanswered: false, limit: 10 });
    expect(new Set(ids).size).toBe(130);
  });

  it("goes on past pages with no waiting chat, saying how many it looked at", async () => {
    const waiting = [30, 420, 615];
    serve(made(620, (i) => ({ waiting: waiting.includes(i) })));
    const { ids, pages } = await walk({ limit: 25 });
    expect(ids).toEqual(["t_31", "t_421", "t_616"]);
    const empty = pages.filter((p) => !p.conversations.length && p.next_page);
    expect(empty.length).toBeGreaterThan(0);
    for (const p of empty) expect(p.chatsLooked).toBe(100);
  });

  it("loses nothing when Instagram asks to slow down in the middle", async () => {
    const limited = new Set(["t_14", "t_140"]);
    const opts: FakeOptions = { limited };
    serve(made(200), opts);
    let slowed = 0;
    const { ids } = await walk({ unanswered: false, limit: 25 }, () => {
      // Refused once, then allowed again.
      if (++slowed === 2) limited.delete("t_14");
      if (slowed === 9) limited.delete("t_140");
    });
    expect(new Set(ids).size).toBe(200);
  });

  it("loses nothing when the list itself is refused far down", async () => {
    const opts: FakeOptions = {};
    serve(made(200), opts);
    const first = await call({ unanswered: false, limit: 25 });
    opts.listLimitedAfter = "";
    const refused = await call({ unanswered: false, limit: 25, id: first.data.next_page });
    expect(refused.data.conversations).toEqual([]);
    expect(refused.data.next_page).toBe(first.data.next_page);
    expect(refused.data.problems).toEqual([expect.objectContaining({ platform: "IG" })]);
    delete opts.listLimitedAfter;
    const again = await call({ unanswered: false, limit: 25, id: refused.data.next_page });
    expect(again.data.conversations[0].id).toBe("t_26");
  });

  it("loses nothing when the time ends in the middle", async () => {
    const opts: FakeOptions = {};
    serve(made(120), opts);
    const first = await call({ unanswered: false, limit: 25 });
    opts.delay = 500;
    const at = parsePage(first.data.next_page as string)!;
    const r = await chatTool("list_conversations").run(ctx({ deadline: Date.now() + 4_300, chatPages: { at } }), { unanswered: false, limit: 25 });
    const d = r.data as Data;
    expect(d.conversations.length).toBeGreaterThan(0);
    expect(d.conversations.length).toBeLessThan(25);
    expect(d.problems).toEqual([expect.objectContaining({ platform: "IG" })]);
    delete opts.delay;
    const rest = await call({ unanswered: false, limit: 25, id: d.next_page });
    expect([...first.data.conversations, ...d.conversations, ...rest.data.conversations].map((c) => c.id)).toEqual(made(120).slice(0, 25 + d.conversations.length + 25).map((c) => c.id));
  }, 15_000);

  it("names a way on for each platform when both have older chats", async () => {
    connect(["META_INSTAGRAM", "ig1"], ["META_FACEBOOK", "page1"]);
    serve(made(60));
    const r = await call({ unanswered: false, limit: 25 });
    const next = r.data.next_page as Record<string, string>;
    expect(Object.keys(next).sort()).toEqual(["FB", "IG"]);
    expect(r.text).toContain("id set to next_page.IG, and once more with id set to next_page.FB");
    for (const [platform, id] of Object.entries(next)) {
      const page = await call({ unanswered: false, limit: 25, id });
      expect(page.data.conversations.every((c) => c.platform === platform)).toBe(true);
    }
  });

  it("refuses a page value it did not give", async () => {
    serve(made(3));
    const r = await call({ id: "older:IG:abc" });
    expect(r.isError).toBe(true);
    expect(refusalLine("list_conversations", r.text)).toBe("mcp list_conversations refused: badArguments");
    expect(graph.calls).toEqual([]);
  });

  it("names no page in the in-app chat, which has no id argument there", async () => {
    serve(made(200));
    const r = await chatTool("list_conversations").run(ctx({ threadId: "th1" }), { unanswered: false, limit: 25 });
    expect(r.data).toMatchObject({ olderChatsExist: true });
    expect(JSON.stringify(r)).not.toMatch(/next_page|older:IG/);
  });

  it("keeps the tool as it was", () => {
    expect(Object.keys(list.inputSchema)).toEqual(["platform", "unanswered", "limit", "id"]);
    expect(list.description).not.toMatch(/next_page/);
  });
});

describe("a chat far down, by its id", () => {
  it("is opened with one Graph call and answered with two", async () => {
    serve(made(620));
    const opened = await call({ id: "t_600", platform: "IG" });
    expect(opened.data).toMatchObject({ id: "t_600", canReply: true });
    expect(graph.calls).toHaveLength(1);
    graph.calls.length = 0;
    expect(await sendMessage.execute(ctx(), { platform: "IG", conversation: "t_600", text: "Hi" })).toMatchObject({ ok: true });
    expect(graph.calls).toHaveLength(2);
    expect(graph.sent).toEqual([{ to: "b600", token: TOKEN }]);
  });

  it("of an account that is not this workspace's is not found, and nothing is sent", async () => {
    serve(made(3, () => ({ token: "somebody-else" })));
    const r = await call({ id: "t_2", platform: "IG" });
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain("no such thread");
    expect(refusalLine("list_conversations", r.text)).toBe("mcp list_conversations refused: notFound");
    const refused = await findConversation(ctx(), "IG", "t_2").catch((e: Error) => e.message);
    expect(refused).toMatch(/not found in the connected Instagram account.*list_conversations.*next_page/);
    expect(refusalLine("send_message", refused as string)).toBe("mcp send_message refused: notFound");
    expect((await sendMessage.execute(ctx(), { platform: "IG", conversation: "t_2", text: "Hi" })).ok).toBe(false);
    expect(graph.sent).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("of the workspace's second account is read with it and answered from it only", async () => {
    connect(["META_INSTAGRAM", "ig1"], ["META_INSTAGRAM", "ig2"]);
    serve(made(3, () => ({ token: `${TOKEN}-ig2`, waiting: true })));
    h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { providerAccountId?: string; provider: string } }) =>
      where.provider === "META_INSTAGRAM" ? { providerAccountId: where.providerAccountId ?? "ig1", providerAccountName: where.providerAccountId ?? "ig1", avatarUrl: null } : null,
    );
    expect((await call({ id: "t_2", platform: "IG" })).data).toMatchObject({ id: "t_2" });
    h.send.mockResolvedValue({ ok: true });
    expect((await sendMessage.execute(ctx(), { platform: "IG", conversation: "t_2", text: "Hi" })).ok).toBe(true);
    expect(h.send).toHaveBeenCalledWith("IG", "b2", "Hi", "ig2");
  });

  it("is opened also when its id has the dots and colons of an old Messenger id", async () => {
    serve(made(2, (i) => (i ? { id: "t_mid.14:ab$c+d" } : {})));
    expect((await call({ id: "t_mid.14:ab$c+d", platform: "IG" })).data).toMatchObject({ id: "t_mid.14:ab$c+d" });
    expect(graph.calls[0]).toContain("/t_mid.14%3Aab%24c%2Bd/messages");
  });

  it("is refused when the 24-hour window is closed", async () => {
    serve(made(2, (i) => (i ? { quiet: 25 * 3_600_000 } : { count: 30, ours: 25 })));
    for (const id of ["t_2", "t_1"]) {
      const refused = (await findConversation(ctx(), "IG", id).catch((e: Error) => e.message)) as string;
      expect(refused).toMatch(/24-hour window/);
      expect(refusalLine("send_message", refused)).toBe("mcp send_message refused: window24h");
    }
    expect(graph.sent).toEqual([]);
  });

  it("sees the person's message behind more than 8 of ours, in the list too", async () => {
    serve(made(1, () => ({ count: 14, ours: 10 })));
    const r = await call({ unanswered: false });
    expect(r.data.conversations[0]).toMatchObject({ lastFrom: "shop", canReply: true, with: "name-b1" });
    expect((await findConversation(ctx(), "IG", "t_1")).recipient).toBe("b1");
  });

  it("never puts anything but an id's own characters into an address", async () => {
    serve(made(3));
    for (const id of ["../me", "a/b", "a?fields=x", "..", ".", "a%2Fb", "a#b", "x".repeat(201)]) expect((await call({ id })).isError).toBe(true);
    expect(graph.calls).toEqual([]);
  });
});
