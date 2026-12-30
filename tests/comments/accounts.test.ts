import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A workspace with two Facebook Pages: an AI app (which cannot choose one) reads both and every item names its Page, the older chats of
// each Page have their own next_page, and an opened chat gives more than its last lines and says when there are older ones. The loaders,
// publishers and tools are real; the platform is a small stand-in for Graph.

const h = vi.hoisted(() => ({
  db: {
    membership: { findMany: vi.fn() },
    oAuthCredential: { findMany: vi.fn(), findFirst: vi.fn() },
    order: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    product: { findMany: vi.fn(async () => []) },
    store: { findFirst: vi.fn(async (): Promise<unknown> => null) },
    threadPause: { findMany: vi.fn(async () => []) },
    outboxJob: { findMany: vi.fn(async () => []) },
    conversationMessage: {
      findMany: vi.fn(async (_q?: any): Promise<any[]> => []),
      findFirst: vi.fn(async (_q?: any): Promise<any> => null),
      count: vi.fn(async (_q?: any) => 0),
      groupBy: vi.fn(async (_q?: any): Promise<any[]> => []),
    },
    auditLog: { count: vi.fn(async () => 0) },
  },
  fbCred: vi.fn(),
  /** Which Page each change was made from. */
  done: [] as string[],
}));
vi.mock("@/lib/publishers/facebook-manage", async () => {
  const { scopedAccount } = await import("@/lib/oauth/account-scope");
  const by = (what: string) => vi.fn(async () => {
    h.done.push(`${what}:${scopedAccount("META_FACEBOOK") ?? "newest"}`);
    return { ok: true, data: true };
  });
  return { editPagePost: by("edit"), setPageBlock: by("block"), likePageComment: by("like"), fetchPageInfo: vi.fn(async () => ({ ok: true, data: { name: "n" } })) };
});
vi.mock("@/lib/publishers/messenger-profile", () => ({ loadMessengerProfile: vi.fn(async () => ({ ok: true, data: { iceBreakers: [], persistentMenu: [] } })) }));
vi.mock("@/lib/publishers/instagram-profile", () => ({ loadIceBreakers: vi.fn(async () => ({ ok: true, data: [] })), loadPersistentMenu: vi.fn(async () => ({ ok: true, data: [] })) }));
vi.mock("@/lib/publishers/instagram-post-insights", () => ({ fetchPostPerformance: vi.fn(async () => ({ ok: true, data: [{ id: "m1", kind: "reel", caption: "c", permalink: "l", timestamp: "2026-12-01", status: "ok", metrics: {} }] })) }));
vi.mock("@/lib/publishers/tiktok", () => ({ getTikTokPostContext: vi.fn(async () => ({})) }));
vi.mock("@/lib/publishers/tiktok-status", () => ({ summarizeCreatorInfo: () => ({ privacyOptions: ["SELF_ONLY"] }) }));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })), ensureWorkspace: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/publishers/instagram", () => ({ getIgCred: vi.fn(async () => null), V: "https://ig.example/v1", HOST: "https://ig.example" }));
vi.mock("@/lib/publishers/facebook", () => ({ loadFbCred: h.fbCred, FB_V: "https://fb.example/v1" }));
vi.mock("@/lib/shop/state", () => ({ loadCommentOutcomes: vi.fn(async () => ({})) }));
vi.mock("@/app/app/actions", () => ({ publishAction: vi.fn(), saveWhatsAppAction: vi.fn(), replyToCommentAction: vi.fn(), setCommentHiddenAction: vi.fn(), sendMessageAction: vi.fn() }));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn(), updateScheduledAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: vi.fn(), saveVideoAutoAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));

import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { blockPageUser, editFacebookPost, listFacebookPosts, MORE_FB_READ_TOOLS } from "@/lib/chat/tools/more-fb";
import { MORE_READ_TOOLS } from "@/lib/chat/tools/reads-more";
import { readMessageFile } from "@/lib/chat/message-file";
import { wrapForModel } from "@/lib/chat/wrap";
import { parsePage } from "@/lib/merchant/chat-pages";
import { scopedAccount } from "@/lib/oauth/account-scope";
import type { ReadTool, ToolCtx, WriteTool } from "@/lib/chat/types";

const A = "111000";
const B = "222000";
const NAMES: Record<string, string> = { [A]: "Shop", [B]: "Second" };

interface Msg { id: string; text: string; mine: boolean; at: string }
interface Chat { id: string; page: string; messages: Msg[] }

