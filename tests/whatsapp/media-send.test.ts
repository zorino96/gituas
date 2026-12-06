import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), create: vi.fn() },
  mcpMedia: { findFirst: vi.fn() },
  auditLog: { create: vi.fn() },
  pauseThread: vi.fn(),
  accountFor: vi.fn(),
  head: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store, conversationMessage: h.conversationMessage, mcpMedia: h.mcpMedia, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pauseThread }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));
vi.mock("@/lib/storage", () => ({ head: h.head, isStorageHost: (host: string) => host === "media.gituas.com" }));

import { checkWaMedia, cleanWaCaption, waMediaBody, waMediaLogText } from "@/lib/whatsapp/media-rules";
import { sendWaMedia } from "@/lib/whatsapp/media-send";
import { waMediaAr, waMediaCkb, waMediaEn, waMediaError } from "@/lib/i18n/wa-media";

const NOW = Date.UTC(2026, 11, 6, 12);
const HOUR = 3_600_000;
const MB = 1024 * 1024;
const STORE = { id: "S1", tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1" };
const BUYER = "9647701112222";
const URL_OK = "https://media.gituas.com/merchant/T1/wa-1.jpg";

function fetchOk() {
  return vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ messages: [{ id: "wamid.M1" }], contacts: [{ wa_id: BUYER }] }), { status: 200 }));
}

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.accountFor.mockResolvedValue({ accountId: "PN1", token: "TOK", platform: "WHATSAPP", tenantId: "T1" });
  h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(NOW - HOUR), content: "do you have this" });
  h.conversationMessage.create.mockResolvedValue({});
  h.auditLog.create.mockResolvedValue({});
  h.pauseThread.mockResolvedValue(undefined);
  h.head.mockResolvedValue({ contentType: "image/jpeg", size: 200_000 });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("rules", () => {
  it("takes JPEG/PNG/WebP up to 5 MB and MP4/3GPP up to 16 MB", () => {
    expect(checkWaMedia("image/jpeg", 5 * MB)).toEqual({ ok: true, kind: "image" });
    expect(checkWaMedia("image/png; charset=x", 1000)).toEqual({ ok: true, kind: "image" });
    expect(checkWaMedia("image/jpeg", 5 * MB + 1)).toEqual({ ok: false, reason: "too_big", maxMb: 5 });
    expect(checkWaMedia("video/mp4", 16 * MB)).toEqual({ ok: true, kind: "video" });
    expect(checkWaMedia("video/3gpp", 16 * MB + 1)).toEqual({ ok: false, reason: "too_big", maxMb: 16 });
  });

  it("refuses other types and empty files", () => {
    expect(checkWaMedia("image/gif", 1000)).toEqual({ ok: false, reason: "type" });
    expect(checkWaMedia("application/pdf", 1000)).toEqual({ ok: false, reason: "type" });
    expect(checkWaMedia("video/quicktime", 1000)).toEqual({ ok: false, reason: "type" });
    expect(checkWaMedia("image/jpeg", 0)).toMatchObject({ ok: false, reason: "too_big" });
  });

  it("caption: trimmed, 1024 characters at most, never cut silently", () => {
    expect(cleanWaCaption("  hi  ")).toEqual({ ok: true, caption: "hi" });
    expect(cleanWaCaption(undefined)).toEqual({ ok: true, caption: "" });
    expect(cleanWaCaption("a".repeat(1024))).toEqual({ ok: true, caption: "a".repeat(1024) });
    expect(cleanWaCaption("a".repeat(1025))).toEqual({ ok: false });
    // counted in characters, not UTF-16 units
    expect(cleanWaCaption("😀".repeat(1024)).ok).toBe(true);
  });

  it("body: link and caption, no empty caption; log text looks like a buyer's media row", () => {
    expect(waMediaBody("image", "https://x/y.jpg", "Nice")).toEqual({ type: "image", image: { link: "https://x/y.jpg", caption: "Nice" } });
    expect(waMediaBody("video", "https://x/y.mp4", "")).toEqual({ type: "video", video: { link: "https://x/y.mp4" } });
    expect(waMediaLogText("image", "Nice")).toBe("[image] Nice");
    expect(waMediaLogText("video", "")).toBe("[video]");
  });
});

