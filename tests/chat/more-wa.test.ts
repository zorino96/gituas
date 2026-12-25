import { beforeEach, describe, expect, it, vi } from "vitest";

// The WhatsApp Batch 2 tools (OC-3-WA). The cores and the platform are replaced; what is tested is the tool layer: the card says what will happen in the
// person's language, a refusal is plain, every send goes through the one core (window, STOP), the arguments become the exact Cloud API body, /mcp gets the
// same tools, and what cannot be undone (a block) needs the AI app's own yes over /mcp.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

const h = vi.hoisted(() => ({
  findWhatsAppChat: vi.fn(),
  readWaChat: vi.fn(),
  sendWaFreeform: vi.fn(),
  sendWaDocument: vi.fn(),
  sendWaSticker: vi.fn(),
  waStoreOf: vi.fn(),
  uploadWaMedia: vi.fn(),
  setBlocked: vi.fn(),
  createMessageQr: vi.fn(),
  phoneHealth: vi.fn(),
  getBusinessProfile: vi.fn(),
  updateBusinessProfile: vi.fn(),
  messagingAnalytics: vi.fn(),
  pricingAnalytics: vi.fn(),
  messageStates: vi.fn(),
  speak: vi.fn(),
  auditCreate: vi.fn(),
  chargeAllowance: vi.fn(),
  refundAllowance: vi.fn(),
}));
vi.mock("@/lib/ai/render-spend", () => ({ chargeAllowance: h.chargeAllowance, refundAllowance: h.refundAllowance }));

vi.mock("@/lib/chat/tools/writes-wa", () => ({ findWhatsAppChat: h.findWhatsAppChat }));
vi.mock("@/lib/chat/tools/reads-wa-live", () => ({ readWaChat: h.readWaChat }));
vi.mock("@/lib/whatsapp/send-core", () => ({ sendWaFreeform: h.sendWaFreeform, sendWaDocument: h.sendWaDocument, sendWaSticker: h.sendWaSticker, waStoreOf: h.waStoreOf }));
vi.mock("@/lib/whatsapp/status", () => ({ messageStates: h.messageStates }));
vi.mock("@/lib/voice/tts", () => ({
  speak: h.speak,
  SpeechUnavailable: class SpeechUnavailable extends Error {
    constructor(public readonly reasons: string[]) {
      super("no voice");
    }
  },
}));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: h.auditCreate } } }));
vi.mock("@/lib/whatsapp/more-api", async (original) => ({
  ...(await original<typeof import("@/lib/whatsapp/more-api")>()),
  uploadWaMedia: h.uploadWaMedia,
  setBlocked: h.setBlocked,
  createMessageQr: h.createMessageQr,
  phoneHealth: h.phoneHealth,
  getBusinessProfile: h.getBusinessProfile,
  updateBusinessProfile: h.updateBusinessProfile,
  messagingAnalytics: h.messagingAnalytics,
  pricingAnalytics: h.pricingAnalytics,
}));

import { MORE_WA_TOOLS, block_whatsapp_user, create_whatsapp_qr, get_message_status, get_whatsapp_analytics, get_whatsapp_health, get_whatsapp_profile, healthWarnings, send_voice_note, send_whatsapp_document, send_whatsapp_extra, send_whatsapp_interactive, set_whatsapp_profile } from "@/lib/chat/tools/more-wa";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { toolSpecs, toolsFor } from "@/lib/chat/registry";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { mcpTools } from "@/lib/mcp/tools";
import { TOOL_GROUPS, groupOf } from "@/lib/tools/groups";

const ctx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "T1", userId: "U1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 20_000, ...over });
const CHAT = { buyerId: "9647701112222", ref: "wa_abcdefgh", name: "Awara", lines: [{ id: "m1", from: "them", text: "price?", at: "2026-12-07T08:00:00Z" }], lastInboundAt: "2026-12-07T08:00:00Z", lastInboundText: "price?" };
const STORE = { id: "S1", tenantId: "T1", waPhoneNumberId: "PN1", waBusinessId: "WABA1", coexistence: false, acc: { accountId: "PN1", token: "TOK", platform: "WHATSAPP" } };

