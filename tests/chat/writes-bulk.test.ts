import { beforeEach, describe, expect, it, vi } from "vitest";

// reply_to_comments: ONE card for many comments, then the batch is stored (not sent inside the request), the day's action fence is counted per
// send, a stored-batch failure falls back to a paced inline send, and /mcp never counts the fence twice.

const h = vi.hoisted(() => ({
  fb: { connected: true, accountId: "fb1", name: "Page" } as { connected: boolean; accountId?: string; name?: string },
  ig: { connected: true, accountId: "ig1", name: "shop" } as { connected: boolean; accountId?: string; name?: string },
  pages: 1,
  granted: null as number | null,
  enqueued: [] as any[],
  queueOk: true,
  linked: [] as any[],
  read: { ok: true, items: [] as any[] } as any,
}));

vi.mock("@/lib/db", () => ({ db: { tenant: { findUnique: vi.fn(async () => ({ mcpPlan: null, mcpPaidUntil: null, gituasPlan: null, gituasPaidUntil: null })) } } }));
vi.mock("@/app/app/data", () => ({
  loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: Array.from({ length: h.pages }, (_, i) => ({ id: "fb1", name: `Page ${i}` })), META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })),
  loadConnections: vi.fn(async () => ({ META_FACEBOOK: h.fb, META_INSTAGRAM: h.ig, TIKTOK: { connected: false }, YOUTUBE: { connected: false } })),
  loadPosts: vi.fn(async () => ({ posts: [], errors: [] })),
}));
vi.mock("@/app/app/actions", () => ({ publishAction: vi.fn(), saveWhatsAppAction: vi.fn(), replyToCommentAction: vi.fn(), setCommentHiddenAction: vi.fn(), sendMessageAction: vi.fn() }));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));
vi.mock("@/app/app/assistant/run-shop-tool", () => ({ cleanAttachments: vi.fn(), resolveShop: vi.fn(), runShopToolNamed: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (lang: string) => (lang === "ar" ? ar : lang === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/ai/slots", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/slots")>()),
  takeDaily: vi.fn(async (_s: string, _m: string, wanted: number) => (h.granted === null ? wanted : Math.min(wanted, h.granted))),
}));
vi.mock("@/lib/chat/jobs", () => ({ linkChatJob: vi.fn(async (i: any) => void h.linked.push(i)) }));
vi.mock("@/lib/chat/tools/reads-live", () => ({ readPostComments: vi.fn(async () => h.read) }));
vi.mock("@/lib/comments/batch", async (orig) => ({
  ...(await orig<typeof import("@/lib/comments/batch")>()),
  enqueueCommentBatch: vi.fn(async (i: any) => {
    h.enqueued.push(i);
    return h.queueOk ? { id: "batch1" } : null;
  }),
  runItems: vi.fn(async (items: any[]) => {
    // The inline fallback: the first two comments get sent, the rest is left.
    items.slice(0, 2).forEach((it) => (it.result = { ...(it.publicText ? { pub: "sent" } : {}), ...(it.privateText ? { priv: "sent" } : {}) }));
    return { finished: false, rate: 0 };
  }),
  refundUnsent: vi.fn(async () => undefined),
}));

import { takeDaily } from "@/lib/ai/slots";
import { runItems, refundUnsent } from "@/lib/comments/batch";
import { buildItems, fitName, replyToComments } from "@/lib/chat/tools/writes-bulk";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";

const ctxOf = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 60_000, ...over });
const parse = (a: unknown) => replyToComments.schema.parse(a);
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ToolRefusal);
  return (e as ToolRefusal).message;
};
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ comment: `c${i + 1}`, from: `user${i + 1}` }));

beforeEach(() => {
  vi.clearAllMocks();
  h.fb = { connected: true, accountId: "fb1", name: "Page" };
  h.ig = { connected: true, accountId: "ig1", name: "shop" };
  h.pages = 1;
  h.granted = null;
  h.enqueued = [];
  h.queueOk = true;
  h.linked = [];
  h.read = { ok: true, items: [] };
});

describe("the tool's shape", () => {
  it("is an outbound write that always needs the person's Confirm", () => {
    expect(replyToComments).toMatchObject({ kinds: ["shop"], permission: "engage", risk: "outbound" });
    expect(replyToComments.textFields).toEqual(["publicText", "privateText", "items.*.text"]);
  });

  it("takes 1 to 200 comments and refuses 0 or 201, and an unknown platform", () => {
    expect(() => parse({ platform: "IG", items: [], publicText: "x" })).toThrow();
    expect(() => parse({ platform: "IG", items: many(201), publicText: "x" })).toThrow();
    expect(parse({ platform: "IG", items: many(200), publicText: "x" }).items).toHaveLength(200);
    expect(() => parse({ platform: "TT", items: many(1), publicText: "x" })).toThrow();
  });

  it("tells the model to use list_comments with post and ONE card, never one card per comment", () => {
    expect(replyToComments.description).toMatch(/list_comments/);
    expect(replyToComments.description).toMatch(/one card|ONE card|never one/i);
  });
});