const minute = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
/** A chat of `n` messages, oldest first, the buyer's last; `ago` minutes since it. */
const chat = (page: string, id: string, ago: number, n = 2, text = (i: number) => `message ${i}`): Chat => ({
  id,
  page,
  messages: Array.from({ length: n }, (_, i) => ({ id: `${id}_m${i}`, text: text(i), mine: (n - 1 - i) % 2 === 1, at: minute(ago + (n - 1 - i)) })),
});

let chats: Chat[];
let comments: Record<string, boolean>;
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
function pageOf<T>(all: T[], url: URL) {
  const size = Number(url.searchParams.get("limit") ?? 25);
  const at = Number(url.searchParams.get("after") ?? 0);
  const more = at + size < all.length;
  return { data: all.slice(at, at + size), paging: { cursors: { after: String(at + size) }, ...(more ? { next: "https://fb.example/next" } : {}) } };
}
// A post's own number is unlike every other's, as on Facebook.
const PA = `${A}_500100`;
const PB = `${B}_600200`;
const postsOf = (page: string) => [{ id: page === A ? PA : PB, message: `post of ${NAMES[page]}`, created_time: minute(page === A ? 10 : 5) }];

async function graph(input: unknown): Promise<Response> {
  const url = new URL(String(input));
  const page = (url.searchParams.get("access_token") ?? "").replace("token-", "");
  const path = decodeURIComponent(url.pathname.replace("/v1/", ""));
  const gone = json({ error: { code: 100, message: "Unsupported get request" } }, 400);
  if (path.endsWith("/feed")) return json({ data: postsOf(page).map((p) => ({ ...p, comments: { summary: { total_count: comments[p.id] ? 1 : 0 } } })) });
  if (path.endsWith("/comments")) {
    const post = path.split("/")[0];
    return post.startsWith(`${page}_`) && comments[post] ? json({ data: [{ id: `${post}_c`, message: `how much at ${NAMES[page]}?`, from: { id: "9000", name: "Sara" }, created_time: minute(1) }] }) : json({ data: [] });
  }
  if (path.endsWith("/conversations")) {
    const mine = chats.filter((c) => c.page === page).sort((a, b) => b.messages.at(-1)!.at.localeCompare(a.messages.at(-1)!.at));
    return json(pageOf(mine.map((c) => ({ id: c.id, updated_time: c.messages.at(-1)!.at })), url));
  }
  if (path.endsWith("/messages")) {
    const c = chats.find((x) => path === `${x.id}/messages` && x.page === page);
    if (!c) return gone;
    const rows = [...c.messages].reverse().map((m) => ({ id: m.id, message: m.text, from: m.mine ? { id: c.page, name: "Shop" } : { id: `buyer-${c.id}`, name: `name-${c.id}` }, created_time: m.at }));
    return json(pageOf(rows, url));
  }
  // One message by its id: only its own Page's token reads it.
  const owner = chats.find((c) => c.messages.some((m) => m.id === path));
  if (owner) return owner.page === page ? json({ id: path, message: "a text message" }) : gone;
  return gone;
}

const row = (id: string) => ({ provider: "META_FACEBOOK", providerAccountId: id, providerAccountName: NAMES[id], avatarUrl: null, expiresAt: null, refreshTokenEncrypted: null });
const connect = (pages: string[]) => {
  h.db.oAuthCredential.findMany.mockResolvedValue(pages.map(row));
  h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string; providerAccountId?: string } }) => (where.provider === "META_FACEBOOK" ? row(where.providerAccountId ?? pages[0]) : null));
  h.fbCred.mockImplementation(async () => {
    const id = scopedAccount("META_FACEBOOK") ?? pages[0];
    return { id, pageId: id, token: `token-${id}`, scopes: [] };
  });
};

beforeEach(() => {
  chats = [chat(A, "t_a1", 1), chat(B, "t_b1", 2)];
  comments = { [PA]: true, [PB]: true };
  h.db.store.findFirst.mockResolvedValue(null);
  h.db.conversationMessage.findMany.mockResolvedValue([]);
  h.db.conversationMessage.findFirst.mockResolvedValue(null);
  h.db.conversationMessage.count.mockResolvedValue(0);
  h.db.conversationMessage.groupBy.mockResolvedValue([]);
  connect([A, B]);
  h.done.length = 0;
  vi.stubGlobal("fetch", vi.fn(graph));
});
afterEach(() => vi.unstubAllGlobals());