beforeEach(() => {
  vi.clearAllMocks();
  h.findWhatsAppChat.mockResolvedValue(CHAT);
  h.readWaChat.mockResolvedValue({ connected: true, found: true, chat: { ...CHAT, lastInboundAt: new Date().toISOString() }, orderOpen: false });
  h.sendWaFreeform.mockResolvedValue({ ok: true, id: "wamid.X" });
  h.waStoreOf.mockResolvedValue(STORE);
  h.chargeAllowance.mockResolvedValue({ ok: true, charged: true });
  h.auditCreate.mockResolvedValue({});
});

describe("the registry", () => {
  it("offers all twelve tools to a shop owner, in one lazy group", () => {
    expect(MORE_WA_TOOLS).toHaveLength(12);
    for (const t of MORE_WA_TOOLS) {
      expect(ALL_TOOLS.some((x) => x.name === t.name), t.name).toBe(true);
      expect(toolsFor(ALL_TOOLS, "shop", "OWNER").some((x) => x.name === t.name), `${t.name} shop`).toBe(true);
      expect(groupOf(t.name), t.name).toBe("whatsapp_more");
      expect(t.description.length).toBeGreaterThanOrEqual(80);
      for (const l of ["ckb", "ar", "en"] as const) expect(t.label(l).length).toBeGreaterThan(0);
    }
    expect([...TOOL_GROUPS.whatsapp_more.tools].sort()).toEqual(MORE_WA_TOOLS.map((t) => t.name).sort());
  });

  it("is reachable from /mcp (the document tool, the AI voice note and the per-chat bot switch are chat only)", () => {
    const names = mcpTools.map((t) => t.name);
    for (const t of MORE_WA_TOOLS) expect(names.includes(t.name), t.name).toBe(!["send_whatsapp_document", "send_voice_note", "set_chat_bot"].includes(t.name));
    const sticker = mcpTools.find((t) => t.name === "send_whatsapp_extra")!;
    expect(Object.keys(sticker.inputSchema)).toContain("media_id");
    expect(Object.keys(sticker.inputSchema)).not.toContain("media");
    expect(Object.keys(sticker.inputSchema)).toContain("request_id");
    for (const n of ["send_whatsapp_interactive", "send_whatsapp_extra", "block_whatsapp_user", "create_whatsapp_qr", "set_whatsapp_profile"]) {
      expect(mcpTools.find((t) => t.name === n)!.scope, n).toBe("message");
    }
    for (const n of ["get_whatsapp_profile", "get_whatsapp_health", "get_whatsapp_analytics", "get_message_status"]) expect(mcpTools.find((t) => t.name === n)!.annotations.readOnlyHint, n).toBe(true);
  });

  it("keeps the tools out of what a model is sent until the group is opened, and the open group is small", () => {
    const always = toolsFor(ALL_TOOLS, "shop", "OWNER").filter((t) => !groupOf(t.name));
    expect(always.some((t) => MORE_WA_TOOLS.some((m) => m.name === t.name))).toBe(false);
    const own = toolsFor(ALL_TOOLS, "shop", "OWNER").filter((t) => groupOf(t.name) === "whatsapp_more");
    expect(JSON.stringify(toolSpecs(own)).length).toBeLessThan(13_000);
  });

  it("a member (staff) may read and send, but not change the WhatsApp setup; money, broadcast and bulk are not here", () => {
    const member = toolsFor(ALL_TOOLS, "shop", "MEMBER").map((t) => t.name);
    expect(member).toContain("get_whatsapp_health");
    expect(member).toContain("send_whatsapp_interactive");
    expect(MORE_WA_TOOLS.map((t) => t.name).join(" ")).not.toMatch(/broadcast|campaign|budget|pay/);
  });
});

