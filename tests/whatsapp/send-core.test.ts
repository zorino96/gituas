import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
  pauseThread: vi.fn(),
  accountFor: vi.fn(),
  head: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { store: h.store, conversationMessage: h.conversationMessage, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pauseThread }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));
vi.mock("@/lib/storage", () => ({ head: h.head, isStorageHost: (host: string) => host === "media.gituas.com" }));

import { sendWaDocument, sendWaFreeform, sendWaSticker, waStoreOf } from "@/lib/whatsapp/send-core";

const NOW = Date.UTC(2026, 11, 7, 12);
const HOUR = 3_600_000;
const BUYER = "9647701112222";
const STORE = { id: "S1", tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1", waPinEncrypted: null };
const PDF = "https://media.gituas.com/merchant/T1/chat-doc/list.pdf";

const fetchOk = () => vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ messages: [{ id: "wamid.OUT" }], contacts: [{ wa_id: BUYER }] }), { status: 200 }));

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.accountFor.mockResolvedValue({ accountId: "PN1", token: "TOK", platform: "WHATSAPP" });
  h.conversationMessage.findFirst.mockResolvedValue({ id: "in1", externalMessageId: "wamid.IN", createdAt: new Date(NOW - HOUR), content: "price?" });
  h.conversationMessage.create.mockResolvedValue({});
  h.auditLog.create.mockResolvedValue({});
  h.pauseThread.mockResolvedValue(undefined);
  h.head.mockResolvedValue({ contentType: "application/pdf", size: 300_000 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("waStoreOf", () => {
  it("is null when WhatsApp is not connected and flags a number without a stored PIN as coexistence", async () => {
    h.store.findFirst.mockResolvedValueOnce(null);
    expect(await waStoreOf("T1")).toBeNull();
    expect(await waStoreOf("T1")).toMatchObject({ id: "S1", waPhoneNumberId: "PN1", coexistence: true });
    h.store.findFirst.mockResolvedValueOnce({ ...STORE, waPinEncrypted: "enc" });
    expect(await waStoreOf("T1")).toMatchObject({ coexistence: false });
  });
});

describe("sendWaFreeform", () => {
  it("sends inside the window, stores the line, pauses the bot, audits", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    const r = await sendWaFreeform({ tenantId: "T1", to: BUYER, body: { type: "text", text: { body: "hi" } }, logText: "hi", audit: "app.x", note: "n", now: NOW });
    expect(r).toEqual({ ok: true, id: "wamid.OUT" });
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toMatchObject({ messaging_product: "whatsapp", to: BUYER, type: "text" });
    expect(h.conversationMessage.create.mock.calls[0][0].data).toMatchObject({ platform: "WHATSAPP", direction: "OUTBOUND", content: "hi", authorId: BUYER, externalMessageId: "wamid.OUT" });
    expect(h.pauseThread).toHaveBeenCalledWith("T1", "WHATSAPP", BUYER);
    expect(h.auditLog.create).toHaveBeenCalled();
  });

  it("refuses outside the 24-hour window and never calls WhatsApp", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    h.conversationMessage.findFirst.mockResolvedValue({ id: "in1", externalMessageId: "w", createdAt: new Date(NOW - 25 * HOUR), content: "hi" });
    expect(await sendWaFreeform({ tenantId: "T1", to: BUYER, body: { type: "text" }, logText: "x", audit: "a", note: "n", now: NOW })).toEqual({ ok: false, reason: "outside_window" });
    h.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await sendWaFreeform({ tenantId: "T1", to: BUYER, body: { type: "text" }, logText: "x", audit: "a", note: "n", now: NOW })).toEqual({ ok: false, reason: "outside_window" });
    expect(f).not.toHaveBeenCalled();
  });

  it("never writes to a buyer whose newest message is STOP", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    h.conversationMessage.findFirst.mockResolvedValue({ id: "in1", externalMessageId: "w", createdAt: new Date(NOW - HOUR), content: "STOP" });
    expect(await sendWaFreeform({ tenantId: "T1", to: BUYER, body: { type: "text" }, logText: "x", audit: "a", note: "n", now: NOW })).toEqual({ ok: false, reason: "opted_out" });
    expect(f).not.toHaveBeenCalled();
  });

  it("is refused when WhatsApp is not connected", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await sendWaFreeform({ tenantId: "T1", to: BUYER, body: { type: "text" }, logText: "x", audit: "a", note: "n", now: NOW })).toEqual({ ok: false, reason: "not_connected" });
  });

  it("a reaction quotes the buyer's newest message id, is not stored and does not silence the bot", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    const r = await sendWaFreeform({
      tenantId: "T1",
      to: BUYER,
      body: (last) => (last.messageId ? { type: "reaction", reaction: { message_id: last.messageId, emoji: "👍" } } : null),
      logText: null,
      keepBot: true,
      audit: "a",
      note: "n",
      now: NOW,
    });
    expect(r.ok).toBe(true);
    expect(JSON.parse(String(f.mock.calls[0][1]?.body)).reaction).toEqual({ message_id: "wamid.IN", emoji: "👍" });
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
    expect(h.pauseThread).not.toHaveBeenCalled();
  });

  it("nothing to build (no message id to react to) sends nothing", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    h.conversationMessage.findFirst.mockResolvedValue({ id: "in1", externalMessageId: null, createdAt: new Date(NOW - HOUR), content: "hi" });
    expect(await sendWaFreeform({ tenantId: "T1", to: BUYER, body: (l) => (l.messageId ? {} : null), logText: null, audit: "a", note: "n", now: NOW })).toEqual({ ok: false, reason: "missing" });
    expect(f).not.toHaveBeenCalled();
  });

  it("a Meta refusal comes back with its error and stores nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: 131026, message: "Message undeliverable" } }), { status: 400 })));
    const r = await sendWaFreeform({ tenantId: "T1", to: BUYER, body: { type: "text" }, logText: "x", audit: "a", note: "n", now: NOW });
    expect(r).toMatchObject({ ok: false, reason: "failed" });
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });
});

