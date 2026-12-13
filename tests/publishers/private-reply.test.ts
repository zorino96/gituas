import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/publishers/instagram", () => ({
  V: "https://graph.test/v1",
  getIgCred: vi.fn(async () => ({ token: "IG_TOKEN", igUserId: "IG_USER" })),
}));
vi.mock("@/lib/publishers/facebook", () => ({
  FB_V: "https://graph.test/v1",
  loadFbCred: vi.fn(async () => ({ token: "PAGE_TOKEN", pageId: "PAGE_1" })),
}));

vi.mock("@/lib/shop/pause", () => ({ pauseThread: vi.fn(async () => undefined) }));
vi.mock("@/lib/oauth/account-scope", () => ({ withAccounts: async (_choice: unknown, fn: () => Promise<unknown>) => fn() }));

import { pauseThread } from "@/lib/shop/pause";
import { sendPrivateReply } from "@/lib/publishers/private-reply-send";
import { ckb } from "@/lib/i18n/ckb";
import { privateReplyAr, privateReplyCkb, privateReplyEn, privateReplyCopy, type PrivateReplyCopy } from "@/lib/i18n/private-reply";
import { friendlyError } from "@/app/app/format";
import { privateReplyToComment } from "@/lib/publishers/instagram-engage";
import { privateReplyToPageComment } from "@/lib/publishers/facebook-engage";
import { buildPrivateReply, privateReplyFailure, PRIVATE_REPLY_MAX_CHARS } from "@/lib/publishers/private-reply";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildPrivateReply", () => {
  it("builds the comment_id recipient with a text message for Instagram", () => {
    expect(buildPrivateReply("IG", "17900", { text: "  Price is 20 ✨  " })).toEqual({
      ok: true,
      body: { recipient: { comment_id: "17900" }, message: { text: "Price is 20 ✨" } },
    });
  });

  it("refuses an image on Instagram (text only)", () => {
    expect(buildPrivateReply("IG", "1", { imageUrl: "https://media.gituas.com/a.jpg" })).toEqual({ ok: false, reason: "image_on_instagram" });
  });

  it("sends one https image to Messenger as an attachment", () => {
    expect(buildPrivateReply("FB", "2", { imageUrl: "https://media.gituas.com/a.jpg" })).toEqual({
      ok: true,
      body: { recipient: { comment_id: "2" }, message: { attachment: { type: "image", payload: { url: "https://media.gituas.com/a.jpg" } } } },
    });
  });

  it("refuses a plain http image URL and a message with both text and image", () => {
    expect(buildPrivateReply("FB", "2", { imageUrl: "http://x.test/a.jpg" })).toEqual({ ok: false, reason: "bad_image_url" });
    expect(buildPrivateReply("FB", "2", { text: "hi", imageUrl: "https://x.test/a.jpg" })).toEqual({ ok: false, reason: "both" });
  });

  it("refuses an empty message and a missing comment id", () => {
    expect(buildPrivateReply("IG", "1", { text: "   " })).toEqual({ ok: false, reason: "empty" });
    expect(buildPrivateReply("FB", " ", { text: "hi" })).toEqual({ ok: false, reason: "no_comment" });
  });

  it("enforces the length limits without truncating (Instagram 1000, Messenger 2000, emoji count once)", () => {
    expect(PRIVATE_REPLY_MAX_CHARS).toEqual({ IG: 1000, FB: 2000 });
    expect(buildPrivateReply("IG", "1", { text: "a".repeat(1000) }).ok).toBe(true);
    expect(buildPrivateReply("IG", "1", { text: "a".repeat(1001) })).toEqual({ ok: false, reason: "too_long" });
    expect(buildPrivateReply("FB", "1", { text: "a".repeat(2000) }).ok).toBe(true);
    expect(buildPrivateReply("FB", "1", { text: "a".repeat(2001) })).toEqual({ ok: false, reason: "too_long" });
    expect(buildPrivateReply("IG", "1", { text: "😀".repeat(1000) }).ok).toBe(true);
  });
});