describe("send_whatsapp_interactive", () => {
  const list = { conversation: "wa_abcdefgh", kind: "list" as const, body: "Which city?", button: "Choose", rows: [{ title: "Erbil" }, { title: "Duhok", description: "2 days" }] };

  it("card: to whom (never the number), the exact text, the choices; in all three languages", async () => {
    const c = await send_whatsapp_interactive.card(ctx(), list);
    expect(c.title).toBe("Choice list for the customer");
    const text = JSON.stringify(c.lines);
    expect(text).toContain("Awara");
    expect(text).toContain("Which city?");
    expect(text).toContain("Erbil | Duhok");
    expect(text).not.toContain("9647701112222");
    expect((await send_whatsapp_interactive.card(ctx({ lang: "ckb" }), list)).title).toMatch(/[؀-ۿ]/);
    expect((await send_whatsapp_interactive.card(ctx({ lang: "ar" }), list)).title).toMatch(/[؀-ۿ]/);
  });

  it("sends the Cloud API list through the one core, to the number the chat was found by", async () => {
    const r = await send_whatsapp_interactive.execute(ctx(), list);
    expect(r).toMatchObject({ ok: true, data: { platform: "WA", kind: "list" } });
    const req = h.sendWaFreeform.mock.calls[0][0];
    expect(req).toMatchObject({ tenantId: "T1", to: "9647701112222", logText: "Which city?" });
    expect(req.body.interactive).toMatchObject({ type: "list", action: { button: "Choose", sections: [{ rows: [{ id: "row_1_1", title: "Erbil" }, { id: "row_1_2", title: "Duhok", description: "2 days" }] }] } });
  });

  it("refuses what WhatsApp would refuse, in plain words, before anything is sent", async () => {
    await expect(send_whatsapp_interactive.card(ctx(), { ...list, rows: undefined })).rejects.toBeInstanceOf(ToolRefusal);
    await expect(send_whatsapp_interactive.card(ctx(), { ...list, rows: Array.from({ length: 11 }, (_, i) => ({ title: `c${i}` })) })).rejects.toThrow(/1 to 10/);
    await expect(send_whatsapp_interactive.card(ctx(), { ...list, button: "x".repeat(21) } as never)).rejects.toThrow(/20 characters/);
    await expect(send_whatsapp_interactive.card(ctx(), { conversation: "wa_abcdefgh", kind: "cta_url", body: "Track", button: "Track" })).rejects.toThrow(/https link/);
    await expect(send_whatsapp_interactive.card(ctx(), { conversation: "wa_abcdefgh", kind: "cta_url", body: "Track", button: "Track", url: "http://x.com" })).rejects.toThrow(/https/);
    expect(h.sendWaFreeform).not.toHaveBeenCalled();
  });

  it("a closed window or STOP is the chat lookup's refusal (nothing is sent)", async () => {
    h.findWhatsAppChat.mockRejectedValue(new ToolRefusal("The 24-hour window is closed"));
    await expect(send_whatsapp_interactive.card(ctx(), list)).rejects.toThrow(/24-hour/);
    h.findWhatsAppChat.mockResolvedValue(CHAT);
    h.sendWaFreeform.mockResolvedValue({ ok: false, reason: "outside_window" });
    const r = await send_whatsapp_interactive.execute(ctx(), list);
    expect(r.ok).toBe(false);
    h.sendWaFreeform.mockResolvedValue({ ok: false, reason: "opted_out" });
    expect((await send_whatsapp_interactive.execute(ctx(), list)).text).toMatch(/STOP/);
  });

  it("link button and location request build their own bodies", async () => {
    await send_whatsapp_interactive.execute(ctx(), { conversation: "wa_abcdefgh", kind: "cta_url", body: "Track your order", button: "Track", url: "https://gituas.com/o/1" });
    expect(h.sendWaFreeform.mock.calls[0][0].body.interactive).toMatchObject({ type: "cta_url", action: { name: "cta_url", parameters: { display_text: "Track", url: "https://gituas.com/o/1" } } });
    await send_whatsapp_interactive.execute(ctx(), { conversation: "wa_abcdefgh", kind: "location_request", body: "Please share your location" });
    expect(h.sendWaFreeform.mock.calls[1][0].body.interactive).toMatchObject({ type: "location_request_message", action: { name: "send_location" } });
  });

  it("link and text fields are cleaned by the loop (the url is one of them)", () => {
    expect(send_whatsapp_interactive.textFields).toEqual(expect.arrayContaining(["body", "url"]));
  });
});

