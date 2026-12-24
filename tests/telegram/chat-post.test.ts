import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Telegram posting tools of the owner chat (TP28): contract, flag off, every tool, the confirm token of delete, other stores refused.
const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  telegramChat: { findMany: vi.fn(), findFirst: vi.fn() },
  telegramPost: { findFirst: vi.fn(), update: vi.fn() },
  scheduledPost: { findFirst: vi.fn() },
  auditLog: { create: vi.fn() },
  publishForWorkspace: vi.fn(),
  schedulePublishAction: vi.fn(),
  linkChatJob: vi.fn(),
  publishToTelegram: vi.fn(),
  tgTokenFor: vi.fn(),
  editText: vi.fn(),
  editCaption: vi.fn(),
  deleteMessage: vi.fn(),
  deleteMessages: vi.fn(),
  pinMessage: vi.fn(),
  unpinMessage: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: h.publishForWorkspace }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: h.schedulePublishAction, cancelScheduledAction: vi.fn(), updateScheduledAction: vi.fn() }));
vi.mock("@/lib/chat/jobs", () => ({ linkChatJob: h.linkChatJob, moveChatJob: vi.fn() }));
vi.mock("@/lib/publishers/telegram", () => ({ publishToTelegram: h.publishToTelegram }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: h.tgTokenFor }));
vi.mock("@/lib/telegram/api-more", async (orig) => ({
  ...(await orig<typeof import("@/lib/telegram/api-more")>()),
  editText: h.editText,
  editCaption: h.editCaption,
  deleteMessage: h.deleteMessage,
  deleteMessages: h.deleteMessages,
  pinMessage: h.pinMessage,
  unpinMessage: h.unpinMessage,
}));

import { telegramPostTools, TELEGRAM_POST_TOOL_NAMES } from "@/lib/chat/tools/more-tg-post";
import { TG_CAPTION_MAX, TG_POLL_EXPLANATION_MAX, TG_POLL_OPTION_MAX, TG_POLL_QUESTION_MAX } from "@/lib/telegram/api-more";
import { ToolRefusal, type ToolCtx, type WriteTool } from "@/lib/chat/types";

const TOKEN = "123:TEST";
const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({
  tenantId: "t1",
  userId: "u1",
  role: "OWNER",
  kind: "shop",
  lang: "en",
  threadId: "th1",
  attachments: [
    { id: "a1", url: "https://blob.example/t1/a1.jpg", pathname: "t1/a1.jpg", kind: "image", name: "a1.jpg" },
    { id: "a2", url: "https://blob.example/t1/a2.mp4", pathname: "t1/a2.mp4", kind: "video", name: "a2.mp4" },
    { id: "d1", url: "https://blob.example/t1/d1.pdf", pathname: "t1/d1.pdf", kind: "document", name: "d1.pdf" },
  ],
  review: true,
  deadline: Date.now() + 30_000,
  ...over,
});
const tool = (name: string) => telegramPostTools.find((t) => t.name === name) as WriteTool;
const parse = (name: string, args: unknown) => tool(name).schema.parse(args);
const card = (name: string, args: unknown, c: ToolCtx = ctx()) => tool(name).card(c, parse(name, args));
const exec = (name: string, args: unknown, c: ToolCtx = ctx()) => tool(name).execute(c, parse(name, args));

const STORE = { id: "s1", tenantId: "t1", tgBotId: "42" };
const CH1 = { id: "c1", chatId: "-1001", kind: "channel", title: "Shop news", username: "shopnews", canPost: true };
const CH2 = { id: "c2", chatId: "-1002", kind: "channel", title: "Sales", username: null, canPost: true };
const POST = { id: "p1", chatId: "-1001", messageId: "77", kind: "text", preview: "Old text", albumIds: null, pinned: false };