const ctx = (threadId = "mcp", at?: ReturnType<typeof parsePage>): ToolCtx =>
  ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId, attachments: [], review: false, deadline: Date.now() + 30_000, ...(threadId === "mcp" ? { chatPages: { at: at ?? undefined } } : {}) }) as ToolCtx;
const run = async (tool: ReadTool, args: unknown = {}, c = ctx()) => {
  const r = await tool.run(c, tool.schema.parse(args));
  return { ...r, d: r.data as Record<string, any> };
};
const read = (name: string, args: unknown = {}, c = ctx()) => run(READ_TOOLS.find((x) => x.name === name)! as ReadTool, args, c);

describe("two Pages, read by an AI app", () => {
  it("list_comments reads both and names the Page of each comment", async () => {
    const r = await read("list_comments");
    expect(r.d.comments.map((c: any) => [c.id, c.account]).sort()).toEqual([[`${PA}_c`, "Shop"], [`${PB}_c`, "Second"]]);
    expect(r.d.accounts.FB.accountsRead.map((a: any) => a.id)).toEqual([A, B]);
    expect(r.d.postsRead).toBeUndefined();
  });

  it("list_comments in the app's own chat still reads the one account in use and says so", async () => {
    const r = await read("list_comments", {}, ctx("th1"));
    expect(r.d.comments.map((c: any) => c.id)).toEqual([`${PA}_c`]);
    expect(r.d.accounts.FB).toMatchObject({ account: "Shop", otherAccountsNotRead: 1 });
  });

  it("list_comments with post= finds the post of the second Page", async () => {
    const r = await read("list_comments", { post: PB, platform: "FB" });
    expect(r.d.comments.map((c: any) => c.id)).toEqual([`${PB}_c`]);
  });

  it("list_conversations reads both Pages' chats", async () => {
    const r = await read("list_conversations");
    expect(r.d.conversations.map((c: any) => [c.id, c.account])).toEqual([["t_a1", "Shop"], ["t_b1", "Second"]]);
  });

  it("gives each Page its own next_page, which reads that Page's older chats", async () => {
    chats = [...Array.from({ length: 30 }, (_, i) => chat(A, `t_a${i}`, i + 1)), ...Array.from({ length: 30 }, (_, i) => chat(B, `t_b${i}`, i + 100))];
    const first = await read("list_conversations", { limit: 25, unanswered: false });
    const next = first.d.next_page as Record<string, string>;
    const second = Object.values(next).find((v) => v.endsWith(`@${B}`))!;
    expect(second).toMatch(/^older:FB:\d+(\.[^@]+)?@222000$/);
    const seen = new Set<string>(first.d.conversations.map((c: any) => c.id));
    for (let value: string | undefined = second, i = 0; value && i < 4; i++) {
      const older = await read("list_conversations", { limit: 25, unanswered: false }, ctx("mcp", parsePage(value)));
      for (const c of older.d.conversations) {
        expect(c.account).toBe("Second");
        seen.add(c.id);
      }
      value = older.d.next_page as string | undefined;
    }
    expect([...seen].filter((id) => id.startsWith("t_b"))).toHaveLength(30);
  });

  it("list_facebook_posts lists both Pages' posts", async () => {
    const r = await run(listFacebookPosts);
    expect(r.d.posts.map((p: any) => [p.page, p.id])).toEqual([["Second", PB], ["Shop", PA]]);
  });

  it("get_insights gives the other Page's numbers and posts under its name", async () => {
    const r = await read("get_insights");
    expect(r.d.account).toEqual({ facebookPage: "Shop" });
    expect(r.d.otherAccounts).toMatchObject([{ platform: "FB", account: "Second", id: B }]);
    expect(r.d.topPostsByComments.map((p: any) => p.account).sort()).toEqual(["Second", "Shop"]);
  });

  it("changes a post, and blocks the person of a chat, from the Page it belongs to", async () => {
    await (editFacebookPost as WriteTool).execute(ctx(), { post: PB, text: "new words" });
    await (blockPageUser as WriteTool).execute(ctx(), { conversation: "t_b1" });
    expect(h.done).toEqual([`edit:${B}`, `block:${B}`]);
  });

  it("read_message_file opens a message of the second Page's chat", async () => {
    const r = await readMessageFile("t1", "t_b1_m1", "FB");
    expect(r).toMatchObject({ ok: true });
  });
});

