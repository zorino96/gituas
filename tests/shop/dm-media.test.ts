import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/publishers/instagram", () => ({
  V: "https://graph.test/v1",
  getIgCred: vi.fn(async () => ({ token: "IG_TOKEN", igUserId: "IG_USER" })),
}));
vi.mock("@/lib/publishers/facebook", () => ({
  FB_V: "https://graph.test/v1",
  loadFbCred: vi.fn(async () => ({ token: "PAGE_TOKEN", pageId: "PAGE_1" })),
}));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: vi.fn(async () => undefined) }));
vi.mock("@/lib/oauth/account-scope", () => ({ withAccounts: async (_c: unknown, fn: () => Promise<unknown>) => fn() }));
const findMedia = vi.fn();
vi.mock("@/lib/db", () => ({ db: { mcpMedia: { findFirst: (...a: unknown[]) => findMedia(...a) } } }));
const headMock = vi.fn();
vi.mock("@/lib/storage", async () => {
  const host = await import("@/lib/storage-host");
  return { head: (...a: unknown[]) => headMock(...a), isStorageHost: host.isStorageHost };
});

import { pauseThread } from "@/lib/shop/pause";
import { ownedPathname, sendDmMedia } from "@/lib/shop/dm-media-send";
import { checkDmMedia, dmMaxMb, dmMediaBody, igMediaShareBody, isWindowError } from "@/lib/publishers/dm-media";
import { dmMediaAr, dmMediaCkb, dmMediaCopy, dmMediaEn, dmMediaError } from "@/lib/i18n/dm-media";
import { friendlyError } from "@/app/app/format";
import { ckb } from "@/lib/i18n/ckb";

const MB = 1024 * 1024;
const URL1 = "https://media.gituas.com/merchant/T1/dm-1.jpg";

beforeEach(() => {
  vi.clearAllMocks();
  headMock.mockResolvedValue({ contentType: "image/jpeg", size: 2 * MB });
});
afterEach(() => vi.unstubAllGlobals());

describe("checkDmMedia", () => {
  it("takes JPEG and PNG pictures up to 8 MB on Instagram, refuses 8 MB + 1", () => {
    expect(checkDmMedia("IG", "image/jpeg", 8 * MB)).toEqual({ ok: true, kind: "image" });
    expect(checkDmMedia("IG", "image/png", 1)).toEqual({ ok: true, kind: "image" });
    expect(checkDmMedia("IG", "image/jpeg", 8 * MB + 1)).toEqual({ ok: false, reason: "too_big", maxMb: 8 });
  });
  it("takes a picture up to 25 MB on Messenger", () => {
    expect(checkDmMedia("FB", "image/jpeg", 20 * MB)).toEqual({ ok: true, kind: "image" });
    expect(checkDmMedia("FB", "image/jpeg", 25 * MB + 1)).toEqual({ ok: false, reason: "too_big", maxMb: 25 });
  });
  it("sorts video, audio and PDF, 25 MB each", () => {
    expect(checkDmMedia("IG", "video/mp4", 25 * MB)).toEqual({ ok: true, kind: "video" });
    expect(checkDmMedia("IG", "video/quicktime", 1)).toEqual({ ok: true, kind: "video" });
    expect(checkDmMedia("IG", "audio/mp4", 1)).toEqual({ ok: true, kind: "audio" });
    expect(checkDmMedia("IG", "application/pdf", 1)).toEqual({ ok: true, kind: "file" });
    expect(checkDmMedia("IG", "video/mp4", 25 * MB + 1)).toMatchObject({ ok: false, reason: "too_big", maxMb: 25 });
  });
  it("refuses WebP and GIF on Instagram, GIF is fine on Messenger", () => {
    expect(checkDmMedia("IG", "image/webp", 1)).toEqual({ ok: false, reason: "type" });
    expect(checkDmMedia("IG", "image/gif", 1)).toEqual({ ok: false, reason: "type" });
    expect(checkDmMedia("FB", "image/gif", 1)).toEqual({ ok: true, kind: "image" });
  });
  it("ignores content-type parameters and case, and refuses an empty file", () => {
    expect(checkDmMedia("IG", "Image/JPEG; foo=bar", 5)).toEqual({ ok: true, kind: "image" });
    expect(checkDmMedia("IG", "image/jpeg", 0)).toMatchObject({ ok: false, reason: "too_big" });
  });
  it("dmMaxMb", () => {
    expect(dmMaxMb("IG", "image")).toBe(8);
    expect(dmMaxMb("IG", "video")).toBe(25);
    expect(dmMaxMb("FB", "image")).toBe(25);
  });
});