describe("send_whatsapp_extra", () => {
  const base = { conversation: "wa_abcdefgh" };

  it("a reaction goes on the buyer's newest message, is not stored and leaves the bot on", async () => {
    await send_whatsapp_extra.execute(ctx(), { ...base, kind: "reaction", emoji: "👍" });
    const req = h.sendWaFreeform.mock.calls[0][0];
    expect(req).toMatchObject({ logText: null, keepBot: true });
    expect(req.body({ messageId: "wamid.IN" })).toEqual({ type: "reaction", reaction: { message_id: "wamid.IN", emoji: "👍" } });
    expect(req.body({ messageId: null })).toBeNull();
    await expect(send_whatsapp_extra.card(ctx(), { ...base, kind: "reaction", emoji: "yes" })).rejects.toThrow(/emoji/);
  });

  it("a reply quotes the buyer's newest message", async () => {
    const c = await send_whatsapp_extra.card(ctx(), { ...base, kind: "reply", text: "Yes, in stock" });
    expect(JSON.stringify(c.lines)).toContain("price?");
    await send_whatsapp_extra.execute(ctx(), { ...base, kind: "reply", text: "Yes, in stock" });
    const req = h.sendWaFreeform.mock.calls[0][0];
    expect(req.body({ messageId: "wamid.IN" })).toEqual({ type: "text", text: { body: "Yes, in stock", preview_url: true }, context: { message_id: "wamid.IN" } });
    expect(req.logText).toBe("Yes, in stock");
  });

  it("a contact card needs a name and a real number", async () => {
    await send_whatsapp_extra.execute(ctx(), { ...base, kind: "contact", contact_name: "Shop 2", contact_phone: "+964 770 111 3333" });
    expect(h.sendWaFreeform.mock.calls[0][0].body.contacts[0].phones[0]).toMatchObject({ wa_id: "9647701113333" });
    await expect(send_whatsapp_extra.card(ctx(), { ...base, kind: "contact", contact_name: "Shop 2", contact_phone: "123" })).rejects.toThrow(/7 to 15 digits/);
  });

  it("a sticker is an attached picture of this chat, checked again by the core", async () => {
    const att = { id: "a1", url: "https://media.gituas.com/merchant/T1/s.webp", pathname: "merchant/T1/s.webp", kind: "image" as const, name: "s.webp" };
    h.sendWaSticker.mockResolvedValue({ ok: true, id: "wamid.S" });
    expect((await send_whatsapp_extra.execute(ctx({ attachments: [att] }), { ...base, kind: "sticker", media: "a1" })).ok).toBe(true);
    expect(h.sendWaSticker).toHaveBeenCalledWith({ tenantId: "T1", to: "9647701112222", url: att.url });
    await expect(send_whatsapp_extra.card(ctx(), { ...base, kind: "sticker", media: "a9" })).rejects.toThrow(/attached/);
    h.sendWaSticker.mockResolvedValue({ ok: false, reason: "type" });
    expect((await send_whatsapp_extra.execute(ctx({ attachments: [att] }), { ...base, kind: "sticker", media: "a1" })).text).toMatch(/WebP/);
  });
});