const saved = { en: process.env.TELEGRAM_ENABLED, list: process.env.TELEGRAM_TENANTS };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  h.store.findFirst.mockResolvedValue(STORE);
  h.telegramChat.findMany.mockResolvedValue([CH1]);
  h.telegramChat.findFirst.mockResolvedValue(CH1);
  h.telegramPost.findFirst.mockResolvedValue(POST);
  h.telegramPost.update.mockResolvedValue({});
  h.auditLog.create.mockResolvedValue({});
  h.tgTokenFor.mockResolvedValue(TOKEN);
  h.publishForWorkspace.mockResolvedValue([{ target: "TG", accountId: "c1", ok: true, url: "https://t.me/shopnews/9" }]);
  h.schedulePublishAction.mockResolvedValue({ ok: true, id: "sp1", runAt: "2026-12-22T06:00:00.000Z" });
  h.publishToTelegram.mockResolvedValue({ ok: true, permalinkUrl: "https://t.me/shopnews/10" });
  h.linkChatJob.mockResolvedValue(true);
  for (const m of [h.editText, h.editCaption, h.pinMessage, h.unpinMessage, h.deleteMessage, h.deleteMessages]) m.mockResolvedValue({ ok: true, result: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (saved.en === undefined) delete process.env.TELEGRAM_ENABLED;
  else process.env.TELEGRAM_ENABLED = saved.en;
  if (saved.list === undefined) delete process.env.TELEGRAM_TENANTS;
  else process.env.TELEGRAM_TENANTS = saved.list;
});

describe("tool contract", () => {
  it("names are fixed and exported for the registry", () => {
    expect(telegramPostTools.map((t) => t.name)).toEqual([
      "post_telegram", "schedule_telegram_post", "edit_telegram_post", "delete_telegram_post", "pin_telegram_post", "unpin_telegram_post", "send_telegram_poll",
    ]);
    expect(TELEGRAM_POST_TOOL_NAMES).toEqual(telegramPostTools.map((t) => t.name));
  });

  it("shop kind, publish permission, long enough description, three labels, no token argument", () => {
    for (const t of telegramPostTools) {
      expect(t.kinds).toEqual(["shop"]);
      expect(t.permission).toBe("publish");
      expect(t.description.length).toBeGreaterThanOrEqual(40);
      for (const l of ["ckb", "ar", "en"] as const) expect(t.label(l).length).toBeGreaterThan(0);
      expect(JSON.stringify(t.schema.toJSONSchema?.() ?? {})).not.toMatch(/"token"/);
    }
  });

  it("risks: posts and polls public and counted, delete destructive, unpin low", () => {
    const by = (n: string) => tool(n);
    for (const n of ["post_telegram", "schedule_telegram_post", "send_telegram_poll"]) {
      expect(by(n).risk).toBe("public");
      expect(by(n).countsAsPost).toBe(true);
    }
    expect(by("edit_telegram_post").risk).toBe("public");
    expect(by("delete_telegram_post").risk).toBe("destructive");
    expect(by("pin_telegram_post").risk).toBe("public");
    expect(by("unpin_telegram_post").risk).toBe("low");
  });

  it("free-text arguments are cleaned by the loop", () => {
    expect(tool("post_telegram").textFields).toEqual(["text"]);
    expect(tool("schedule_telegram_post").textFields).toEqual(["text"]);
    expect(tool("edit_telegram_post").textFields).toEqual(["text"]);
    expect(tool("send_telegram_poll").textFields).toEqual(["question", "options.*", "explanation"]);
  });

  it("schemas are strict (an unknown argument is refused) and the poll limits are the Bot API's", () => {
    expect(() => parse("post_telegram", { text: "x", token: "123:TEST" })).toThrow();
    expect(() => parse("delete_telegram_post", { post: "p1", extra: 1 })).toThrow();
    expect(TG_POLL_QUESTION_MAX).toBe(300);
    expect(TG_POLL_OPTION_MAX).toBe(100);
    expect(TG_POLL_EXPLANATION_MAX).toBe(200);
    expect(() => parse("send_telegram_poll", { channel: "c1", question: "q".repeat(301), options: ["a", "b"] })).toThrow();
    expect(() => parse("send_telegram_poll", { channel: "c1", question: "q", options: ["a"] })).toThrow();
    expect(() => parse("send_telegram_poll", { channel: "c1", question: "q", options: Array.from({ length: 13 }, (_, i) => `o${i}`) })).toThrow();
    expect(() => parse("send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b".repeat(101)] })).toThrow();
    expect(() => parse("post_telegram", { text: "x".repeat(4097) })).toThrow();
  });
});

