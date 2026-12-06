import { describe, expect, it } from "vitest";

import { adOfThread, storedReferral } from "@/lib/whatsapp/referral";
import { parseWaPayload } from "@/lib/whatsapp/webhook";
import { waAr } from "@/lib/i18n/wa.ar";
import { waCkb } from "@/lib/i18n/wa.ckb";
import { waEn } from "@/lib/i18n/wa.en";

const payload = (message: object) => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "W",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { phone_number_id: "PN1" },
            contacts: [{ wa_id: "9647710106009", profile: { name: "Ali" } }],
            messages: [{ from: "9647710106009", id: "wamid.1", timestamp: "1", type: "text", text: { body: "Hi, price?" }, ...message }],
          },
        },
      ],
    },
  ],
});

// The fixture is Meta's Click-to-WhatsApp sample shape (messages reference, text message with a referral).
const referral = {
  source_url: "https://fb.me/3cr4Wqqkv",
  source_id: "120226305854810726",
  source_type: "ad",
  body: "Summer Succulents are here!",
  headline: "Chat with us",
  media_type: "image",
  image_url: "https://scontent.example/ad.jpg",
  ctwa_clid: "Aff-n8ZTODiE79d22KtAwQKj9e",
  welcome_message: { text: "Hi there!" },
};

describe("WhatsApp ad referral on inbound messages", () => {
  it("keeps the ad the buyer tapped, without the expiring ad image", () => {
    const [ev] = parseWaPayload(payload({ referral }));
    expect(ev.kind).toBe("message");
    if (ev.kind !== "message") return;
    expect(ev.referral).toEqual({
      sourceId: "120226305854810726",
      sourceType: "ad",
      sourceUrl: "https://fb.me/3cr4Wqqkv",
      headline: "Chat with us",
      body: "Summer Succulents are here!",
      mediaType: "image",
      ctwaClid: "Aff-n8ZTODiE79d22KtAwQKj9e",
    });
    expect(JSON.stringify(ev.referral)).not.toContain("scontent");
    expect(JSON.stringify(ev.referral)).not.toContain("Hi there");
  });

  it("leaves the referral out of a message that did not come from an ad", () => {
    const [ev] = parseWaPayload(payload({}));
    expect(ev.kind).toBe("message");
    expect("referral" in ev).toBe(false);
  });

  it("accepts a Status-ad referral, which has no click id", () => {
    const { ctwa_clid: _omit, ...statusAd } = referral;
    const [ev] = parseWaPayload(payload({ referral: statusAd }));
    if (ev.kind !== "message") throw new Error("expected a message");
    expect(ev.referral?.ctwaClid).toBeNull();
    expect(ev.referral?.headline).toBe("Chat with us");
  });

  it("ignores an empty referral that names no ad and no words", () => {
    const [ev] = parseWaPayload(payload({ referral: { source_type: "ad" } }));
    expect("referral" in ev).toBe(false);
  });

  it("still stores a text message whose referral is partial, with the text intact", () => {
    const [ev] = parseWaPayload(payload({ referral: { source_id: "42" } }));
    if (ev.kind !== "message") throw new Error("expected a message");
    expect(ev.text).toBe("Hi, price?");
    expect(ev.referral).toMatchObject({ sourceId: "42", headline: null, body: null });
  });
});

describe("stored referral and the thread's ad", () => {
  const stored = { sourceId: "120", sourceType: "ad", sourceUrl: null, headline: "Summer sale", body: null, mediaType: "image", ctwaClid: "clid" };

  it("reads a stored referral back and rejects anything that is not one", () => {
    expect(storedReferral(stored)).toEqual(stored);
    expect(storedReferral(null)).toBeNull();
    expect(storedReferral(undefined)).toBeNull();
    expect(storedReferral("ad")).toBeNull();
    expect(storedReferral([stored])).toBeNull();
    expect(storedReferral({})).toBeNull();
  });

  it("takes the first ad in time order as the thread's ad", () => {
    const rows = [{ referral: null }, { referral: stored }, { referral: { sourceId: "999", headline: "Later ad" } }];
    expect(adOfThread(rows)).toEqual({ headline: "Summer sale", sourceId: "120" });
  });

  it("is null for a thread that never came from an ad", () => {
    expect(adOfThread([{ referral: null }, { referral: null }])).toBeNull();
    expect(adOfThread([])).toBeNull();
  });

  it("keeps the source id when Meta sent no headline", () => {
    expect(adOfThread([{ referral: { sourceId: "555", headline: null } }])).toEqual({ headline: null, sourceId: "555" });
  });
});

describe("the thread label exists in every language", () => {
  it("has a non-empty ad label in ckb, ar and en", () => {
    expect(waCkb.fromAd.trim().length).toBeGreaterThan(0);
    expect(waAr.fromAd.trim().length).toBeGreaterThan(0);
    expect(waEn.fromAd).toBe("Came from an ad");
  });
});