describe("send_whatsapp_document", () => {
  const doc = { id: "a1", url: "https://media.gituas.com/merchant/T1/chat-doc/p.pdf", pathname: "merchant/T1/chat-doc/p.pdf", kind: "document" as const, name: "prices.pdf" };
  it("sends an attached PDF with its name and caption", async () => {
    h.sendWaDocument.mockResolvedValue({ ok: true, id: "wamid.D" });
    const r = await send_whatsapp_document.execute(ctx({ attachments: [doc] }), { conversation: "wa_abcdefgh", media: "a1", caption: "Prices" });
    expect(r.ok).toBe(true);
    expect(h.sendWaDocument).toHaveBeenCalledWith({ tenantId: "T1", to: "9647701112222", url: doc.url, caption: "Prices", filename: "prices.pdf" });
  });
  it("only a document attached in this chat; a picture is refused", async () => {
    const pic = { ...doc, kind: "image" as const };
    await expect(send_whatsapp_document.card(ctx({ attachments: [pic] }), { conversation: "wa_abcdefgh", media: "a1" })).rejects.toThrow(/PDF or text document/);
    await expect(send_whatsapp_document.card(ctx(), { conversation: "wa_abcdefgh", media: "a1" })).rejects.toBeInstanceOf(ToolRefusal);
  });
});

describe("send_voice_note", () => {
  const args = { conversation: "wa_abcdefgh", text: "سڵاو، بەرهەمەکە ئامادەیە" };
  it("card says the voice is AI-made", async () => {
    const c = await send_voice_note.card(ctx(), args);
    expect(c.title).toBe("Voice note");
    expect(JSON.stringify(c.lines)).toContain("made by AI");
  });
  it("reads the text aloud, uploads the MP3 and sends it as an audio message", async () => {
    h.speak.mockResolvedValue({ audio: Buffer.from([1, 2, 3]), mime: "audio/mpeg", provider: "pawan" });
    h.uploadWaMedia.mockResolvedValue({ ok: true, id: "MEDIA9" });
    const r = await send_voice_note.execute(ctx(), args);
    expect(r).toMatchObject({ ok: true, data: { kind: "audio" } });
    expect(h.speak).toHaveBeenCalledWith({ tenantId: "T1", text: args.text, lang: "ckb", gender: "male", mp3: true });
    expect(h.uploadWaMedia).toHaveBeenCalledWith("PN1", "TOK", expect.objectContaining({ mime: "audio/mpeg" }));
    const req = h.sendWaFreeform.mock.calls[0][0];
    expect(req.body).toEqual({ type: "audio", audio: { id: "MEDIA9" } });
    expect(req.logText).toBe(`[audio] ${args.text}`);
  });
  it("Arabic and English ask for an MP3 voice too; when no service gives one, nothing is sent and the charge goes back", async () => {
    const { SpeechUnavailable } = await import("@/lib/voice/tts");
    h.speak.mockResolvedValueOnce({ audio: Buffer.from([1]), mime: "audio/mpeg", provider: "eleven" }).mockRejectedValueOnce(new SpeechUnavailable([]));
    h.uploadWaMedia.mockResolvedValue({ ok: true, id: "MEDIA9" });
    expect((await send_voice_note.execute(ctx(), { ...args, language: "ar" })).ok).toBe(true);
    expect(h.speak.mock.calls[0][0]).toMatchObject({ lang: "ar", mp3: true });
    expect(h.refundAllowance).not.toHaveBeenCalled();
    const r = await send_voice_note.execute(ctx(), { ...args, language: "en" });
    expect(r.ok).toBe(false);
    expect(h.refundAllowance).toHaveBeenCalledTimes(1);
    expect(h.uploadWaMedia).toHaveBeenCalledTimes(1);
    expect(h.sendWaFreeform).toHaveBeenCalledTimes(1);
  });
  it("charges the voice per character to the AI allowance BEFORE it is made", async () => {
    const { speechUsd } = await import("@/lib/billing/economics");
    h.speak.mockResolvedValue({ audio: Buffer.from([1]), mime: "audio/mpeg", provider: "pawan" });
    h.uploadWaMedia.mockResolvedValue({ ok: true, id: "MEDIA9" });
    await send_voice_note.execute(ctx(), args);
    expect(h.chargeAllowance).toHaveBeenCalledWith("T1", speechUsd(Array.from(args.text).length));
    expect(h.chargeAllowance.mock.invocationCallOrder[0]).toBeLessThan(h.speak.mock.invocationCallOrder[0]);
    expect(h.refundAllowance).not.toHaveBeenCalled();
  });
  it("an allowance (and balance) that cannot cover the voice refuses it: no voice is made", async () => {
    h.chargeAllowance.mockResolvedValue({ ok: false });
    const r = await send_voice_note.execute(ctx(), args);
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/part of the AI allowance that AI voice may use is used up/);
    expect(h.speak).not.toHaveBeenCalled();
    expect(h.sendWaFreeform).not.toHaveBeenCalled();
  });
  it("gives the charge back when no voice came out", async () => {
    const { SpeechUnavailable } = await import("@/lib/voice/tts");
    h.speak.mockRejectedValue(new SpeechUnavailable(["x"]));
    await send_voice_note.execute(ctx(), args);
    expect(h.refundAllowance).toHaveBeenCalledWith("T1", h.chargeAllowance.mock.calls[0][1]);
  });
  it("no voice available or a refused upload is a plain failure", async () => {
    const { SpeechUnavailable } = await import("@/lib/voice/tts");
    h.speak.mockRejectedValue(new SpeechUnavailable(["x"]));
    expect((await send_voice_note.execute(ctx(), args)).text).toMatch(/not available/);
    h.speak.mockResolvedValue({ audio: Buffer.from([1]), mime: "audio/mpeg", provider: "pawan" });
    h.uploadWaMedia.mockResolvedValue({ ok: false, error: "131053 bad media" });
    const r = await send_voice_note.execute(ctx(), args);
    expect(r.ok).toBe(false);
    expect(h.sendWaFreeform).not.toHaveBeenCalled();
  });
});

