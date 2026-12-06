import { describe, expect, it } from "vitest";
import { audioByIdBody, cleanEmoji, cleanHttpsUrl, contactBody, contactDigits, ctaUrlBody, documentBody, listBody, locationRequestBody, logLine, reactionBody, stickerBody, withReplyContext } from "@/lib/whatsapp/rich-bodies";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `City ${i + 1}` }));

describe("listBody", () => {
  it("builds WhatsApp's list: button, one section, rows with ids (made up when missing)", () => {
    const r = listBody({ body: "Pick your city", button: "Choose", sections: [{ rows: [{ title: "Erbil", description: "1-2 days" }, { title: "Duhok", id: "duhok" }] }], footer: "Thanks" });
    expect(r).toEqual({
      ok: true,
      body: {
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: "Pick your city" },
          footer: { text: "Thanks" },
          action: { button: "Choose", sections: [{ rows: [{ id: "row_1_1", title: "Erbil", description: "1-2 days" }, { id: "duhok", title: "Duhok" }] }] },
        },
      },
    });
  });

  it("allows 10 rows and refuses 11, 0 and rows over their limits (never cuts silently)", () => {
    expect(listBody({ body: "b", button: "go", sections: [{ rows: rows(10) }] }).ok).toBe(true);
    expect(listBody({ body: "b", button: "go", sections: [{ rows: rows(11) }] })).toEqual({ ok: false, reason: "rows_count" });
    expect(listBody({ body: "b", button: "go", sections: [] })).toEqual({ ok: false, reason: "sections_count" });
    expect(listBody({ body: "b", button: "go", sections: [{ rows: [{ title: "x".repeat(25) }] }] })).toEqual({ ok: false, reason: "row_title_long" });
    expect(listBody({ body: "b", button: "go", sections: [{ rows: [{ title: "x", description: "d".repeat(73) }] }] })).toEqual({ ok: false, reason: "row_description_long" });
    expect(listBody({ body: "b", button: "g".repeat(21), sections: [{ rows: rows(1) }] })).toEqual({ ok: false, reason: "button_long" });
    expect(listBody({ body: "", button: "go", sections: [{ rows: rows(1) }] })).toEqual({ ok: false, reason: "body_missing" });
    expect(listBody({ body: "b", button: "go", header: "h".repeat(61), sections: [{ rows: rows(1) }] })).toEqual({ ok: false, reason: "header_long" });
  });

  it("refuses a duplicate row id, and a second section without a title", () => {
    expect(listBody({ body: "b", button: "go", sections: [{ rows: [{ id: "a", title: "A" }, { id: "a", title: "B" }] }] })).toEqual({ ok: false, reason: "row_id_duplicate" });
    expect(listBody({ body: "b", button: "go", sections: [{ title: "One", rows: rows(1) }, { rows: rows(1) }] })).toEqual({ ok: false, reason: "section_title" });
  });

  it("counts characters, not UTF-16 units (Kurdish and emoji)", () => {
    expect(listBody({ body: "b", button: "😀".repeat(20), sections: [{ rows: [{ title: "ئەربیل".repeat(4) }] }] }).ok).toBe(true);
  });
});

