import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

// What the review of the audit repairs found: a reply must go out from the account that owns the comment (and never a second time), and
// every read or card that was still wrong. The tools and loaders are real; Graph is a small stand-in.

const h = vi.hoisted(() => ({
  db: {
    oAuthCredential: { findMany: vi.fn(), findFirst: vi.fn() },
    store: { findFirst: vi.fn(async (): Promise<unknown> => null) },
    threadPause: { findMany: vi.fn(async () => []) },
    outboxJob: { findMany: vi.fn(async () => []) },
    conversationMessage: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null), count: vi.fn(async () => 0), groupBy: vi.fn(async () => []) },
    auditLog: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []), create: vi.fn(async () => ({})) },
    scheduledPost: { findMany: vi.fn(), count: vi.fn() },
  },
  fbCred: vi.fn(),
  privateFrom: [] as string[],
  igOutcome: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1" } })), ensureWorkspace: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/publishers/instagram", () => ({ getIgCred: vi.fn(async () => ({ token: "ig-token", igUserId: "ig1" })), V: "https://ig.example/v1", HOST: "https://ig.example" }));
vi.mock("@/lib/publishers/facebook", () => ({ loadFbCred: h.fbCred, FB_V: "https://fb.example/v1" }));
vi.mock("@/lib/publishers/private-reply-send", () => ({
  sendPrivateReply: vi.fn(async (o: { accountId?: string }) => {
    h.privateFrom.push(o.accountId ?? "newest");
    return { ok: true, status: "sent" };
  }),
}));
vi.mock("@/lib/shop/state", () => ({ loadCommentOutcomes: vi.fn(async () => ({})) }));
vi.mock("@/app/app/actions", () => ({ publishAction: vi.fn(), saveWhatsAppAction: vi.fn(), replyToCommentAction: vi.fn(), setCommentHiddenAction: vi.fn(), sendMessageAction: vi.fn() }));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn(), updateScheduledAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: vi.fn(), saveVideoAutoAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));

import { realDeps, runItems, type BatchItem } from "@/lib/comments/batch";
import { reasonWord } from "@/lib/comments/batch-words";
import { BULK_WRITE_TOOLS } from "@/lib/chat/tools/writes-bulk";
import { MORE_WRITE_TOOLS } from "@/lib/chat/tools/writes-more";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { parsePostRef, readFacebookPost } from "@/lib/publishers/post-comments";
import { scopedAccount, withAccounts } from "@/lib/oauth/account-scope";
import type { ReadTool, ToolCtx, WriteTool } from "@/lib/chat/types";

const A = "111000";
const B = "222000";
const PA = `${A}_500100`;
const minute = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

let calls: string[];
/** The comments of the first Page's one post. */
let thread: Record<string, any>[];

async function graph(input: unknown, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const page = (url.searchParams.get("access_token") ?? new URLSearchParams(String(init?.body ?? "")).get("access_token") ?? "").replace("token-", "");
  const path = decodeURIComponent(url.pathname.replace("/v1/", ""));
  calls.push(`${init?.method ?? "GET"} ${path} as ${page}`);
  if (init?.method === "POST") return json({ id: "new" });
  if (path.endsWith("/feed")) return json({ data: page === A ? [{ id: PA, message: "post", created_time: minute(9), comments: { summary: { total_count: thread.length } } }] : [] });
  if (path === `${PA}/comments` && page === A) return json({ data: thread });
  if (path === PA) return page === A ? json({ id: PA, message: "post", created_time: minute(9) }) : json({ error: { code: 100 } }, 400);
  // One comment by its id: any Page's token reads it, only the owner may hide it.
  const c = thread.find((x) => x.id === path);
  if (c) return json({ ...c, can_hide: page === A, permalink_url: `https://fb.example/${A}/posts/1` });
  return json({ error: { code: 100, message: "Unsupported get request" } }, 400);
}

const row = (id: string) => ({ provider: "META_FACEBOOK", providerAccountId: id, providerAccountName: `Page ${id}`, avatarUrl: null, expiresAt: null, refreshTokenEncrypted: null });
const connect = (pages: string[]) => {
  h.db.oAuthCredential.findMany.mockResolvedValue(pages.map(row));
  h.db.oAuthCredential.findFirst.mockImplementation(async ({ where }: { where: { provider: string; providerAccountId?: string } }) => (where.provider === "META_FACEBOOK" ? row(where.providerAccountId ?? pages.at(-1)!) : null));
  // With none chosen, the newest connected account: the last one here.
  h.fbCred.mockImplementation(async () => {
    const id = scopedAccount("META_FACEBOOK") ?? pages.at(-1)!;
    return { id, pageId: id, token: `token-${id}`, scopes: [] };
  });
};