describe("block_whatsapp_user", () => {
  it("chat: a card; the person's Confirm is the yes. Risk is destructive for a block, standing for an unblock", async () => {
    const c = await block_whatsapp_user.card(ctx(), { conversation: "wa_abcdefgh" });
    expect(c.title).toBe("Block the customer");
    expect(block_whatsapp_user.riskFor?.({ action: "unblock" })).toBe("standing");
    expect(block_whatsapp_user.riskFor?.({ action: "block" })).toBe("destructive");
    expect(block_whatsapp_user.riskFor?.({})).toBe("destructive");
  });
  it("/mcp: the first call only says what would happen and returns a confirm_token; only that token goes on", async () => {
    process.env.AUTH_SECRET = "test-secret";
    const first = await block_whatsapp_user.card(ctx({ threadId: "mcp" }), { conversation: "wa_abcdefgh" }).catch((e: Error) => e);
    expect(first).toBeInstanceOf(Error);
    const token = /confirm_token "([^"]+)"/.exec((first as Error).message)?.[1] ?? "";
    expect(token).not.toBe("");
    // a made-up flag or token is not a confirmation
    await expect(block_whatsapp_user.card(ctx({ threadId: "mcp" }), { conversation: "wa_abcdefgh", confirm: true } as never)).rejects.toThrow(/confirm_token/);
    await expect(block_whatsapp_user.card(ctx({ threadId: "mcp" }), { conversation: "wa_abcdefgh", confirm_token: token })).resolves.toBeTruthy();
  });
  it("WhatsApp allows a block only within 24 hours of the customer's message", async () => {
    h.readWaChat.mockResolvedValue({ connected: true, found: true, chat: { ...CHAT, lastInboundAt: "2026-12-01T08:00:00Z" }, orderOpen: false });
    await expect(block_whatsapp_user.card(ctx(), { conversation: "wa_abcdefgh" })).rejects.toThrow(/24 hours/);
    // ... an unblock has no such rule here
    await expect(block_whatsapp_user.card(ctx(), { conversation: "wa_abcdefgh", action: "unblock" })).resolves.toBeTruthy();
  });
  it("blocks by phone, or by BSUID when WhatsApp gave only that, and audits", async () => {
    h.setBlocked.mockResolvedValue({ ok: true });
    expect((await block_whatsapp_user.execute(ctx(), { conversation: "wa_abcdefgh" })).ok).toBe(true);
    expect(h.setBlocked).toHaveBeenCalledWith("PN1", "TOK", { phone: "9647701112222" }, true);
    h.readWaChat.mockResolvedValue({ connected: true, found: true, chat: { ...CHAT, buyerId: "IQ.abc123" }, orderOpen: false });
    await block_whatsapp_user.execute(ctx(), { conversation: "wa_abcdefgh", action: "unblock" });
    expect(h.setBlocked).toHaveBeenLastCalledWith("PN1", "TOK", { userId: "IQ.abc123" }, false);
    expect(h.auditCreate).toHaveBeenCalledTimes(2);
  });
  it("Meta's refusal is the answer, never a false success", async () => {
    h.setBlocked.mockResolvedValue({ ok: false, error: "131047 Re-engagement required" });
    const r = await block_whatsapp_user.execute(ctx(), { conversation: "wa_abcdefgh" });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("131047");
  });
});