describe("ctaUrlBody", () => {
  it("builds the link button", () => {
    expect(ctaUrlBody({ body: "Track it", label: "Track", url: "https://gituas.com/w/shop" })).toEqual({
      ok: true,
      body: { type: "interactive", interactive: { type: "cta_url", body: { text: "Track it" }, action: { name: "cta_url", parameters: { display_text: "Track", url: "https://gituas.com/w/shop" } } } },
    });
  });
  it("takes only a https address with no credentials", () => {
    expect(cleanHttpsUrl("http://x.com")).toBeNull();
    expect(cleanHttpsUrl("https://user:pw@x.com")).toBeNull();
    expect(cleanHttpsUrl("https://nodot")).toBeNull();
    expect(cleanHttpsUrl("https://x.com/a b")).toBeNull();
    expect(cleanHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(ctaUrlBody({ body: "b", label: "l", url: "ftp://x.com" })).toEqual({ ok: false, reason: "bad_url" });
    expect(ctaUrlBody({ body: "b", label: "l".repeat(21), url: "https://x.com" })).toEqual({ ok: false, reason: "button_long" });
  });
});

describe("location request, contact, sticker, reaction, document, audio, reply", () => {
  it("location request carries the send_location action", () => {
    expect(locationRequestBody(" Where to? ")).toEqual({ ok: true, body: { type: "interactive", interactive: { type: "location_request_message", body: { text: "Where to?" }, action: { name: "send_location" } } } });
    expect(locationRequestBody("   ")).toEqual({ ok: false, reason: "body_missing" });
  });

  it("contact card: name and digits with the country code", () => {
    expect(contactDigits("+964 770 111 2222")).toBe("9647701112222");
    expect(contactDigits("00964 (770) 111-2222")).toBe("9647701112222");
    expect(contactDigits("12345")).toBeNull();
    const r = contactBody({ name: "Shop 2", phone: "+9647701112222" });
    expect(r).toEqual({ ok: true, body: { type: "contacts", contacts: [{ name: { formatted_name: "Shop 2", first_name: "Shop 2" }, phones: [{ phone: "+9647701112222", wa_id: "9647701112222", type: "WORK" }] }] } });
    expect(contactBody({ name: "", phone: "9647701112222" })).toEqual({ ok: false, reason: "contact_name" });
    expect(contactBody({ name: "A", phone: "abc" })).toEqual({ ok: false, reason: "contact_phone" });
  });

  it("reaction: one emoji and the message it is on", () => {
    expect(cleanEmoji("👍")).toBe("👍");
    expect(cleanEmoji("ok")).toBeNull();
    expect(cleanEmoji("👍👍👍👍👍👍👍👍👍")).toBeNull();
    expect(cleanEmoji("1")).toBeNull();
    expect(reactionBody("wamid.A", "❤️")).toEqual({ ok: true, body: { type: "reaction", reaction: { message_id: "wamid.A", emoji: "❤️" } } });
    expect(reactionBody("", "👍")).toEqual({ ok: false, reason: "no_message" });
    expect(reactionBody("wamid.A", "text")).toEqual({ ok: false, reason: "bad_emoji" });
  });

  it("sticker, document and audio bodies", () => {
    expect(stickerBody("https://m/x.webp")).toEqual({ ok: true, body: { type: "sticker", sticker: { link: "https://m/x.webp" } } });
    expect(documentBody({ url: "https://m/p.pdf", caption: " Prices ", filename: "a/b:c.pdf" })).toEqual({ ok: true, body: { type: "document", document: { link: "https://m/p.pdf", caption: "Prices", filename: "a_b_c.pdf" } } });
    expect(documentBody({ url: "https://m/p.pdf", caption: "c".repeat(1025) })).toEqual({ ok: false, reason: "caption_long" });
    expect(audioByIdBody("M1", false)).toEqual({ type: "audio", audio: { id: "M1" } });
    expect(audioByIdBody("M1", true)).toEqual({ type: "audio", audio: { id: "M1", voice: true } });
  });

  it("a reply carries the quoted message id; with none it is a plain message", () => {
    expect(withReplyContext({ type: "text", text: { body: "yes" } }, "wamid.Q")).toEqual({ type: "text", text: { body: "yes" }, context: { message_id: "wamid.Q" } });
    expect(withReplyContext({ type: "text" }, null)).toEqual({ type: "text" });
  });

  it("log lines look like a buyer's media rows", () => {
    expect(logLine("document", "price list")).toBe("[document] price list");
    expect(logLine("sticker", "")).toBe("[sticker]");
    expect(logLine("contact", "Shop 2")).toBe("[contacts] Shop 2");
    expect(logLine("list", "Pick  your\ncity")).toBe("Pick your city");
  });
});
