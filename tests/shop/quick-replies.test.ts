import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDmJobs } from "@/lib/shop/jobs";
import { sendDm, type StoreAccount } from "@/lib/shop/meta-client";
import {
  classificationFor, cleanQuickReplies, MAX_QUICK_REPLIES, MAX_QUICK_REPLY_TITLE, parsePayload, payloadFor, REPLY_KINDS, REPLY_WORDS,
  standardReplies, tapText,
} from "@/lib/shop/quick-replies";
import { LANGS } from "@/lib/shop/money";
import { parseEntry } from "@/lib/shop/webhook-parse";

describe("cleanQuickReplies", () => {
  it("cuts titles to 20 characters, defaults the payload to the title and drops empty or repeated titles", () => {
    const out = cleanQuickReplies([{ title: "  x".repeat(40) }, { title: "" }, { title: "Price?", payload: "gt:price:en" }, { title: "Price?" }]);
    expect(out).toHaveLength(2);
    expect(Array.from(out![0].title).length).toBeLessThanOrEqual(MAX_QUICK_REPLY_TITLE);
    expect(out![1]).toEqual({ content_type: "text", title: "Price?", payload: "gt:price:en" });
  });
  it("keeps at most 13, counts Kurdish letters as characters and returns undefined when nothing is left", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ title: `T${i}` }));
    expect(cleanQuickReplies(many)).toHaveLength(MAX_QUICK_REPLIES);
    expect(Array.from(cleanQuickReplies([{ title: "ئەمەشمان هەیە و زۆر شتی تریش" }])![0].title).length).toBeLessThanOrEqual(MAX_QUICK_REPLY_TITLE);
    expect(cleanQuickReplies([])).toBeUndefined();
    expect(cleanQuickReplies(undefined)).toBeUndefined();
    expect(cleanQuickReplies("x" as never)).toBeUndefined();
  });
});

describe("own buttons", () => {
  it("every title fits Meta's 20 characters in every language", () => {
    for (const lang of LANGS) for (const k of REPLY_KINDS) {
      expect(Array.from(REPLY_WORDS[lang][k].title).length).toBeLessThanOrEqual(MAX_QUICK_REPLY_TITLE);
      expect(standardReplies(lang)).toHaveLength(4);
    }
  });
  it("round-trips the payload and refuses anything else", () => {
    expect(parsePayload(payloadFor("delivery", "ckb"))).toEqual({ kind: "delivery", lang: "ckb" });
    for (const bad of [null, "", "price", "gt:hack:ckb", "gt:price:xx", "gt:price:ckb:extra", "other:price:ckb"]) expect(parsePayload(bad)).toBeNull();
  });
  it("labels a tap with no model", () => {
    expect(classificationFor({ kind: "price", lang: "ar" })).toEqual({ type: "QUESTION", intent: "price", language: "ar", confidence: 1 });
    expect(classificationFor({ kind: "order", lang: "ckb" })).toMatchObject({ type: "ORDER", intent: "none" });
  });
  it("uses the title as the text, or the question it stands for", () => {
    expect(tapText(" نرخ ", "gt:price:ckb")).toBe("نرخ");
    expect(tapText(null, "gt:delivery:en")).toBe(REPLY_WORDS.en.delivery.asks);
    expect(tapText(null, "custom")).toBe("");
  });
});

describe("webhook parsing", () => {
  it("passes the payload of a tapped quick reply with its title as the text", () => {
    const [ev] = parseEntry("instagram", { id: "IG", messaging: [{ sender: { id: "S1" }, message: { mid: "m1", text: "نرخ چەندە؟", quick_reply: { payload: "gt:price:ckb" } } }] });
    expect(ev).toMatchObject({ kind: "dm", messageId: "m1", senderId: "S1", text: "نرخ چەندە؟", payload: "gt:price:ckb" });
  });
  it("reads an Instagram postback as a buyer message", () => {
    const [ev] = parseEntry("instagram", { id: "IG", messaging: [{ sender: { id: "S1" }, recipient: { id: "IG" }, timestamp: 1, postback: { mid: "pb1", title: "Delivery?", payload: "ICE_DELIVERY" } }] });
    expect(ev).toEqual({ kind: "dm", platform: "META_INSTAGRAM", accountId: "IG", messageId: "pb1", senderId: "S1", text: "Delivery?", audioUrl: null, payload: "ICE_DELIVERY" });
  });
  it("reads a Messenger postback with no mid and no title from our own payload", () => {
    const [ev] = parseEntry("page", { id: "PAGE", messaging: [{ sender: { id: "P1" }, timestamp: 77, postback: { payload: "gt:price:en" } }] });
    expect(ev).toMatchObject({ kind: "dm", platform: "META_FACEBOOK", messageId: "pb_P1_77_gt:price:en", text: REPLY_WORDS.en.price.asks, payload: "gt:price:en" });
  });
  it("ignores an empty postback and our own account's", () => {
    expect(parseEntry("page", { id: "PAGE", messaging: [{ sender: { id: "P1" }, postback: {} }] })).toEqual([]);
    expect(parseEntry("page", { id: "PAGE", messaging: [{ sender: { id: "PAGE" }, postback: { mid: "x", payload: "a", title: "b" } }] })).toEqual([]);
  });
});

describe("sending", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  afterEach(() => { calls.length = 0; vi.unstubAllGlobals(); });
  const ig: StoreAccount = { platform: "META_INSTAGRAM", accountId: "IGID", token: "T" };

  it("sends the quick replies inside the message", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ message_id: "M" })); }));
    const quick_replies = standardReplies("en", ["price", "order"]);
    expect((await sendDm(ig, "S1", { text: "Hi", quick_replies })).ok).toBe(true);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ recipient: { id: "S1" }, message: { text: "Hi", quick_replies } });
  });
  it("puts the buttons on the answer text, not on photos", () => {
    const quickReplies = standardReplies("en", ["delivery"]);
    const jobs = buildDmJobs({ actions: [{ kind: "DM_PHOTOS" }, { kind: "DM_ANSWER", intent: "price", whatsapp: false }], recipientId: "S1", photos: ["u"], answerText: "25,000", quickReplies });
    expect(jobs[0].payload).toEqual({ recipientId: "S1", urls: ["u"] });
    expect(jobs[1].payload.message).toEqual({ text: "25,000", quick_replies: quickReplies });
    expect(buildDmJobs({ actions: [{ kind: "DM_ANSWER", intent: "price", whatsapp: false }], recipientId: "S1", photos: [], answerText: "x" })[0].payload.message).toEqual({ text: "x" });
  });
});
