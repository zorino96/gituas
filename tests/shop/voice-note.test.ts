import { RENDER_USD } from "@/lib/billing/economics";
import { AI_PLAN_LIMITS, AI_TIER_CAPS, AI_VOICE_NOTES_PER_SHOP_PER_DAY, NO_COUNT_NOTE, SHOP_LIMITS } from "@/lib/shop/plans";
import { OPTIONAL_SHARE } from "@/lib/ai/optional-share";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mem = vi.hoisted(() => ({
  db: {
    store: { findUnique: vi.fn(), findMany: vi.fn() },
    tenant: { findUnique: vi.fn() },
    conversationMessage: { count: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  },
  chargeRender: vi.fn(),
  readAudio: vi.fn(),
  refundRender: vi.fn(),
  bookUnheard: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: mem.db }));
vi.mock("@/lib/ai/render-spend", () => ({ chargeRender: mem.chargeRender, refundRender: mem.refundRender }));
vi.mock("@/lib/ai/note-cost", () => ({ settleNote: vi.fn(), bookUnheard: mem.bookUnheard }));
vi.mock("@/lib/voice/stt", async (orig) => ({ ...(await orig<typeof import("@/lib/voice/stt")>()), readAudio: mem.readAudio }));

import { parseEntry } from "@/lib/shop/webhook-parse";
import { metaMediaUrl, transcribeVoiceNote, VOICE_NOTES_PER_BUYER_PER_DAY, voiceContent, voiceNoteAllowed, voiceSourceOf, waAudioRef } from "@/lib/shop/voice-note";
import { parseWaPayload, typedText } from "@/lib/whatsapp/webhook";
import { attemptTimeout, cleanTranscript, STT_BUDGET_MS, sttOrder } from "@/lib/voice/stt";

describe("voice notes", () => {
  it("an Instagram voice note becomes a dm with its audio url", () => {
    const evs = parseEntry("instagram", {
      id: "IG1",
      messaging: [{ sender: { id: "U1" }, message: { mid: "m1", attachments: [{ type: "audio", payload: { url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1" } }] } }],
    });
    expect(evs).toEqual([
      { kind: "dm", platform: "META_INSTAGRAM", accountId: "IG1", messageId: "m1", senderId: "U1", text: "[audio]", audioUrl: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1", payload: null },
    ]);
  });

  it("a text dm has no audio url", () => {
    const [ev] = parseEntry("page", { id: "P1", messaging: [{ sender: { id: "U2" }, message: { mid: "m2", text: "hi" } }] });
    expect(ev).toMatchObject({ kind: "dm", text: "hi", audioUrl: null });
  });

  it("a WhatsApp voice note keeps its media id", () => {
    const [ev] = parseWaPayload({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN" }, messages: [{ id: "w1", from: "9647501", type: "audio", audio: { id: "MEDIA9", mime_type: "audio/ogg; codecs=opus" } }] } }] }],
    });
    expect(ev).toMatchObject({ kind: "message", text: "[audio]", audioId: "MEDIA9" });
  });

  it("the transcript is what the AI reads", () => {
    expect(voiceContent("  جانتاکە بە چەندە؟ ")).toBe("[audio] جانتاکە بە چەندە؟");
    expect(typedText(voiceContent("بە چەندە؟"))).toBe("بە چەندە؟");
    expect(typedText("[audio]")).toBe("");
  });

  it("only Meta's own CDNs are fetched", () => {
    expect(metaMediaUrl("https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1")).toBe(true);
    expect(metaMediaUrl("https://scontent.xx.fbcdn.net/v/t42/voice.mp4")).toBe(true);
    expect(metaMediaUrl("https://evil.example.com/fbcdn.net")).toBe(false);
    expect(metaMediaUrl("http://scontent.xx.fbcdn.net/a")).toBe(false);
    expect(metaMediaUrl("not a url")).toBe(false);
  });

  it("engines are tried only when their key is set, Gemini 3.8 first and Pawan behind it", () => {
    expect(sttOrder({ PAWAN_API_KEY: "p", GOOGLE_AI_API_KEY: "g", KURDGG_API_KEY: "k" })).toEqual(["gemini3", "pawan-asr"]);
    expect(sttOrder({ PAWAN_API_KEY: "p", OPENROUTER_API_KEY: "o", KURDGG_API_KEY: "k" })).toEqual(["gemini38", "pawan-asr"]);
    expect(sttOrder({ PAWAN_API_KEY: "p" })).toEqual(["pawan-asr"]);
    expect(sttOrder({ GOOGLE_AI_API_KEY: "g" })).toEqual([]);
    // the kill switch: Pawan alone, as before
    expect(sttOrder({ STT_PROVIDER: "old", PAWAN_API_KEY: "p", OPENROUTER_API_KEY: "o", KURDGG_API_KEY: "k" })).toEqual(["pawan-asr"]);
    expect(sttOrder({ STT_ORDER: "gemini,pawan-asr", PAWAN_API_KEY: "p", GOOGLE_AI_API_KEY: "g" })).toEqual(["gemini", "pawan-asr"]);
    expect(sttOrder({})).toEqual([]);
  });

  it("labels models add are taken off", () => {
    expect(cleanTranscript('Transcript: "سڵاو"')).toBe("سڵاو");
    expect(cleanTranscript("  hello \n world ")).toBe("hello world");
  });

  it("a voice note is read only while automation is on, and up to the plan's daily number", () => {
    const base = { automationEnabled: true, pausedReason: null, plan: "MERCHANT", todayCount: 1 };
    const L = SHOP_LIMITS;
    expect(voiceNoteAllowed(base)).toBe(true);
    expect(voiceNoteAllowed({ ...base, automationEnabled: false })).toBe(false);
    expect(voiceNoteAllowed({ ...base, pausedReason: "token_expired" })).toBe(false);
    expect(voiceNoteAllowed({ ...base, todayCount: L.MERCHANT.voiceNotesPerDay })).toBe(true);
    expect(voiceNoteAllowed({ ...base, todayCount: L.MERCHANT.voiceNotesPerDay + 1 })).toBe(false);
    expect(voiceNoteAllowed({ ...base, plan: "FREE", todayCount: 1 })).toBe(false);
    expect(voiceNoteAllowed({ ...base, plan: "PRO", todayCount: L.PRO.voiceNotesPerDay })).toBe(true);
    expect(voiceNoteAllowed({ ...base, plan: "PRO", todayCount: L.PRO.voiceNotesPerDay + 1 })).toBe(false);
    expect(voiceNoteAllowed({ ...base, plan: "MAX", todayCount: L.MAX.voiceNotesPerDay })).toBe(true);
    expect(voiceNoteAllowed({ ...base, plan: "MAX", todayCount: L.MAX.voiceNotesPerDay + 1 })).toBe(false);
    expect(voiceNoteAllowed({ ...base, plan: "SOMETHING_NEW", todayCount: 1 })).toBe(false);
  });

  it("engines share one time budget, so a hanging provider cannot hold the reply", () => {
    expect(attemptTimeout("pawan-asr", STT_BUDGET_MS)).toBe(10_000);
    expect(attemptTimeout("gemini3", STT_BUDGET_MS)).toBe(14_000);
    expect(attemptTimeout("gemini", 5_000)).toBe(5_000);
    expect(attemptTimeout("gemini", 2_999)).toBeNull();
    // Worst case: Pawan hangs (10 s) and Gemini 3 hangs (14 s): 4 s are left for Gemini 2.5.
    expect(attemptTimeout("gemini", STT_BUDGET_MS - 10_000 - 14_000)).toBe(4_000);
  });
});

describe("a kept voice-note source (read later by the AI apps)", () => {
  it("a WhatsApp media id round-trips; a Meta CDN url is a url; anything else is nothing", () => {
    expect(voiceSourceOf(waAudioRef("1234567890"))).toEqual({ kind: "wa", mediaId: "1234567890" });
    expect(voiceSourceOf("https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1")).toEqual({ kind: "url", url: "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1" });
    expect(voiceSourceOf("https://evil.example.com/a.ogg")).toBeNull();
    expect(voiceSourceOf("wa-media:../../x")).toBeNull();
    expect(voiceSourceOf(null)).toBeNull();
  });
});

// On a paid AI plan the shop has no count of notes (the credit pays for each), but one buyer cannot spend it with a stream of them.
describe("voice notes of a paid AI plan", () => {
  const url = "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1";
  /** How many notes each buyer has sent today, this one included. */
  const sent = new Map<string, number>();
  let sender = "buyer-a";
  let aiPlan: string | null = "BASIC";
  let shopToday = 1;

  beforeEach(() => {
    vi.clearAllMocks();
    sent.clear();
    sender = "buyer-a";
    aiPlan = "BASIC";
    shopToday = 1;
    mem.db.store.findUnique.mockResolvedValue({ tenantId: "t1", automationEnabled: true, pausedReason: null, plan: "FREE", planPaidUntil: null });
    mem.db.store.findMany.mockResolvedValue([{ plan: "FREE", planPaidUntil: null }]);
    mem.db.tenant.findUnique.mockImplementation(async () => ({ gituasPlan: aiPlan, gituasPaidUntil: new Date(Date.now() + 86_400_000) }));
    mem.db.conversationMessage.findFirst.mockImplementation(async () => ({ authorId: sender }));
    mem.db.conversationMessage.count.mockImplementation(async ({ where }: { where: { authorId?: string } }) => (where.authorId === undefined ? shopToday : (sent.get(where.authorId) ?? 0)));
    mem.chargeRender.mockResolvedValue({ ok: true, charged: true });
    mem.readAudio.mockResolvedValue({ heard: { text: "how much is it", costUsd: 0.001 }, unheardUsd: 0 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mp4" } })));
  });
  afterEach(() => vi.unstubAllGlobals());

  const read = () => transcribeVoiceNote("m1", "s1", { kind: "url", url });

  it("reads every note out of the credit, far past the old daily number of the shop", async () => {
    shopToday = 57;
    sent.set("buyer-a", 1);
    expect(await read()).toBe("how much is it");
    expect(mem.chargeRender).toHaveBeenCalledWith("t1", "note");
  });

  it("tells the reading whether the shop is outside Iraq", async () => {
    sent.set("buyer-a", 1);
    await read();
    expect(mem.readAudio.mock.calls.at(-1)?.[3]).toEqual({ outside: false });
    mem.db.store.findUnique.mockResolvedValue({ tenantId: "t1", automationEnabled: true, pausedReason: null, plan: "FREE", planPaidUntil: null, tenant: { region: "outside" } });
    await read();
    expect(mem.readAudio.mock.calls.at(-1)?.[3]).toEqual({ outside: true });
  });

  it("does not read the 21st note of one buyer, and reads the first of another", async () => {
    expect(VOICE_NOTES_PER_BUYER_PER_DAY).toBe(20);
    shopToday = 22;
    sent.set("buyer-a", 20);
    sent.set("buyer-b", 1);
    expect(await read()).toBe("how much is it");
    sent.set("buyer-a", 21);
    mem.chargeRender.mockClear();
    mem.readAudio.mockClear();
    expect(await read()).toBeNull();
    expect(mem.chargeRender).not.toHaveBeenCalled();
    expect(mem.readAudio).not.toHaveBeenCalled();
    sender = "buyer-b";
    expect(await read()).toBe("how much is it");
    // Counted for this sender of this store, today.
    expect(mem.db.conversationMessage.count.mock.calls.at(-1)![0].where).toMatchObject({ storeId: "s1", direction: "INBOUND", authorId: "buyer-b" });
  });

  it("reads nothing the credit does not cover, and nothing when the count cannot be read", async () => {
    sent.set("buyer-a", 1);
    mem.chargeRender.mockResolvedValue({ ok: false });
    expect(await read()).toBeNull();
    expect(mem.readAudio).not.toHaveBeenCalled();
    mem.chargeRender.mockClear();
    mem.db.conversationMessage.findFirst.mockRejectedValue(new Error("down"));
    expect(await read()).toBeNull();
    expect(mem.chargeRender).not.toHaveBeenCalled();
  });

  it("keeps the older plans and Free on their daily number for the whole shop, with no count by buyer", async () => {
    aiPlan = null;
    mem.db.store.findUnique.mockResolvedValue({ tenantId: "t1", automationEnabled: true, pausedReason: null, plan: "MERCHANT", planPaidUntil: null });
    shopToday = SHOP_LIMITS.MERCHANT.voiceNotesPerDay;
    expect(await read()).toBe("how much is it");
    shopToday += 1;
    expect(await read()).toBeNull();
    expect(mem.db.conversationMessage.findFirst).not.toHaveBeenCalled();
  });

  it("nothing heard with a cost: the note's price goes back and the paid tries are booked", async () => {
    sent.set("buyer-a", 1);
    mem.readAudio.mockResolvedValue({ heard: null, unheardUsd: 0.008 });
    expect(await read()).toBeNull();
    expect(mem.refundRender).toHaveBeenCalledWith("t1", "note");
    expect(mem.bookUnheard).toHaveBeenCalledWith("t1", 0.008);
    expect(mem.db.conversationMessage.update).not.toHaveBeenCalled();
  });

  it("nothing heard without a cost, and a reading that throws: given back, nothing to book", async () => {
    sent.set("buyer-a", 1);
    mem.readAudio.mockRejectedValue(new Error("boom"));
    expect(await read()).toBeNull();
    expect(mem.refundRender).toHaveBeenCalledWith("t1", "note");
    expect(mem.bookUnheard).toHaveBeenCalledWith("t1", 0);
  });

  it("does not read a note whose charge took nothing: the plan could not be read, and no count would stop free notes", async () => {
    sent.set("buyer-a", 1);
    mem.chargeRender.mockResolvedValue({ ok: true, charged: false });
    expect(await read()).toBeNull();
    expect(mem.readAudio).not.toHaveBeenCalled();
  });

  it("reads the notes of a test workspace's other shop as before: it is not charged on purpose", async () => {
    sent.set("buyer-a", 1);
    mem.db.store.findMany.mockResolvedValue([{ plan: "UNLIMITED", planPaidUntil: null }, { plan: "FREE", planPaidUntil: null }]);
    mem.chargeRender.mockResolvedValue({ ok: true, charged: false });
    expect(await read()).toBe("how much is it");
  });

  // Invented senders get round the number from one buyer: the shop has a flood stop of its own.
  it("stops reading for the whole shop at the plan's flood stop, however many senders there are", async () => {
    expect(AI_VOICE_NOTES_PER_SHOP_PER_DAY).toEqual({ BASIC: 200, PRO: 500, MAX: 1_000 });
    for (const plan of ["BASIC", "PRO", "MAX"] as const) {
      const stop = AI_VOICE_NOTES_PER_SHOP_PER_DAY[plan];
      expect(AI_TIER_CAPS[plan].voiceNotesPerDay).toBe(stop);
      // A whole day of it is under a third of the plan's optional share.
      expect(stop * RENDER_USD.note).toBeLessThan((AI_PLAN_LIMITS[plan].aiUsd * OPTIONAL_SHARE) / 3);
      const base = { automationEnabled: true, pausedReason: null, plan: "FREE", aiPlan: plan, buyerCount: 1 };
      expect(voiceNoteAllowed({ ...base, todayCount: stop })).toBe(true);
      expect(voiceNoteAllowed({ ...base, todayCount: stop + 1 })).toBe(false);
    }
    sent.set("buyer-a", 1);
    shopToday = 201;
    expect(await read()).toBeNull();
    expect(mem.chargeRender).not.toHaveBeenCalled();
  });

  it("tells the chat's model the one number there is: the notes read from one buyer", () => {
    expect(NO_COUNT_NOTE).toContain(`voice notes (only: at most ${VOICE_NOTES_PER_BUYER_PER_DAY} a day from one buyer)`);
  });

  it("a shop that is not charged for notes stays not charged when nothing is heard", async () => {
    sent.set("buyer-a", 1);
    mem.db.store.findMany.mockResolvedValue([{ plan: "UNLIMITED", planPaidUntil: null }, { plan: "FREE", planPaidUntil: null }]);
    mem.chargeRender.mockResolvedValue({ ok: true, charged: false });
    mem.readAudio.mockResolvedValue({ heard: null, unheardUsd: 0.008 });
    expect(await read()).toBeNull();
    expect(mem.refundRender).not.toHaveBeenCalled();
    expect(mem.bookUnheard).not.toHaveBeenCalled();
  });
});