describe("flag off", () => {
  const CALLS: [string, Record<string, unknown>][] = [
    ["post_telegram", { text: "hello" }],
    ["schedule_telegram_post", { text: "hello", when: "2026-12-22T09:00" }],
    ["edit_telegram_post", { post: "p1", text: "new" }],
    ["delete_telegram_post", { post: "p1" }],
    ["pin_telegram_post", { post: "p1" }],
    ["unpin_telegram_post", { post: "p1" }],
    ["send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b"] }],
  ];
  it.each(CALLS)("%s refuses in plain words and touches nothing", async (name, args) => {
    delete process.env.TELEGRAM_ENABLED;
    await expect(card(name, args)).rejects.toThrow(/not available/);
    const r = await exec(name, args);
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/not available/);
    for (const m of [h.store.findFirst, h.telegramChat.findMany, h.telegramPost.findFirst, h.publishForWorkspace, h.schedulePublishAction, h.publishToTelegram, h.pinMessage, h.deleteMessage, h.editText, fetchMock]) {
      expect(m).not.toHaveBeenCalled();
    }
  });

  it("a workspace outside the canary list is off too", async () => {
    process.env.TELEGRAM_TENANTS = "other";
    await expect(card("post_telegram", { text: "hello" })).rejects.toThrow(/not available/);
  });

  it("a workspace with no bot is told how to connect, without asking for a token", async () => {
    h.store.findFirst.mockResolvedValue(null);
    const e = await card("post_telegram", { text: "hello" }).catch((x) => x);
    expect(e).toBeInstanceOf(ToolRefusal);
    expect(e.message).toMatch(/Telegram page/);
    expect(e.message).toMatch(/Never ask for the token/);
  });
});