describe("request bodies", () => {
  it("Instagram: no messaging_type", () => {
    expect(dmMediaBody("IG", "U1", "image", "https://x/y.jpg")).toEqual({ recipient: { id: "U1" }, message: { attachment: { type: "image", payload: { url: "https://x/y.jpg" } } } });
  });
  it("Messenger: RESPONSE messaging type", () => {
    expect(dmMediaBody("FB", "P1", "video", "https://x/y.mp4")).toEqual({
      recipient: { id: "P1" },
      messaging_type: "RESPONSE",
      message: { attachment: { type: "video", payload: { url: "https://x/y.mp4" } } },
    });
  });
  it("MEDIA_SHARE carries the post id", () => {
    expect(igMediaShareBody("U1", "179")).toEqual({ recipient: { id: "U1" }, message: { attachment: { type: "MEDIA_SHARE", payload: { id: "179" } } } });
  });
  it("recognises Meta's window refusals", () => {
    expect(isWindowError("This message is sent outside of allowed window")).toBe(true);
    expect(isWindowError("2534022 something")).toBe(true);
    expect(isWindowError("Invalid parameter")).toBe(false);
  });
});

describe("ownedPathname", () => {
  it("accepts our storage under this workspace only", () => {
    expect(ownedPathname("T1", URL1)).toBe("merchant/T1/dm-1.jpg");
    expect(ownedPathname("T2", URL1)).toBeNull();
    expect(ownedPathname("T1", "http://media.gituas.com/merchant/T1/a.jpg")).toBeNull();
    expect(ownedPathname("T1", "https://evil.com/merchant/T1/a.jpg")).toBeNull();
    expect(ownedPathname("T1", "https://media.gituas.com/merchant/T1/../T2/a.jpg")).toBeNull();
    expect(ownedPathname("T1", "https://u:p@media.gituas.com/merchant/T1/a.jpg")).toBeNull();
    expect(ownedPathname("T1", "not a url")).toBeNull();
  });
});