describe("the card", () => {
  it("is ONE card for all the comments: the count, the first three names, the texts and how it is sent", async () => {
    const card = await replyToComments.card(ctxOf(), parse({ platform: "IG", items: many(82), publicText: "Sent you the link", privateText: "The link: shop.example" }));
    const text = JSON.stringify(card);
    expect(text).toContain("82");
    expect(text).toContain("user1, user2, user3");
    expect(text).toContain("79");
    expect(text).toContain("Sent you the link");
    expect(text).toContain("The link: shop.example");
    expect(card.pin).toBeUndefined();
  });

  it("shows its own text of an item next to the shared one", async () => {
    const card = await replyToComments.card(ctxOf(), parse({ platform: "FB", items: [{ comment: "c1", text: "Special for you" }, { comment: "c2" }], publicText: "Thanks" }));
    expect(JSON.stringify(card)).toContain("Special for you");
  });

  it("drops a comment named twice", async () => {
    const card = await replyToComments.card(ctxOf(), parse({ platform: "FB", items: [{ comment: "c1" }, { comment: "c1" }, { comment: "c2" }], publicText: "Thanks" }));
    expect(card.lines.find((l) => l.value === "2")).toBeTruthy();
  });

  it("refuses: a comment that would get nothing, Instagram like, a text over the limit, a platform that is not connected", async () => {
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", items: many(2) })))).toMatch(/would get nothing/);
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", items: many(2), publicText: "x", like: true })))).toMatch(/like/i);
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", items: many(2), publicText: "x".repeat(2201) })))).toMatch(/2200/);
    h.ig = { connected: false };
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", items: many(2), publicText: "x" })))).toMatch(/not connected/i);
  });

  it("with post: reads the post once and answers the comments that wait, pinned to the exact ids the card shows", async () => {
    h.read = {
      ok: true,
      items: [
        { id: "w1", author: "Ali", state: "unanswered" },
        { id: "done", author: "Sara", state: "answered" },
        { id: "w2", author: "Dana", state: "unanswered" },
      ],
    };
    const card = await replyToComments.card(ctxOf(), parse({ platform: "IG", post: "https://www.instagram.com/reel/DAbCdEfGh12/", publicText: "Sent" }));
    expect(card.pin).toEqual({ items: [{ comment: "w1", from: "Ali" }, { comment: "w2", from: "Dana" }] });
    expect(JSON.stringify(card)).toContain("Ali, Dana");
  });

  it("with post: refuses a link of the other platform, junk, a post not found and a post with nothing waiting", async () => {
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "FB", post: "https://www.instagram.com/reel/DAbCdEfGh12/", publicText: "x" })))).toMatch(/Instagram link/);
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "FB", post: "hello", publicText: "x" })))).toMatch(/link/);
    h.read = { ok: false, reason: "not_found" };
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", post: "https://www.instagram.com/p/DAbCdEfGh12/", publicText: "x" })))).toMatch(/not found/);
    h.read = { ok: true, items: [{ id: "a", author: "x", state: "answered" }] };
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", post: "https://www.instagram.com/p/DAbCdEfGh12/", publicText: "x" })))).toMatch(/no comment waiting/);
  });

  it("refuses when neither items nor post is given", async () => {
    expect(await refusal(replyToComments.card(ctxOf(), parse({ platform: "IG", publicText: "x" })))).toMatch(/items|post/);
  });
});

describe("fitName", () => {
  it("keeps a pinned name within the schema's 60 UTF-16 units, even for a long name of emoji", () => {
    const emoji = String.fromCodePoint(0x1f600).repeat(50);
    expect(fitName("a".repeat(80))!.length).toBeLessThanOrEqual(60);
    expect(fitName(emoji)!.length).toBeLessThanOrEqual(60);
    expect(fitName("Ali")).toBe("Ali");
    expect(fitName("")).toBeUndefined();
    expect(parse({ platform: "FB", items: [{ comment: "c1", from: fitName(emoji) }], publicText: "x" }).items).toHaveLength(1);
  });
});