describe("post_telegram", () => {
  it("shows the card for the only channel", async () => {
    const c = await card("post_telegram", { text: "New shoes in stock", silent: true });
    const flat = JSON.stringify(c);
    expect(flat).toContain("Shop news");
    expect(flat).toContain("New shoes in stock");
    expect(flat).toContain("silent");
  });

  it("refuses to guess between several channels, and names the one without the post right", async () => {
    h.telegramChat.findMany.mockResolvedValue([CH1, CH2]);
    await expect(card("post_telegram", { text: "hi" })).rejects.toThrow(/Ask the owner which one/);
    h.telegramChat.findMany.mockResolvedValue([CH1, { ...CH2, canPost: false }]);
    await expect(card("post_telegram", { text: "hi", channels: ["c1", "c2"] })).rejects.toThrow(/no right to post in Sales/);
  });

  it("refuses a channel id that is not this shop's", async () => {
    h.telegramChat.findMany.mockResolvedValue([CH1]);
    await expect(card("post_telegram", { text: "hi", channels: ["c1", "zzz"] })).rejects.toThrow(/no Telegram channel of this shop with the id "zzz"/);
  });

  it("refuses an empty post, a document, an unknown file, a long caption", async () => {
    await expect(card("post_telegram", {})).rejects.toThrow(/needs a text, a picture or a video/);
    await expect(card("post_telegram", { media: ["d1"] })).rejects.toThrow(/not a picture or video/);
    await expect(card("post_telegram", { media: ["zz"] })).rejects.toThrow(/not a picture or video/);
    await expect(card("post_telegram", { text: "x".repeat(TG_CAPTION_MAX + 1), media: ["a1"] })).rejects.toThrow(/at most 1024/);
    await expect(card("post_telegram", { text: "x".repeat(TG_CAPTION_MAX + 1), media: ["a1"], split_caption: true })).resolves.toBeTruthy();
    await expect(card("post_telegram", { text: "hi", split_caption: true })).rejects.toThrow(/split_caption is for posts with files/);
  });

  it("posts through the publish engine to the TG target with the chosen channel and options", async () => {
    const r = await exec("post_telegram", { text: "Hello", media: ["a1"], pin: true, protect: true, link_preview: false });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("https://t.me/shopnews/9");
    const [ws, input] = h.publishForWorkspace.mock.calls[0];
    expect(ws).toEqual({ id: "t1", role: "OWNER" });
    expect(input.targets).toEqual(["TG"]);
    expect(input.accounts).toEqual({ TG: ["c1"] });
    expect(input.caption).toBe("Hello");
    expect(input.media).toEqual({ url: "https://blob.example/t1/a1.jpg", pathname: "t1/a1.jpg", type: "IMAGE" });
    expect(input.telegram).toEqual({ silent: false, protect: true, pin: true, linkPreview: false, splitCaption: false });
    expect(JSON.stringify(h.publishForWorkspace.mock.calls)).not.toContain(TOKEN);
  });

  it("an album goes as mediaList, text only has no media", async () => {
    await exec("post_telegram", { media: ["a1", "a2"], text: "cap" });
    expect(h.publishForWorkspace.mock.calls[0][1].mediaList).toHaveLength(2);
    expect(h.publishForWorkspace.mock.calls[0][1].media).toBeUndefined();
    await exec("post_telegram", { text: "only text" });
    expect(h.publishForWorkspace.mock.calls[1][1].media).toBeUndefined();
    expect(h.publishForWorkspace.mock.calls[1][1].mediaList).toBeUndefined();
  });

  it("says which channel worked and which did not, never throws", async () => {
    h.telegramChat.findMany.mockResolvedValue([CH1, CH2]);
    h.publishForWorkspace.mockResolvedValue([
      { target: "TG", accountId: "c1", ok: true, url: "https://t.me/shopnews/9" },
      { target: "TG", accountId: "c2", ok: false, error: "Telegram 403: not admin" },
    ]);
    const r = await exec("post_telegram", { text: "hi", channels: ["c1", "c2"] });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("Sales: not posted (Telegram 403: not admin)");
    h.telegramChat.findMany.mockResolvedValue([CH1]);
    h.publishForWorkspace.mockResolvedValue([{ target: "TG", accountId: "c1", ok: false, error: "Telegram 0: timeout" }]);
    expect((await exec("post_telegram", { text: "hi" })).ok).toBe(false);
    h.publishForWorkspace.mockResolvedValue({ error: "Pick a file." });
    expect(await exec("post_telegram", { text: "hi" })).toEqual({ ok: false, text: "Pick a file." });
  });
});

// A wall-clock time the workspace clock accepts (2 days ahead) and one it refuses (5 minutes ahead); the real schedule rules decide.
const wall = (ms: number): string => new Date(Date.now() + ms + 3 * 3_600_000).toISOString().slice(0, 16);
const GOOD = wall(2 * 86_400_000);
const SOON = wall(5 * 60_000);

describe("schedule_telegram_post", () => {
  // The schedule rules live in a big module that loads on first use.
  it("checks the time with the schedule rules and shows it on the card", async () => {
    const c = await card("schedule_telegram_post", { text: "Tomorrow", when: GOOD });
    expect(JSON.stringify(c)).toContain("Tomorrow");
    expect(c.lines.length).toBeGreaterThanOrEqual(3);
  }, 120_000);

  it("a time that is too soon stops the card", async () => {
    await expect(card("schedule_telegram_post", { text: "x", when: SOON })).rejects.toThrow(/at least 10 minutes/);
  }, 120_000);

  it("keeps the post through the schedule action and links the chat to it", async () => {
    const r = await exec("schedule_telegram_post", { text: "Later", media: ["a1"], when: GOOD, silent: true });
    expect(r.ok).toBe(true);
    const [input, when] = h.schedulePublishAction.mock.calls[0];
    expect(when).toBe(GOOD);
    expect(input.targets).toEqual(["TG"]);
    expect(input.accounts).toEqual({ TG: ["c1"] });
    expect(input.telegram.silent).toBe(true);
    expect(h.linkChatJob).toHaveBeenCalledWith(expect.objectContaining({ kind: "scheduled", jobId: "sp1", threadId: "th1" }));
    expect(h.publishForWorkspace).not.toHaveBeenCalled();
  });

  it("the schedule action's refusal is returned as it is", async () => {
    h.schedulePublishAction.mockResolvedValue({ ok: false, error: "Too far ahead." });
    expect(await exec("schedule_telegram_post", { text: "x", when: "2027-12-22T09:00" })).toEqual({ ok: false, text: "Too far ahead." });
  });

  it("requires the time", () => {
    expect(() => parse("schedule_telegram_post", { text: "x" })).toThrow();
    expect(() => parse("schedule_telegram_post", { text: "x", when: "tomorrow" })).toThrow();
  });
});