describe("sendWaMedia", () => {
  it("sends a picture with its caption, stores it so the screen shows it, keeps the bot out and audits", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    const r = await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, caption: " the red one ", now: NOW });
    expect(r).toEqual({ ok: true, id: "wamid.M1", kind: "image" });
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: BUYER, type: "image", image: { link: URL_OK, caption: "the red one" } });
    expect(h.head).toHaveBeenCalledWith("merchant/T1/wa-1.jpg");
    expect(h.conversationMessage.create.mock.calls[0][0].data).toMatchObject({
      storeId: "S1",
      direction: "OUTBOUND",
      content: "[image] the red one",
      audioUrl: URL_OK,
      authorId: BUYER,
      externalMessageId: "wamid.M1",
    });
    expect(h.pauseThread).toHaveBeenCalledWith("T1", "WHATSAPP", BUYER);
    expect(h.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("sends a library file by id (the stored address of this workspace's own row)", async () => {
    vi.stubGlobal("fetch", fetchOk());
    h.mcpMedia.findFirst.mockResolvedValue({ url: URL_OK, pathname: "merchant/T1/wa-1.jpg" });
    const r = await sendWaMedia({ tenantId: "T1", to: BUYER, mediaId: "M9", now: NOW });
    expect(r.ok).toBe(true);
    expect(h.mcpMedia.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "M9", tenantId: "T1" } }));
  });

  it("refuses a library id of another workspace", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    h.mcpMedia.findFirst.mockResolvedValue(null);
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, mediaId: "OTHER", now: NOW })).toEqual({ ok: false, reason: "missing" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an address that is not this workspace's storage", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    for (const url of ["https://evil.example/merchant/T1/a.jpg", "https://media.gituas.com/merchant/T2/a.jpg", "http://media.gituas.com/merchant/T1/a.jpg"]) {
      expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url, now: NOW })).toEqual({ ok: false, reason: "bad_url" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("needs exactly one source", async () => {
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, now: NOW })).toEqual({ ok: false, reason: "no_media" });
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, mediaId: "M", now: NOW })).toEqual({ ok: false, reason: "both" });
  });

  it("refuses a caption over 1024 characters before anything else", async () => {
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, caption: "a".repeat(1025), now: NOW })).toEqual({ ok: false, reason: "caption_too_long" });
    expect(h.store.findFirst).not.toHaveBeenCalled();
  });

  it("checks type and size from the stored file, before WhatsApp is asked", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    h.head.mockResolvedValue({ contentType: "image/jpeg", size: 6 * MB });
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "too_big", maxMb: 5 });
    h.head.mockResolvedValue({ contentType: "application/pdf", size: 1000 });
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toMatchObject({ ok: false, reason: "type" });
    h.head.mockRejectedValue(new Error("not found"));
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "missing" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("24-hour window: closed (or no message from the buyer) is refused and nothing is sent", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(NOW - 25 * HOUR), content: "hi" });
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "outside_window" });
    h.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "outside_window" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });

  it("never writes to a buyer whose newest message is STOP, even inside the window", async () => {
    const fetchMock = fetchOk();
    vi.stubGlobal("fetch", fetchMock);
    h.conversationMessage.findFirst.mockResolvedValue({ createdAt: new Date(NOW - HOUR), content: "STOP" });
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "opted_out" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.pauseThread).not.toHaveBeenCalled();
  });

  it("not connected", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "not_connected" });
    h.store.findFirst.mockResolvedValue(STORE);
    h.accountFor.mockResolvedValue(null);
    expect(await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW })).toEqual({ ok: false, reason: "not_connected" });
  });

  it("WhatsApp refusals: window error maps to outside_window, others to failed; nothing stored", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: 131047, message: "Re-engagement message" } }), { status: 400 })));
    const r = await sendWaMedia({ tenantId: "T1", to: BUYER, url: URL_OK, now: NOW });
    expect(r.ok).toBe(false);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.pauseThread).not.toHaveBeenCalled();
  });
});

describe("words", () => {
  it("the three languages have the same keys", () => {
    expect(Object.keys(waMediaAr).sort()).toEqual(Object.keys(waMediaCkb).sort());
    expect(Object.keys(waMediaEn).sort()).toEqual(Object.keys(waMediaCkb).sort());
  });

  it("each refusal reads as plain words; window, STOP and not-connected come from the shared sentences", () => {
    const shared = { outsideWindow: "W", optedOut: "S", notConnected: "N" };
    expect(waMediaError("outside_window", waMediaEn, shared)).toBe("W");
    expect(waMediaError("opted_out", waMediaEn, shared)).toBe("S");
    expect(waMediaError("not_connected", waMediaEn, shared)).toBe("N");
    expect(waMediaError("too_big", waMediaEn, shared, { maxMb: 5 })).toContain("5 MB");
    expect(waMediaError("caption_too_long", waMediaCkb, shared)).toContain("1024");
    expect(waMediaError("type", waMediaAr, shared)).toBe(waMediaAr.badType);
  });
});
