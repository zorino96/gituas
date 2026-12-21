import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  telegramChat: { findFirst: vi.fn() },
  telegramPost: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/telegram/account", () => ({ tgTokenFor: vi.fn(async () => "123:TEST") }));

import { classOf } from "@/lib/publishers/failure";
import { publishToTelegram } from "@/lib/publishers/telegram";
import { telegramProblem } from "@/lib/merchant/telegram-rules";

const MB = 1024 * 1024;
const OWN = "https://media.gituas.com/merchant/t1/";
const photo = (n: number, size = 1 * MB) => ({ url: `${OWN}p${n}.jpg`, kind: "photo" as const, size, mime: "image/jpeg" });
const video = (size = 10 * MB) => ({ url: `${OWN}v.mp4`, kind: "video" as const, size, mime: "video/mp4" });

type Call = { method: string; body: unknown };
let calls: Call[];
let tgAnswer: (method: string, body: unknown) => Response;

const okMsg = (id = 7) => new Response(JSON.stringify({ ok: true, result: { message_id: id, chat: { id: -1001 } } }), { status: 200 });

beforeEach(() => {
  process.env.TELEGRAM_ENABLED = "1";
  delete process.env.TELEGRAM_TENANTS;
  calls = [];
  tgAnswer = () => okMsg();
  h.store.findFirst.mockReset().mockResolvedValue({ id: "s1", tenantId: "t1", tgBotId: "123" });
  h.telegramChat.findFirst
    .mockReset()
    .mockResolvedValue({ id: "c1", chatId: "-1001", kind: "channel", username: "shopchan", canPost: true });
  h.telegramPost.create.mockReset().mockResolvedValue({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith(OWN)) return new Response(new Uint8Array(32), { status: 200 });
      const method = url.split("/").pop() as string;
      const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(String(init?.body ?? "{}"));
      calls.push({ method, body });
      return tgAnswer(method, body);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TELEGRAM_ENABLED;
});

const noToken = (r: unknown) => expect(JSON.stringify(r)).not.toContain("123:TEST");

describe("publishToTelegram", () => {
  it("flag off: nothing happens", async () => {
    delete process.env.TELEGRAM_ENABLED;
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "hi" });
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });

  it("text goes out as sendMessage, one TelegramPost row, permalink", async () => {
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "hello" });
    expect(r).toEqual({ ok: true, externalId: "7", permalinkUrl: "https://t.me/shopchan/7", chatId: "-1001" });
    expect(calls.map((c) => c.method)).toEqual(["sendMessage"]);
    expect(h.telegramPost.create).toHaveBeenCalledTimes(1);
    expect(h.telegramPost.create.mock.calls[0][0].data).toMatchObject({ messageId: "7", kind: "text", preview: "hello", pinned: false });
    noToken(r);
  });

  it("private channel gets a t.me/c link", async () => {
    h.telegramChat.findFirst.mockResolvedValue({ id: "c1", chatId: "-1001234", kind: "channel", username: null, canPost: true });
    const r = await publishToTelegram("t1", "s1", { chatId: "-1001234", caption: "x" });
    expect(r.permalinkUrl).toBe("https://t.me/c/1234/7");
  });

  it("a photo up to 5 MB goes by URL", async () => {
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "c", items: [photo(1, 4 * MB)] });
    expect(r.ok).toBe(true);
    expect(calls[0]).toMatchObject({ method: "sendPhoto", body: { photo: photo(1).url, caption: "c" } });
  });

  it("an 8 MB photo is uploaded (multipart)", async () => {
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "c", items: [photo(1, 8 * MB)] });
    expect(r.ok).toBe(true);
    expect(calls[0].method).toBe("sendPhoto");
    expect((calls[0].body as Record<string, unknown>).photo).toBeDefined();
    expect((calls[0].body as Record<string, unknown>).photo).not.toBe(photo(1).url);
  });

  it("a 30 MB video is uploaded, 60 MB is refused with words and no request", async () => {
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", items: [video(30 * MB)] });
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(["sendVideo"]);
    expect((calls[0].body as Record<string, unknown>).video).not.toBe(video().url); // a file part, not a link
    const big = await publishToTelegram("t1", "s1", { chatRowId: "c1", items: [video(60 * MB)] });
    expect(big).toMatchObject({ ok: false });
    expect(big.error).toContain("at most 50 MB");
    expect(classOf(big.error as string)).toBe("file");
    expect(calls).toHaveLength(1); // only the 30 MB upload
  });

  it("an album of 3 mixed files is one sendMediaGroup, ids kept", async () => {
    tgAnswer = () =>
      new Response(
        JSON.stringify({ ok: true, result: [1, 2, 3].map((n) => ({ message_id: 40 + n, chat: { id: -1001 } })) }),
        { status: 200 },
      );
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "set", items: [photo(1), photo(2), video(3 * MB)] });
    expect(r).toMatchObject({ ok: true, externalId: "41" });
    expect(calls.map((c) => c.method)).toEqual(["sendMediaGroup"]);
    expect(h.telegramPost.create.mock.calls[0][0].data).toMatchObject({ kind: "album", albumIds: "41,42,43" });
  });

  it("a 1500 character caption with media is refused with words; splitCaption sends two messages", async () => {
    const text = "a".repeat(1500);
    const refused = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: text, items: [photo(1)] });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("splitCaption");
    expect(classOf(refused.error as string)).toBe("file");
    expect(calls).toHaveLength(0);

    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: text, items: [photo(1)], splitCaption: true });
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(["sendPhoto", "sendMessage"]);
    expect((calls[0].body as Record<string, unknown>).caption).toBeUndefined();
    expect(calls[1].body).toMatchObject({ text, reply_parameters: { message_id: 7 } });
    expect(h.telegramPost.create).toHaveBeenCalledTimes(1);
  });

  it("a 429 passes the error text through as the classifier expects", async () => {
    tgAnswer = () =>
      new Response(
        JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests: retry after 12", parameters: { retry_after: 12 } }),
        { status: 429 },
      );
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "x" });
    expect(r.error).toBe("Telegram 429: Too Many Requests: retry after 12");
    expect(classOf(r.error as string)).toBe("passes_by_itself");
    expect(h.telegramPost.create).not.toHaveBeenCalled();
  });

  it("a timeout is the maybe-published text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw Object.assign(new Error("t"), { name: "TimeoutError" });
      }),
    );
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "x" });
    expect(r.error).toBe("Telegram 0: timeout");
    expect(classOf(r.error as string)).toBe("maybe_published");
    noToken(r);
  });

  it("a failing pin is only a warning", async () => {
    tgAnswer = (method) =>
      method === "pinChatMessage"
        ? new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: not enough rights to pin a message" }), { status: 400 })
        : okMsg();
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "x", pin: true });
    expect(r.ok).toBe(true);
    expect(r.warning).toContain("could not be pinned");
    expect(h.telegramPost.create.mock.calls[0][0].data.pinned).toBe(false);
    noToken(r);
  });

  it("a pin that works is recorded", async () => {
    tgAnswer = (method) => (method === "pinChatMessage" ? new Response(JSON.stringify({ ok: true, result: true }), { status: 200 }) : okMsg());
    await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "x", pin: true });
    expect(h.telegramPost.create.mock.calls[0][0].data.pinned).toBe(true);
  });

  it("a poll in a channel is anonymous", async () => {
    const r = await publishToTelegram("t1", "s1", { chatRowId: "c1", poll: { question: "Which?", options: ["a", "b"], anonymous: false } });
    expect(r.ok).toBe(true);
    expect(calls[0]).toMatchObject({ method: "sendPoll", body: { is_anonymous: true } });
    expect(h.telegramPost.create.mock.calls[0][0].data).toMatchObject({ kind: "poll", preview: "Which?" });
  });

  it("a chat without post rights, or unknown, is refused before any call", async () => {
    h.telegramChat.findFirst.mockResolvedValue({ id: "c1", chatId: "-1001", kind: "channel", username: null, canPost: false });
    const a = await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "x" });
    expect(a.error).toBe("Telegram 403: not admin");
    h.telegramChat.findFirst.mockResolvedValue(null);
    const b = await publishToTelegram("t1", "s1", { chatRowId: "zz", caption: "x" });
    expect(classOf(b.error as string)).toBe("reconnect");
    expect(calls).toHaveLength(0);
  });

  it("a file from outside our storage is refused", async () => {
    const r = await publishToTelegram("t1", "s1", {
      chatRowId: "c1",
      items: [{ url: "https://evil.example/x.jpg", kind: "photo", size: 1000, mime: "image/jpeg" }],
    });
    expect(r.error).toContain("own Gituas workspace");
    expect(calls).toHaveLength(0);
  });

  it("hashtags are added only when given", async () => {
    await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "hi", hashtags: ["Shop Now", "deal"] });
    expect(calls[0].body).toMatchObject({ text: "hi\n\n#Shop_Now #deal" });
    calls.length = 0;
    await publishToTelegram("t1", "s1", { chatRowId: "c1", caption: "hi" });
    expect(calls[0].body).toMatchObject({ text: "hi" });
  });
});

describe("telegramProblem", () => {
  it("story, album of one, eleven files, mixed documents, text too long", () => {
    expect(telegramProblem({ surface: "story" })).toContain("no stories");
    expect(telegramProblem({ surface: "album", items: [photo(1)] })).toContain("at least 2");
    expect(telegramProblem({ items: Array.from({ length: 11 }, (_, n) => photo(n)) })).toContain("at most 10");
    expect(telegramProblem({ items: [photo(1), { url: `${OWN}d.pdf`, kind: "document", size: 10, mime: "application/pdf" }] })).toContain("Documents");
    expect(telegramProblem({ caption: "a".repeat(4097) })).toContain("4096");
    expect(telegramProblem({ caption: "a".repeat(4096) })).toBeNull();
  });
  it("a photo over 10 MB, a file of unknown kind", () => {
    expect(telegramProblem({ items: [photo(1, 11 * MB)] })).toContain("10 MB");
    expect(telegramProblem({ items: [{ url: `${OWN}a`, kind: "audio" as never, size: 1, mime: "audio/mpeg" }] })).toContain("not supported");
  });
});