describe("edit_telegram_post", () => {
  it("edits a text post through editMessageText and keeps the preview", async () => {
    const r = await exec("edit_telegram_post", { post: "p1", text: "New text" });
    expect(r.ok).toBe(true);
    expect(h.editText).toHaveBeenCalledWith(TOKEN, "-1001", "77", "New text");
    expect(h.editCaption).not.toHaveBeenCalled();
    expect(h.telegramPost.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { preview: "New text" } });
  });

  it("edits the caption of a picture post, and a caption has its own limit", async () => {
    h.telegramPost.findFirst.mockResolvedValue({ ...POST, kind: "photo" });
    await exec("edit_telegram_post", { post: "p1", text: "Caption" });
    expect(h.editCaption).toHaveBeenCalledWith(TOKEN, "-1001", "77", "Caption");
    await expect(card("edit_telegram_post", { post: "p1", text: "x".repeat(TG_CAPTION_MAX + 1) })).rejects.toThrow(/at most 1024/);
  });

  it("refuses a poll and a text post made empty", async () => {
    h.telegramPost.findFirst.mockResolvedValue({ ...POST, kind: "poll" });
    await expect(card("edit_telegram_post", { post: "p1", text: "x" })).rejects.toThrow(/poll cannot be edited/);
    h.telegramPost.findFirst.mockResolvedValue(POST);
    await expect(card("edit_telegram_post", { post: "p1", text: "" })).rejects.toThrow(/cannot be made empty/);
  });

  it("refuses a post of another shop (the lookup is bound to this shop's store)", async () => {
    h.telegramPost.findFirst.mockResolvedValue(null);
    await expect(card("edit_telegram_post", { post: "other", text: "x" })).rejects.toThrow(/no Telegram post of this shop/);
    expect(h.telegramPost.findFirst.mock.calls[0][0].where).toEqual({ id: "other", storeId: "s1", deletedAt: null });
    const r = await exec("edit_telegram_post", { post: "other", text: "x" });
    expect(r.ok).toBe(false);
    expect(h.editText).not.toHaveBeenCalled();
  });

  it("refuses when the bot lost its admin right there, and reports Telegram's refusal without a token", async () => {
    h.telegramChat.findFirst.mockResolvedValue({ ...CH1, canPost: false });
    await expect(card("edit_telegram_post", { post: "p1", text: "x" })).rejects.toThrow(/no longer an admin of Shop news/);
    h.telegramChat.findFirst.mockResolvedValue(CH1);
    h.editText.mockResolvedValue({ ok: false, status: 400, code: 400, description: "Bad Request: message is not modified" });
    expect(await exec("edit_telegram_post", { post: "p1", text: "same" })).toEqual({ ok: false, text: "The post already has exactly that text." });
    h.editText.mockResolvedValue({ ok: false, status: 400, code: 400, description: "Bad Request: message to edit not found" });
    const r = await exec("edit_telegram_post", { post: "p1", text: "x" });
    expect(r.ok).toBe(false);
    expect(r.text).not.toContain(TOKEN);
  });

  it("over /mcp the first call only returns a confirm_token", async () => {
    const mcp = ctx({ threadId: "mcp" });
    process.env.AUTH_SECRET ||= "test-secret";
    const e = await card("edit_telegram_post", { post: "p1", text: "x" }, mcp).catch((x) => x);
    expect(e).toBeInstanceOf(ToolRefusal);
    expect(e.message).toMatch(/confirm_token "/);
  });
});