describe("privateReplyFailure", () => {
  it("reads a second private reply to the same person as a duplicate", () => {
    expect(privateReplyFailure('IG private reply 400: {"message":"Only one message can be sent to the person who commented."}')).toBe("duplicate");
  });

  it("reads the 7-day rule as a window problem and anything else as other", () => {
    expect(privateReplyFailure("FB private reply 400: message must be sent within 7 days from when the comment was created")).toBe("window");
    expect(privateReplyFailure("FB private reply 500: internal")).toBe("other");
  });
});

describe("private reply copy", () => {
  it("has the same keys in ckb, ar and en", () => {
    const keys = (c: PrivateReplyCopy) => Object.keys(c).sort();
    expect(keys(privateReplyAr)).toEqual(keys(privateReplyCkb));
    expect(keys(privateReplyEn)).toEqual(keys(privateReplyCkb));
    expect(privateReplyCopy("en")).toBe(privateReplyEn);
    expect(privateReplyCopy("ar")).toBe(privateReplyAr);
    expect(privateReplyCopy("ckb")).toBe(privateReplyCkb);
  });

  it("is not rewritten by friendlyError, so the owner reads the words written here", () => {
    for (const c of [privateReplyCkb, privateReplyAr, privateReplyEn]) {
      for (const msg of [c.empty, c.duplicate, c.window, c.failed, c.sent, c.tooLong(1000)]) {
        expect(friendlyError(msg, ckb)).toBe(msg);
      }
    }
  });
});

describe("privateReplyToComment (Instagram)", () => {
  it("posts the recipient comment_id and text to the account's messages edge with a Bearer token", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ recipient_id: "R1", message_id: "m_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await privateReplyToComment("tenant-1", "C1", "Hello");
    expect(r).toEqual({ ok: true, data: { messageId: "m_1" } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.test/v1/IG_USER/messages");
    expect(JSON.parse(String(init.body))).toEqual({ recipient: { comment_id: "C1" }, message: { text: "Hello" } });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer IG_TOKEN");
  });

  it("returns Meta's error text when the second reply to the same person is refused, without calling Meta", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "Only one message can be sent to the person who commented.", code: 100 } }), { status: 400 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await privateReplyToComment("tenant-1", "C1", "Again");
    expect(r.ok).toBe(false);
    expect(privateReplyFailure(r.error ?? "")).toBe("duplicate");
    const none = await privateReplyToComment("tenant-1", "C1", "x".repeat(1001));
    expect(none).toEqual({ ok: false, error: "IG private reply refused: too_long" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("privateReplyToPageComment (Messenger)", () => {
  it("sends an image attachment to the Page messages edge", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ recipient_id: "P", message_id: "m_2" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await privateReplyToPageComment("tenant-1", "FC1", { imageUrl: "https://media.gituas.com/p.jpg" });
    expect(r).toEqual({ ok: true, data: { messageId: "m_2" } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.test/v1/PAGE_1/messages");
    expect(JSON.parse(String(init.body))).toEqual({
      recipient: { comment_id: "FC1" },
      message: { attachment: { type: "image", payload: { url: "https://media.gituas.com/p.jpg" } } },
    });
  });
});

describe("sendPrivateReply (shared rules for the app and MCP)", () => {
  it("pauses the thread only after Meta accepts the message", async () => {
    vi.mocked(pauseThread).mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message_id: "m_9" }), { status: 200 })));
    expect(await sendPrivateReply({ tenantId: "t", platform: "IG", commentId: "C9", text: "Hi" })).toEqual({ ok: true });
    expect(pauseThread).toHaveBeenCalledWith("t", "META_INSTAGRAM", "C9", { forGood: true });
    vi.unstubAllGlobals();
  });

  it("does not pause or call Meta when the request is refused locally", async () => {
    vi.mocked(pauseThread).mockClear();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendPrivateReply({ tenantId: "t", platform: "IG", commentId: "C9", imageUrl: "https://x.test/a.jpg" })).toEqual({ ok: false, reason: "image_on_instagram" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pauseThread).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("reports the second-message refusal as duplicate and leaves the thread alone", async () => {
    vi.mocked(pauseThread).mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Only one message can be sent to the person who commented." } }), { status: 400 })));
    expect(await sendPrivateReply({ tenantId: "t", platform: "FB", commentId: "F1", text: "Again" })).toEqual({ ok: false, reason: "duplicate" });
    expect(pauseThread).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