describe("sendWaDocument", () => {
  it("sends a stored PDF by link with caption and file name", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    const r = await sendWaDocument({ tenantId: "T1", to: BUYER, url: PDF, caption: "Prices", filename: "prices.pdf", now: NOW });
    expect(r.ok).toBe(true);
    expect(h.head).toHaveBeenCalledWith("merchant/T1/chat-doc/list.pdf");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toMatchObject({ type: "document", document: { link: PDF, caption: "Prices", filename: "prices.pdf" } });
    expect(h.conversationMessage.create.mock.calls[0][0].data.content).toBe("[document] prices.pdf - Prices");
  });

  it("refuses another workspace's file, a wrong type and a big file before WhatsApp is asked", async () => {
    const f = fetchOk();
    vi.stubGlobal("fetch", f);
    expect(await sendWaDocument({ tenantId: "T1", to: BUYER, url: "https://media.gituas.com/merchant/T2/chat-doc/x.pdf", now: NOW })).toEqual({ ok: false, reason: "bad_url" });
    expect(await sendWaDocument({ tenantId: "T1", to: BUYER, url: "https://evil.example/merchant/T1/x.pdf", now: NOW })).toEqual({ ok: false, reason: "bad_url" });
    h.head.mockResolvedValueOnce({ contentType: "image/png", size: 10 });
    expect(await sendWaDocument({ tenantId: "T1", to: BUYER, url: PDF, now: NOW })).toEqual({ ok: false, reason: "type" });
    h.head.mockResolvedValueOnce({ contentType: "application/pdf", size: 13 * 1024 * 1024 });
    expect(await sendWaDocument({ tenantId: "T1", to: BUYER, url: PDF, now: NOW })).toEqual({ ok: false, reason: "too_big" });
    h.head.mockRejectedValueOnce(new Error("404"));
    expect(await sendWaDocument({ tenantId: "T1", to: BUYER, url: PDF, now: NOW })).toEqual({ ok: false, reason: "missing" });
    expect(f).not.toHaveBeenCalled();
  });

  it("a caption over 1024 characters is refused, not cut", async () => {
    vi.stubGlobal("fetch", fetchOk());
    expect(await sendWaDocument({ tenantId: "T1", to: BUYER, url: PDF, caption: "c".repeat(1025), now: NOW })).toEqual({ ok: false, reason: "caption_long" });
  });
});

describe("sendWaSticker", () => {
  it("takes a WebP up to 500 KB only", async () => {
    vi.stubGlobal("fetch", fetchOk());
    const url = "https://media.gituas.com/merchant/T1/s.webp";
    h.head.mockResolvedValueOnce({ contentType: "image/webp", size: 90_000 });
    expect((await sendWaSticker({ tenantId: "T1", to: BUYER, url, now: NOW })).ok).toBe(true);
    h.head.mockResolvedValueOnce({ contentType: "image/png", size: 90_000 });
    expect(await sendWaSticker({ tenantId: "T1", to: BUYER, url, now: NOW })).toEqual({ ok: false, reason: "type" });
    h.head.mockResolvedValueOnce({ contentType: "image/webp", size: 600_000 });
    expect(await sendWaSticker({ tenantId: "T1", to: BUYER, url, now: NOW })).toEqual({ ok: false, reason: "too_big" });
  });
});