describe("delete_telegram_post", () => {
  it("in the app chat the card is the confirmation and the post is deleted and closed", async () => {
    const c = await card("delete_telegram_post", { post: "p1" });
    expect(JSON.stringify(c)).toContain("Old text");
    const r = await exec("delete_telegram_post", { post: "p1" });
    expect(r.ok).toBe(true);
    expect(h.deleteMessage).toHaveBeenCalledWith(TOKEN, "-1001", "77");
    expect(h.telegramPost.update.mock.calls[0][0].data.deletedAt).toBeInstanceOf(Date);
  });

  it("over /mcp it needs the token of the first call, for the same arguments only", async () => {
    process.env.AUTH_SECRET ||= "test-secret";
    const mcp = ctx({ threadId: "mcp" });
    const first = await card("delete_telegram_post", { post: "p1" }, mcp).catch((x) => x);
    expect(first).toBeInstanceOf(ToolRefusal);
    const token = /confirm_token "([^"]+)"/.exec(first.message)?.[1];
    expect(token).toBeTruthy();
    await expect(card("delete_telegram_post", { post: "p1", confirm_token: token }, mcp)).resolves.toBeTruthy();
    await expect(card("delete_telegram_post", { post: "p2", confirm_token: token }, mcp)).rejects.toThrow(/not valid for these arguments/);
    await expect(card("delete_telegram_post", { post: "p1", confirm_token: token }, ctx({ tenantId: "t2", threadId: "mcp" }))).rejects.toThrow();
  });

  it("an album is deleted as a whole", async () => {
    h.telegramPost.findFirst.mockResolvedValue({ ...POST, kind: "album", albumIds: "77,78,79" });
    await exec("delete_telegram_post", { post: "p1" });
    expect(h.deleteMessages).toHaveBeenCalledWith(TOKEN, "-1001", ["77", "78", "79"]);
    expect(h.deleteMessage).not.toHaveBeenCalled();
  });

  it("a post already gone from the channel is closed too; other errors keep the row", async () => {
    h.deleteMessage.mockResolvedValue({ ok: false, status: 400, code: 400, description: "Bad Request: message to delete not found" });
    const gone = await exec("delete_telegram_post", { post: "p1" });
    expect(gone.ok).toBe(true);
    expect(h.telegramPost.update).toHaveBeenCalled();
    h.telegramPost.update.mockClear();
    h.deleteMessage.mockResolvedValue({ ok: false, status: 403, code: 403, description: "Forbidden: bot is not a member of the channel chat" });
    const bad = await exec("delete_telegram_post", { post: "p1" });
    expect(bad.ok).toBe(false);
    expect(h.telegramPost.update).not.toHaveBeenCalled();
  });

  it("refuses a post of another shop", async () => {
    h.telegramPost.findFirst.mockResolvedValue(null);
    expect((await exec("delete_telegram_post", { post: "foreign" })).ok).toBe(false);
    expect(h.deleteMessage).not.toHaveBeenCalled();
  });
});

describe("pin and unpin", () => {
  it("pins, remembers it, and passes the silent option", async () => {
    const r = await exec("pin_telegram_post", { post: "p1", silent: true });
    expect(r.ok).toBe(true);
    expect(h.pinMessage).toHaveBeenCalledWith(TOKEN, "-1001", "77", true);
    expect(h.telegramPost.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { pinned: true } });
  });

  it("unpins and remembers it", async () => {
    const r = await exec("unpin_telegram_post", { post: "p1" });
    expect(r.ok).toBe(true);
    expect(h.unpinMessage).toHaveBeenCalledWith(TOKEN, "-1001", "77");
    expect(h.telegramPost.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { pinned: false } });
  });

  it("reports Telegram's refusal and leaves the row alone; a post of another shop is refused", async () => {
    h.pinMessage.mockResolvedValue({ ok: false, status: 400, code: 400, description: "Bad Request: not enough rights to pin a message" });
    const r = await exec("pin_telegram_post", { post: "p1" });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("not enough rights");
    expect(h.telegramPost.update).not.toHaveBeenCalled();
    h.telegramPost.findFirst.mockResolvedValue(null);
    await expect(card("unpin_telegram_post", { post: "foreign" })).rejects.toThrow(/no Telegram post of this shop/);
  });

  it("an unreadable token is reported without a token", async () => {
    h.tgTokenFor.mockResolvedValue(null);
    const r = await exec("pin_telegram_post", { post: "p1" });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Telegram page/);
  });
});