beforeEach(() => {
  calls = [];
  thread = [{ id: "500100_1", message: "how much?", from: { id: "9000", name: "Sara" }, created_time: minute(3) }];
  h.privateFrom.length = 0;
  connect([A, B]);
  vi.stubGlobal("fetch", vi.fn(graph));
});
afterEach(() => vi.unstubAllGlobals());

const ctx = (threadId = "mcp"): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId, attachments: [], review: false, deadline: Date.now() + 30_000 }) as ToolCtx;
const bulk = BULK_WRITE_TOOLS.find((t) => t.name === "reply_to_comments") as WriteTool;
const send = async (accountId: string, items: BatchItem[]) => {
  await runItems(items, { tenantId: "t1", platform: "FB", accountId }, { deadline: Date.now() + 60_000, deps: { ...realDeps, sleep: async () => undefined, publicHandled: async () => false } });
  return items;
};
const posts = () => calls.filter((c) => c.startsWith("POST"));

describe("one reply to many comments, with two Pages", () => {
  it("an AI app that names no Page is asked which one", async () => {
    await expect(bulk.card(ctx(), bulk.schema.parse({ platform: "FB", items: [{ comment: "500100_1" }], publicText: "Hi" }))).rejects.toThrow(/several|which/i);
  });

  it("sends nothing from a Page the comment is not on", async () => {
    const [item] = await send(B, [{ comment: "500100_1", publicText: "Hi" }]);
    expect(item.result?.pub).toBe("other_account");
    expect(posts()).toEqual([]);
    expect(reasonWord("other_account", "en")).toMatch(/not on the account/);
  });

  it("sends from the Page the comment is on", async () => {
    const [item] = await send(A, [{ comment: "500100_1", publicText: "Hi" }]);
    expect(item.result?.pub).toBe("sent");
    expect(posts()).toHaveLength(1);
  });

  it("asks the platform nothing more with one Page", async () => {
    connect([A]);
    await send(A, [{ comment: "500100_1", publicText: "Hi" }]);
    expect(calls).toEqual([`POST 500100_1/comments as ${A}`]);
  });

  it("does not answer a thread the shop already answered when told to answer a whole post", async () => {
    connect([A]);
    thread = [{ ...thread[0], comments: { data: [{ id: "r1", message: "10", from: { id: A }, created_time: minute(2) }, { id: "r2", message: "and delivery?", from: { id: "9000", name: "Sara" }, created_time: minute(1) }] } }];
    await expect(bulk.card(ctx(), bulk.schema.parse({ platform: "FB", post: PA, publicText: "Hi" }))).rejects.toThrow(/already has yours.*reply_to_comment/);
  });
});

describe("a private reply with two Pages and none named", () => {
  const privateReply = MORE_WRITE_TOOLS.find((t) => t.name === "private_reply") as WriteTool;

  it("goes out from the Page the comment is on, not the newest one", async () => {
    const r = await privateReply.execute(ctx(), { platform: "FB", comment: "500100_1", text: "Hi" });
    expect(r).toMatchObject({ ok: true });
    expect(h.privateFrom).toEqual([A]);
  });

  it("sends nothing when no Page owns the comment", async () => {
    const r = await privateReply.execute(ctx(), { platform: "FB", comment: "999_1", text: "Hi" });
    expect(r.ok).toBe(false);
    expect(h.privateFrom).toEqual([]);
  });
});

describe("one post read whole", () => {
  it("leaves out a hidden follow-up and follows the replies to the last one", async () => {
    connect([A]);
    thread = [
      { ...thread[0], comments: { data: [{ id: "r1", message: "10", from: { id: A }, created_time: minute(3) }], paging: { next: "https://fb.example/v1/500100_1/comments?after=1&access_token=token-111000" } } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      if (new URL(String(input)).pathname === "/v1/500100_1/comments") return json({ data: [{ id: "r2", message: "spam", from: { id: "7" }, created_time: minute(2), is_hidden: true }, { id: "r3", message: "and delivery?", from: { id: "9000" }, created_time: minute(1) }] });
      return graph(input, init);
    }));
    const r = await withAccounts({ META_FACEBOOK: A }, () => readFacebookPost("t1", parsePostRef(PA)!, { max: 50, deadline: Date.now() + 20_000 }));
    const replies = r.ok ? r.post.comments[0].replies : [];
    expect(replies.map((x) => [x.id, !!(x as { hidden?: boolean }).hidden])).toEqual([["r1", false], ["r2", true], ["r3", false]]);
  });
});