describe("create_whatsapp_qr", () => {
  it("makes the code and gives the link and the picture", async () => {
    h.createMessageQr.mockResolvedValue({ ok: true, code: "ABC", link: "https://wa.me/message/ABC", imageUrl: "https://qr/x.png" });
    const r = await create_whatsapp_qr.execute(ctx(), { message: "Red shoes" });
    expect(r).toMatchObject({ ok: true, data: { link: "https://wa.me/message/ABC", image_url: "https://qr/x.png" } });
    expect(h.createMessageQr).toHaveBeenCalledWith("PN1", "TOK", "Red shoes", "PNG");
  });
  it("is refused with no number connected", async () => {
    h.waStoreOf.mockResolvedValue(null);
    await expect(create_whatsapp_qr.card(ctx(), { message: "x" })).rejects.toBeInstanceOf(ToolRefusal);
  });
});

describe("the business profile", () => {
  it("set: public card, only the given fields, audited", async () => {
    h.updateBusinessProfile.mockResolvedValue({ ok: true });
    const c = await set_whatsapp_profile.card(ctx(), { about: "Fresh coffee", websites: ["https://a.com"] });
    expect(c.title).toBe("Edit the WhatsApp business profile");
    expect(JSON.stringify(c.lines)).toContain("Fresh coffee");
    expect(set_whatsapp_profile.risk).toBe("public");
    const r = await set_whatsapp_profile.execute(ctx(), { about: "Fresh coffee", websites: ["https://a.com"] });
    expect(r.ok).toBe(true);
    expect(h.updateBusinessProfile).toHaveBeenCalledWith("PN1", "TOK", { about: "Fresh coffee", websites: ["https://a.com"] });
  });
  it("a number that stays on the Business app is told where to edit, on read and on write", async () => {
    h.waStoreOf.mockResolvedValue({ ...STORE, coexistence: true });
    await expect(set_whatsapp_profile.card(ctx(), { about: "x" })).rejects.toThrow(/WhatsApp Business app/);
    expect((await set_whatsapp_profile.execute(ctx(), { about: "x" })).ok).toBe(false);
    const r = await get_whatsapp_profile.run(ctx(), {});
    expect(r.data).toMatchObject({ available: false, reason: "coexistence" });
    expect(h.updateBusinessProfile).not.toHaveBeenCalled();
  });
  it("limits are WhatsApp's: a 140-character about is refused, not cut", async () => {
    await expect(set_whatsapp_profile.card(ctx(), { about: "a".repeat(140) } as never)).rejects.toThrow(/139/);
  });
  it("get returns the profile", async () => {
    h.getBusinessProfile.mockResolvedValue({ ok: true, profile: { about: "Hi", address: "", description: "", email: "", websites: [], vertical: "RETAIL" } });
    expect((await get_whatsapp_profile.run(ctx(), {})).data).toMatchObject({ available: true, about: "Hi", vertical: "RETAIL" });
  });
});