describe("an opened chat", () => {
  const long = `price list ${"and more ".repeat(60)}END`;

  it("gives 30 messages, long ones whole, and says there are older ones", async () => {
    chats = [chat(A, "t_long", 1, 60, (i) => (i === 59 ? long : `message ${i}`))];
    connect([A]);
    const r = await read("get_conversation", { id: "t_long", platform: "FB" });
    expect(r.d.messages).toHaveLength(30);
    expect(r.d.olderMessages).toMatch(/newest 30 messages.*older ones/);
    const sent = JSON.stringify(wrapForModel(r.d, { untrusted: true, maxChars: 20_000 }));
    expect(sent).toContain("END");
  });

  it("says nothing about older ones when the chat is whole", async () => {
    connect([A]);
    const r = await read("get_conversation", { id: "t_a1", platform: "FB" });
    expect(r.d.messages).toHaveLength(2);
    expect(r.d.olderMessages).toBeUndefined();
  });
});

describe("WhatsApp chats past the list", () => {
  const NOW = Date.now();
  const rows = Array.from({ length: 140 }, (_, i) => ({ id: `waRow${1000 + i}`, direction: "INBOUND", content: `salam ${i}`, authorId: `96477000${1000 + i}`, authorName: `buyer ${i}`, createdAt: new Date(NOW - (i + 1) * 60_000), outcomeReason: null, audioUrl: null, referral: null, intent: null }));

  beforeEach(() => {
    connect([]);
    h.db.oAuthCredential.findFirst.mockResolvedValue(null);
    h.db.store.findFirst.mockResolvedValue({ id: "s1", waPhoneNumberId: "p1" });
    h.db.conversationMessage.findMany.mockImplementation(async (q: any) => {
      const only = q.where.authorId?.in as string[] | undefined;
      return q.where.platform === "WHATSAPP" ? rows.filter((r) => !only || only.includes(r.authorId)) : [];
    });
    h.db.conversationMessage.groupBy.mockImplementation(async (q: any) => {
      const before = q.having.createdAt._max.lt as Date;
      return rows.filter((r) => r.createdAt < before).slice(0, q.take).map((r) => ({ authorId: r.authorId, _max: { createdAt: r.createdAt } }));
    });
  });

  it("next_page reaches every chat", async () => {
    const seen = new Set<string>();
    let at: ReturnType<typeof parsePage> = null;
    for (let i = 0; i < 12; i++) {
      const r: any = await read("list_conversations", { platform: "WA", limit: 25, unanswered: false }, ctx("mcp", at));
      for (const c of r.d.conversations) seen.add(c.id);
      const next = r.d.next_page as string | undefined;
      if (!next) break;
      expect(next).toMatch(/^older:WA:/);
      at = parsePage(next);
    }
    expect(seen.size).toBe(140);
  });

  it("says in the app's chat that not all were read", async () => {
    const r = await read("list_conversations", { platform: "WA" }, ctx("th1"));
    expect(r.d.whatsappNotAll).toMatch(/100 newest WhatsApp chats/);
    expect(r.d.olderChatsExist).toBe(true);
  });
});

describe("two accounts of a platform, in the other reads", () => {
  const rows = [
    ["META_FACEBOOK", A], ["META_FACEBOOK", B], ["META_INSTAGRAM", "ig1"], ["META_INSTAGRAM", "ig2"], ["TIKTOK", "tt1"], ["TIKTOK", "tt2"],
  ].map(([provider, id]) => ({ ...row(A), provider, providerAccountId: id, providerAccountName: `name of ${id}` }));
  beforeEach(() => {
    h.db.oAuthCredential.findMany.mockResolvedValue(rows);
    h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string; providerAccountId?: string } }) => rows.find((r) => r.provider === where.provider && (!where.providerAccountId || r.providerAccountId === where.providerAccountId)) ?? null);
  });
  const tool = (name: string) => [...MORE_READ_TOOLS, ...MORE_FB_READ_TOOLS].find((t) => t.name === name) as ReadTool;

  it.each([
    ["get_page_info", "pages", "id", [A, B]],
    ["get_messenger_profile", "pages", "id", [A, B]],
    ["get_ice_breakers", "accounts", "id", ["ig1", "ig2"]],
    ["get_post_insights", "posts", "account", ["name of ig1", "name of ig2"]],
    ["get_tiktok_creator_info", "accounts", "id", ["tt1", "tt2"]],
  ])("%s covers both", async (name, list, key, want) => {
    const r = await run(tool(name));
    expect(r.d[list as string].map((x: any) => x[key as string]).sort()).toEqual(want);
  });
});