describe("buildItems", () => {
  it("gives each comment its own text or the shared one, the private message, and the like on Facebook only", () => {
    const fb = buildItems([{ comment: "a", text: "own" }, { comment: "b" }], { platform: "FB", publicText: "shared", privateText: "dm", like: true });
    expect(fb.items).toEqual([
      { comment: "a", publicText: "own", privateText: "dm", like: true },
      { comment: "b", publicText: "shared", privateText: "dm", like: true },
    ]);
    const ig = buildItems([{ comment: "a", from: "ali" }], { platform: "IG", publicText: "shared", like: true });
    expect(ig.items).toEqual([{ comment: "a", author: "ali", publicText: "shared" }]);
    expect(buildItems([{ comment: "a" }], { platform: "IG" }).missing).toBe(1);
  });
});

describe("confirming", () => {
  const args = (n: number, extra: Record<string, unknown> = {}) => parse({ platform: "IG", items: many(n), publicText: "Sent", privateText: "Link", ...extra });

  it("stores ONE batch (it does not send inside the request), links it to the thread, and answers at once", async () => {
    const r = await replyToComments.execute(ctxOf(), args(82));
    expect(r.ok).toBe(true);
    expect(h.enqueued).toHaveLength(1);
    expect(h.enqueued[0]).toMatchObject({ tenantId: "t1", threadId: "th1", source: "chat", platform: "IG", accountId: "ig1", lang: "en" });
    expect(h.enqueued[0].items).toHaveLength(82);
    expect(h.linked).toEqual([expect.objectContaining({ kind: "comments", jobId: "batch1", threadId: "th1" })]);
    expect(runItems).not.toHaveBeenCalled();
    expect((r as any).data).toMatchObject({ queued: 82, batch: "batch1" });
  });

  it("counts the day's fence per send: 82 comments x 2 sends = 164; the Confirm itself took the first", async () => {
    await replyToComments.execute(ctxOf(), args(82));
    expect(takeDaily).toHaveBeenCalledWith("t1", expect.any(String), 163, expect.any(Number));
    expect(h.enqueued[0].meter).toMatchObject({ actions: 163 });
  });

  it("reports what the day's fence has no room for instead of dropping it silently", async () => {
    h.granted = 9; // room for the Confirm's own place plus 9 = 10 sends = 5 comments x 2
    const r = await replyToComments.execute(ctxOf(), args(8));
    const items = h.enqueued[0].items;
    expect(items.slice(0, 5).every((i: any) => !i.result)).toBe(true);
    expect(items.slice(5).every((i: any) => i.result?.pub === "daily_limit" && i.result?.priv === "daily_limit")).toBe(true);
    expect((r as any).data).toMatchObject({ queued: 5, notQueuedForTheDaysLimit: 3 });
  });

  it("over /mcp the fences were taken before it got here: no extra count, the meter carries the mcp mark", async () => {
    await replyToComments.execute(ctxOf({ threadId: "mcp" }), args(10));
    expect(takeDaily).not.toHaveBeenCalled();
    expect(h.enqueued[0]).toMatchObject({ source: "mcp", threadId: null });
    expect(h.enqueued[0].meter).toMatchObject({ mcp: true, actions: 20 });
    expect(h.linked).toEqual([]);
  });

  it("when the queue cannot be written, sends what fits now (paced), gives back the places of the rest, and says so", async () => {
    h.queueOk = false;
    const r = await replyToComments.execute(ctxOf(), args(10));
    expect(runItems).toHaveBeenCalledTimes(1);
    expect(refundUnsent).toHaveBeenCalledTimes(1);
    expect(r.ok).toBe(true);
    expect((r as any).data).toMatchObject({ sent: 2 });
    expect((r as any).data.notSent).toBe(16);
  });

  it("over /mcp, an inline fallback that sent nothing leaves the give-back to /mcp (never twice)", async () => {
    h.queueOk = false;
    vi.mocked(runItems).mockImplementationOnce(async () => ({ finished: false, rate: 0 }));
    const r = await replyToComments.execute(ctxOf({ threadId: "mcp" }), args(3));
    expect(r.ok).toBe(false);
    expect(refundUnsent).not.toHaveBeenCalled();
  });

  it("queues nothing when the day's fence has no room beyond the Confirm's own place for the first comment", async () => {
    h.granted = 0; // 2 sends per comment, only the Confirm's 1 place
    const r = await replyToComments.execute(ctxOf(), args(3));
    expect(r.ok).toBe(false);
    expect(h.enqueued).toEqual([]);
  });

  it("says the card is stale when a platform got disconnected between the card and Confirm", async () => {
    h.ig = { connected: false };
    const r = await replyToComments.execute(ctxOf(), args(3));
    expect(r.ok).toBe(false);
    expect(h.enqueued).toEqual([]);
  });
});