describe("send_telegram_poll", () => {
  it("shows the poll, sends it through the publisher with the channel row and says a channel poll is anonymous", async () => {
    const c = await card("send_telegram_poll", { channel: "c1", question: "Which colour?", options: ["Red", "Blue"] });
    expect(JSON.stringify(c)).toContain("Which colour?");
    const r = await exec("send_telegram_poll", { channel: "c1", question: "Which colour?", options: ["Red", "Blue"], silent: true });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("anonymous");
    expect(h.publishToTelegram).toHaveBeenCalledWith("t1", "s1", { chatRowId: "c1", poll: { question: "Which colour?", options: ["Red", "Blue"] }, silent: true });
  });

  it("a quiz converts the right answer to a 0-based index and needs one", async () => {
    await exec("send_telegram_poll", { channel: "c1", question: "2+2?", options: ["3", "4", "5"], quiz: true, correct_option: 2, explanation: "Four." });
    expect(h.publishToTelegram.mock.calls[0][2].poll).toEqual({ question: "2+2?", options: ["3", "4", "5"], quiz: true, correctOption: 1, explanation: "Four." });
    await expect(card("send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b"], quiz: true })).rejects.toThrow(/needs correct_option/);
    await expect(card("send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b"], quiz: true, correct_option: 3 })).rejects.toThrow(/more than the 2 options/);
    await expect(card("send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b"], correct_option: 1 })).rejects.toThrow(/quiz only/);
  });

  it("refuses a channel that is not this shop's or that the bot cannot post in; reports the publisher's refusal", async () => {
    h.telegramChat.findMany.mockResolvedValue([]);
    await expect(card("send_telegram_poll", { channel: "zzz", question: "q", options: ["a", "b"] })).rejects.toThrow(/no Telegram channel of this shop/);
    h.telegramChat.findMany.mockResolvedValue([{ ...CH1, canPost: false }]);
    await expect(card("send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b"] })).rejects.toThrow(/no right to post/);
    h.telegramChat.findMany.mockResolvedValue([CH1]);
    h.publishToTelegram.mockResolvedValue({ ok: false, error: "Telegram 400: poll needs 2 to 12 options" });
    const r = await exec("send_telegram_poll", { channel: "c1", question: "q", options: ["a", "b"] });
    expect(r).toEqual({ ok: false, text: "Telegram 400: poll needs 2 to 12 options" });
  });
});

describe("the scheduled-post tools accept a Telegram row", () => {
  it("cancel_scheduled_post and update_scheduled_post read a pending row by id whatever its target", { timeout: 120_000 }, async () => {
    const { ALL_TOOLS } = await import("@/lib/chat/tools/index");
    h.scheduledPost.findFirst.mockResolvedValue({ runAt: new Date(Date.now() + 3_600_000), input: { caption: "Later", targets: ["TG"], accounts: { TG: ["c1"] } } });
    const cancel = ALL_TOOLS.find((t) => t.name === "cancel_scheduled_post") as WriteTool;
    const update = ALL_TOOLS.find((t) => t.name === "update_scheduled_post") as WriteTool;
    const c1 = await cancel.card(ctx(), cancel.schema.parse({ post: "sp1" }));
    expect(JSON.stringify(c1)).toContain("Later");
    const c2 = await update.card(ctx(), update.schema.parse({ post: "sp1", caption: "Changed" }));
    expect(JSON.stringify(c2)).toContain("Changed");
    expect(h.scheduledPost.findFirst.mock.calls[0][0].where).toEqual({ id: "sp1", tenantId: "t1", status: "PENDING" });
  });
});