describe("sendDmMedia", () => {
  const ok = (id = "m1") => vi.fn(async () => new Response(JSON.stringify({ message_id: id }), { status: 200 }));

  it("sends a picture on Instagram, checks the stored file, pauses the thread", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    const r = await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1 });
    expect(r).toEqual({ ok: true, kind: "image" });
    expect(headMock).toHaveBeenCalledWith("merchant/T1/dm-1.jpg");
    const [target, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(target).toBe("https://graph.test/v1/IG_USER/messages");
    expect(JSON.parse(String(init.body))).toMatchObject({ recipient: { id: "U1" }, message: { attachment: { type: "image", payload: { url: URL1 } } }, access_token: "IG_TOKEN" });
    expect(pauseThread).toHaveBeenCalledWith("T1", "META_INSTAGRAM", "U1");
  });

  it("sends a library video on Messenger by media id", async () => {
    findMedia.mockResolvedValue({ url: "https://media.gituas.com/merchant/T1/v.mp4", pathname: "merchant/T1/v.mp4" });
    headMock.mockResolvedValue({ contentType: "video/mp4", size: 20 * MB });
    const f = ok();
    vi.stubGlobal("fetch", f);
    const r = await sendDmMedia({ tenantId: "T1", platform: "FB", recipientId: "P1", mediaId: "med1" });
    expect(r).toEqual({ ok: true, kind: "video" });
    expect(findMedia).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "med1", tenantId: "T1" } }));
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ messaging_type: "RESPONSE", message: { attachment: { type: "video" } }, access_token: "PAGE_TOKEN" });
    expect(pauseThread).toHaveBeenCalledWith("T1", "META_FACEBOOK", "P1");
  });

  it("refuses an oversized Instagram picture BEFORE calling Meta", async () => {
    headMock.mockResolvedValue({ contentType: "image/jpeg", size: 9 * MB });
    const f = ok();
    vi.stubGlobal("fetch", f);
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1 })).toEqual({ ok: false, reason: "too_big", maxMb: 8 });
    expect(f).not.toHaveBeenCalled();
    expect(pauseThread).not.toHaveBeenCalled();
  });

  it("refuses a WebP picture on Instagram and a foreign address", async () => {
    headMock.mockResolvedValue({ contentType: "image/webp", size: 1000 });
    const f = ok();
    vi.stubGlobal("fetch", f);
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1 })).toEqual({ ok: false, reason: "type", maxMb: undefined });
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: "https://evil.com/a.jpg" })).toEqual({ ok: false, reason: "bad_url" });
    expect(f).not.toHaveBeenCalled();
  });

  it("argument errors: nothing, both, someone else's media id, a post on Messenger", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1" })).toEqual({ ok: false, reason: "no_media" });
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1, mediaId: "x" })).toEqual({ ok: false, reason: "both" });
    findMedia.mockResolvedValue(null);
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", mediaId: "x" })).toEqual({ ok: false, reason: "missing" });
    expect(await sendDmMedia({ tenantId: "T1", platform: "FB", recipientId: "P1", igPostId: "179" })).toEqual({ ok: false, reason: "ig_only" });
    expect(f).not.toHaveBeenCalled();
  });

  it("a missing stored file is 'missing'", async () => {
    headMock.mockRejectedValue(new Error("Storage: not found (404)"));
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1 })).toEqual({ ok: false, reason: "missing" });
  });

  it("keeps the 24-hour refusal as 'window' and does not pause the thread", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "This message is sent outside of allowed window.", error_subcode: 2534022 } }), { status: 400 })));
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1 })).toEqual({ ok: false, reason: "window" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: 10, message: "x" } }), { status: 400 })));
    expect(await sendDmMedia({ tenantId: "T1", platform: "FB", recipientId: "P1", url: URL1 })).toEqual({ ok: false, reason: "window" });
    expect(pauseThread).not.toHaveBeenCalled();
  });

  it("any other Meta error is 'other'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Invalid parameter", code: 100 } }), { status: 400 })));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", url: URL1 })).toEqual({ ok: false, reason: "other" });
  });

  it("sends a published post as a card (Instagram only)", async () => {
    const f = ok();
    vi.stubGlobal("fetch", f);
    expect(await sendDmMedia({ tenantId: "T1", platform: "IG", recipientId: "U1", igPostId: "179" })).toEqual({ ok: true, kind: "post" });
    expect(headMock).not.toHaveBeenCalled();
    expect(JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({ message: { attachment: { type: "MEDIA_SHARE", payload: { id: "179" } } } });
  });
});

describe("words", () => {
  it("has the same keys in ckb, ar and en, all non-empty", () => {
    expect(Object.keys(dmMediaAr).sort()).toEqual(Object.keys(dmMediaCkb).sort());
    expect(Object.keys(dmMediaEn).sort()).toEqual(Object.keys(dmMediaCkb).sort());
    for (const c of [dmMediaCkb, dmMediaAr, dmMediaEn]) for (const v of Object.values(c)) expect(typeof v === "function" ? v(8) : v).toBeTruthy();
  });
  it("plain words survive friendlyError unchanged, the window sentence comes from the shared dictionary", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const c = dmMediaCopy(lang);
      for (const r of ["too_big", "type", "missing", "other"]) {
        const text = dmMediaError(r, c, "WINDOW", 8);
        expect(friendlyError(text, ckb)).toBe(text);
      }
      expect(dmMediaError("window", c, "WINDOW")).toBe("WINDOW");
    }
  });
});
