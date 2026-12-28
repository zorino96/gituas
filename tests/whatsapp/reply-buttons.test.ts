import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { buildDmJobs } from "@/lib/shop/jobs";
import { LANGS } from "@/lib/shop/money";
import {
  cleanWaButtons,
  MAX_WA_BUTTON_TITLE,
  ORDER_ACTIONS,
  ORDER_WORDS,
  orderButtons,
  orderId,
  parseOrderTap,
  replyButtonsBody,
} from "@/lib/whatsapp/buttons";
import { sendReplyButtons, toWaBody } from "@/lib/whatsapp/cloud";
import { isStopWord, parseWaPayload } from "@/lib/whatsapp/webhook";
import { isYes } from "@/lib/orders/collect";

const payload = (messages: object[]) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "PN1" }, contacts: [{ wa_id: "9647701112222", profile: { name: "Aram" } }], messages } }] }],
});

afterEach(() => vi.unstubAllGlobals());

describe("cleanWaButtons", () => {
  it("keeps at most 3, trims and cuts titles to 20 characters, drops empty and repeated ones", () => {
    const out = cleanWaButtons([{ title: "  " }, { title: "A".repeat(30), id: "x" }, { title: "Yes" }, { title: "Yes", id: "other" }, { title: "No" }, { title: "Maybe" }]);
    expect(out?.map((b) => b.reply.title)).toEqual(["A".repeat(20), "Yes", "No"]);
    expect(out?.[1].reply.id).toBe("Yes");
  });
  it("drops a repeated id and returns undefined when nothing is left", () => {
    expect(cleanWaButtons([{ title: "A", id: "same" }, { title: "B", id: "same" }])).toHaveLength(1);
    expect(cleanWaButtons([{ title: "" }])).toBeUndefined();
    expect(cleanWaButtons(undefined)).toBeUndefined();
  });
});

describe("replyButtonsBody", () => {
  it("builds the interactive button message", () => {
    expect(replyButtonsBody("Sure?", [{ title: "Yes", id: "y" }, { title: "No", id: "n" }])).toEqual({
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "Sure?" },
        action: { buttons: [{ type: "reply", reply: { id: "y", title: "Yes" } }, { type: "reply", reply: { id: "n", title: "No" } }] },
      },
    });
  });
  it("is null with no usable button or no text (the caller sends plain text)", () => {
    expect(replyButtonsBody("Sure?", [])).toBeNull();
    expect(replyButtonsBody("  ", [{ title: "Yes" }])).toBeNull();
  });
});

describe("toWaBody and the send", () => {
  it("a text message with wa_buttons becomes an interactive message; without buttons it stays text", () => {
    const b = toWaBody({ text: "Confirm?", wa_buttons: orderButtons("en") });
    expect(b).toMatchObject({ type: "interactive", interactive: { type: "button", body: { text: "Confirm?" } } });
    expect(toWaBody({ text: "hi" })).toEqual({ type: "text", text: { body: "hi", preview_url: true } });
    expect(toWaBody({ text: "hi", wa_buttons: [] })).toEqual({ type: "text", text: { body: "hi", preview_url: true } });
  });
  it("sendReplyButtons posts the interactive body to the number's messages edge", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.9" }], contacts: [{ wa_id: "9647701112222" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await sendReplyButtons("PN1", "TOKEN", "9647701112222", "Confirm?", [{ title: "Yes", id: "y" }]);
    expect(r).toEqual({ ok: true, id: "wamid.9", recipientId: "9647701112222" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toMatch(/\/PN1\/messages$/);
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ messaging_product: "whatsapp", to: "9647701112222", type: "interactive" });
    expect(sent.interactive.action.buttons[0].reply).toEqual({ id: "y", title: "Yes" });
  });
});

describe("inbound taps", () => {
  it("keeps the id of a tapped reply button, with its title as the text", () => {
    const [e] = parseWaPayload(payload([{ from: "9647701112222", id: "wamid.1", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "gt:ok:en", title: "Confirm" } } }]));
    expect(e).toMatchObject({ kind: "message", text: "Confirm", payload: "gt:ok:en" });
  });
  it("keeps the id of a tapped list row and of a template button", () => {
    const evs = parseWaPayload(
      payload([
        { from: "9647701112222", id: "wamid.2", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "row1", title: "Erbil" } } },
        { from: "9647701112222", id: "wamid.3", type: "button", button: { text: "Yes", payload: "tpl-yes" } },
      ]),
    );
    expect(evs.map((e) => (e.kind === "message" ? [e.text, e.payload] : null))).toEqual([["Erbil", "row1"], ["Yes", "tpl-yes"]]);
  });
  it("a typed message has no payload", () => {
    const [e] = parseWaPayload(payload([{ from: "9647701112222", id: "wamid.4", type: "text", text: { body: "سڵاو" } }]));
    expect(e).not.toHaveProperty("payload");
  });
});

describe("order buttons", () => {
  it("are 3 buttons per language, titles within 20 characters, ids that parse back", () => {
    for (const lang of LANGS) {
      const b = orderButtons(lang);
      expect(b).toHaveLength(3);
      for (const x of b) expect(Array.from(x.reply.title).length).toBeLessThanOrEqual(MAX_WA_BUTTON_TITLE);
      expect(b.map((x) => parseOrderTap(x.reply.id))).toEqual(ORDER_ACTIONS.map((action) => ({ action, lang })));
    }
  });
  it("no title or tap text is a STOP word, and the confirm tap is a plain yes", () => {
    for (const lang of LANGS) {
      for (const a of ORDER_ACTIONS) {
        expect(isStopWord(ORDER_WORDS[lang][a].title)).toBe(false);
        expect(isStopWord(ORDER_WORDS[lang][a].says)).toBe(false);
      }
      // "sí" and "sim" are a yes only for a shop outside Iraq.
      expect(isYes(ORDER_WORDS[lang].ok.says, lang === "es" || lang === "pt")).toBe(true);
    }
  });
  it("parseOrderTap ignores ids it did not write", () => {
    expect(parseOrderTap("gt:price:en")).toBeNull();
    expect(parseOrderTap("whatever")).toBeNull();
    expect(parseOrderTap(null)).toBeNull();
    expect(parseOrderTap(orderId("cancel", "ar"))).toEqual({ action: "cancel", lang: "ar" });
  });
});

describe("buildDmJobs", () => {
  const actions = [{ kind: "DM_ANSWER" as const, intent: "none" as const, whatsapp: false }];
  it("carries wa_buttons on the answer text, and nothing without them", () => {
    const withB = buildDmJobs({ actions, recipientId: "96477", photos: [], answerText: "Confirm?", waButtons: orderButtons("en") });
    expect(withB[0].payload.message).toMatchObject({ text: "Confirm?", wa_buttons: expect.any(Array) });
    const plain = buildDmJobs({ actions, recipientId: "96477", photos: [], answerText: "Confirm?" });
    expect(plain[0].payload.message).toEqual({ text: "Confirm?" });
  });
});