describe("health, analytics, status", () => {
  it("warns about a red quality, a low tier and a name that is not approved", () => {
    expect(healthWarnings({ quality: "GREEN", tier: "TIER_10K", nameStatus: "APPROVED", status: "CONNECTED" })).toEqual([]);
    const w = healthWarnings({ quality: "RED", tier: "TIER_250", nameStatus: "DECLINED", status: "FLAGGED" });
    expect(w).toHaveLength(4);
    expect(w[0]).toMatch(/RED/);
  });
  it("health read gives the facts and the warnings; a Meta failure is a note, not a crash", async () => {
    h.phoneHealth.mockResolvedValue({ ok: true, health: { display: "+964", verifiedName: "Shop", quality: "YELLOW", tier: "TIER_2K", nameStatus: "APPROVED", status: "CONNECTED", throughput: "STANDARD", accountMode: "LIVE" } });
    const r = await get_whatsapp_health.run(ctx(), {});
    expect(r.data).toMatchObject({ available: true, quality: "YELLOW", tier: "TIER_2K", runs_on_business_app: false });
    expect((r.data as { warnings: string[] }).warnings[0]).toMatch(/YELLOW/);
    h.phoneHealth.mockResolvedValue({ ok: false, error: "190 token" });
    expect((await get_whatsapp_health.run(ctx(), {})).data).toMatchObject({ available: false });
  });
  it("analytics sums the days and the cost by category", async () => {
    h.messagingAnalytics.mockResolvedValue({ ok: true, points: [{ start: 1_780_000_000, end: 1_780_086_400, sent: 5, delivered: 4 }, { start: 1_780_086_400, end: 1_780_172_800, sent: 3, delivered: 3 }] });
    h.pricingAnalytics.mockResolvedValue({ ok: true, points: [{ start: 1, end: 2, country: "IQ", pricingType: "REGULAR", pricingCategory: "UTILITY", volume: 2, cost: 0.02 }, { start: 3, end: 4, country: "IQ", pricingType: "REGULAR", pricingCategory: "UTILITY", volume: 1, cost: 0.01 }] });
    const r = await get_whatsapp_analytics.run(ctx(), { days: 7 });
    expect(r.data).toMatchObject({ days: 7, messages: { sent: 8, delivered: 7 }, billing: { by_category: { UTILITY: { volume: 3, cost: 0.03 } }, total_cost: 0.03 } });
    h.messagingAnalytics.mockClear();
    await get_whatsapp_analytics.run(ctx(), { kind: "cost" });
    expect(h.messagingAnalytics).not.toHaveBeenCalled();
  });
  it("message status: for one chat, or the shop's recent failures", async () => {
    h.messageStates.mockResolvedValue({ active: true, items: [{ messageId: "wamid.1", at: "x", text: "hi", status: "read" }] });
    const one = await get_message_status.run(ctx(), { conversation: "wa_abcdefgh" });
    expect(h.messageStates).toHaveBeenCalledWith("S1", { to: "9647701112222", limit: undefined });
    expect(one.data).toMatchObject({ tracking_active: true, messages: [{ status: "read" }] });
    await get_message_status.run(ctx(), {});
    expect(h.messageStates).toHaveBeenLastCalledWith("S1", { to: undefined, limit: undefined });
    h.messageStates.mockResolvedValue({ active: false, items: [] });
    expect((await get_message_status.run(ctx(), {})).note).toMatch(/not active/);
    h.readWaChat.mockResolvedValue({ connected: true, found: false });
    await expect(get_message_status.run(ctx(), { conversation: "wa_zzzzzzzz" })).rejects.toBeInstanceOf(ToolRefusal);
  });
});
