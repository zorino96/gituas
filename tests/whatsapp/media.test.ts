import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { tenantId: "T", fbPageId: null, igUserId: null, waPhoneNumberId: "PN" } as unknown,
  put: vi.fn(async (path: string) => ({ url: `https://media.gituas.com/${path}`, pathname: path })),
  updateMany: vi.fn(async () => ({ count: 1 })),
  account: { token: "TOK" } as { token: string } | null,
}));

vi.mock("@/lib/db", () => ({ db: { store: { findUnique: async () => h.store }, conversationMessage: { updateMany: h.updateMany } } }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: async () => h.account }));
vi.mock("@/lib/storage", () => ({ put: h.put, isStorageHost: (host: string) => host === "media.gituas.com" }));

import { downloadWaMedia, inboxMedia, keptExtension, looksLike, storeWaMedia, WA_MEDIA_CAPS } from "@/lib/whatsapp/media";
import { parseWaPayload } from "@/lib/whatsapp/webhook";

const payload = (m: object) => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN" }, messages: [{ id: "w1", from: "9647501", ...m }] } }] }],
});

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function reply(lookup: object, body: Uint8Array | null, lookupOk = true) {
  return vi.fn(async (url: string) => {
    if (url.startsWith("https://graph.facebook.com/")) return new Response(JSON.stringify(lookup), { status: lookupOk ? 200 : 404 });
    return body ? new Response(body as BodyInit, { status: 200 }) : new Response("", { status: 404 });
  });
}

describe("WhatsApp inbound media: parsing", () => {
  it("an image keeps its media id, its type and its caption stays in the text", () => {
    const [e] = parseWaPayload(payload({ type: "image", image: { id: "M1", mime_type: "image/jpeg", caption: "ئەمە" } }));
    expect(e).toMatchObject({ kind: "message", text: "[image] ئەمە", media: { type: "image", id: "M1", mime: "image/jpeg", filename: null } });
  });

  it("a document keeps its file name; video and sticker are kept too", () => {
    expect(parseWaPayload(payload({ type: "document", document: { id: "D1", mime_type: "application/pdf", filename: "receipt.pdf" } }))[0]).toMatchObject({ media: { type: "document", filename: "receipt.pdf" } });
    expect(parseWaPayload(payload({ type: "video", video: { id: "V1" } }))[0]).toMatchObject({ media: { type: "video", id: "V1" } });
    expect(parseWaPayload(payload({ type: "sticker", sticker: { id: "S1", mime_type: "image/webp" } }))[0]).toMatchObject({ media: { type: "sticker" } });
  });

  it("text and voice notes carry no media key at all", () => {
    expect("media" in parseWaPayload(payload({ type: "text", text: { body: "hi" } }))[0]).toBe(false);
    expect("media" in parseWaPayload(payload({ type: "audio", audio: { id: "A1" } }))[0]).toBe(false);
  });

  it("a media message without an id is still delivered, with no media to fetch", () => {
    const [e] = parseWaPayload(payload({ type: "image", image: {} }));
    expect(e).toMatchObject({ text: "[image]" });
    expect("media" in e).toBe(false);
  });
});

describe("WhatsApp inbound media: what is kept", () => {
  it("only allowlisted types, each for its own kind", () => {
    expect(keptExtension("image", "image/jpeg")).toBe("jpg");
    expect(keptExtension("sticker", "image/webp; foo=bar")).toBe("webp");
    expect(keptExtension("document", "application/pdf")).toBe("pdf");
    expect(keptExtension("document", "text/html")).toBeNull();
    expect(keptExtension("document", "image/svg+xml")).toBeNull();
    expect(keptExtension("image", "application/pdf")).toBeNull();
    expect(keptExtension("video", null)).toBeNull();
  });

  it("the file must look like what it claims", () => {
    expect(looksLike("image/jpeg", JPEG)).toBe(true);
    expect(looksLike("image/png", JPEG)).toBe(false);
    expect(looksLike("application/pdf", new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(looksLike("application/pdf", new TextEncoder().encode("<html>"))).toBe(false);
    expect(looksLike("video/mp4", Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))).toBe(true);
    expect(looksLike("text/plain", Uint8Array.from([104, 105, 0]))).toBe(false);
    expect(looksLike("application/x-evil", JPEG)).toBe(false);
  });

  it("caps are smaller for stickers than for videos", () => {
    expect(WA_MEDIA_CAPS.sticker).toBeLessThan(WA_MEDIA_CAPS.image);
    expect(WA_MEDIA_CAPS.image).toBeLessThan(WA_MEDIA_CAPS.video);
  });
});

describe("downloadWaMedia", () => {
  beforeEach(() => vi.stubGlobal("fetch", undefined));
  afterEach(() => vi.unstubAllGlobals());
  const ref = { type: "image", id: "M1", mime: "image/jpeg" } as const;

  it("looks the id up, then downloads from Meta's CDN with the token", async () => {
    const f = reply({ url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1", mime_type: "image/jpeg", file_size: 7 }, JPEG);
    vi.stubGlobal("fetch", f);
    const got = await downloadWaMedia("TOK", ref);
    expect(got).toMatchObject({ mime: "image/jpeg", ext: "jpg" });
    expect(got?.bytes.byteLength).toBe(7);
    expect((f.mock.calls[1] as unknown[])[1]).toMatchObject({ headers: { Authorization: "Bearer TOK" } });
  });

  it("refuses a download link that is not Meta's", async () => {
    const f = reply({ url: "https://evil.example.com/x", mime_type: "image/jpeg" }, JPEG);
    vi.stubGlobal("fetch", f);
    expect(await downloadWaMedia("TOK", ref)).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("refuses a file over the cap, by its announced size and by its real size", async () => {
    vi.stubGlobal("fetch", reply({ url: "https://lookaside.fbsbx.com/a", mime_type: "image/jpeg", file_size: WA_MEDIA_CAPS.image + 1 }, JPEG));
    expect(await downloadWaMedia("TOK", ref)).toBeNull();
    const big = new Uint8Array(WA_MEDIA_CAPS.sticker + 10);
    big.set(JPEG);
    vi.stubGlobal("fetch", reply({ url: "https://lookaside.fbsbx.com/a", mime_type: "image/webp" }, big));
    expect(await downloadWaMedia("TOK", { type: "sticker", id: "S", mime: "image/webp" })).toBeNull();
  });

  it("refuses a type that is not kept, a lying file and a failed lookup", async () => {
    vi.stubGlobal("fetch", reply({ url: "https://lookaside.fbsbx.com/a", mime_type: "text/html" }, JPEG));
    expect(await downloadWaMedia("TOK", { type: "document", id: "D", mime: null })).toBeNull();
    vi.stubGlobal("fetch", reply({ url: "https://lookaside.fbsbx.com/a", mime_type: "image/png" }, JPEG));
    expect(await downloadWaMedia("TOK", ref)).toBeNull();
    vi.stubGlobal("fetch", reply({}, null, false));
    expect(await downloadWaMedia("TOK", ref)).toBeNull();
  });
});

describe("storeWaMedia", () => {
  beforeEach(() => {
    h.put.mockClear();
    h.updateMany.mockClear();
    h.account = { token: "TOK" };
  });
  afterEach(() => vi.unstubAllGlobals());
  const ref = { type: "image", id: "M1", mime: "image/jpeg", filename: null } as const;

  it("stores a public copy and puts its address on the message", async () => {
    vi.stubGlobal("fetch", reply({ url: "https://lookaside.fbsbx.com/a", mime_type: "image/jpeg" }, JPEG));
    const url = await storeWaMedia("MSG1", "STORE1", ref);
    expect(url).toBe("https://media.gituas.com/wa-in/STORE1/MSG1.jpg");
    expect(h.put).toHaveBeenCalledWith("wa-in/STORE1/MSG1.jpg", expect.any(Uint8Array), { access: "public", contentType: "image/jpeg", addRandomSuffix: true });
    expect(h.updateMany).toHaveBeenCalledWith({ where: { id: "MSG1", storeId: "STORE1" }, data: { audioUrl: url } });
  });

  it("returns null and writes nothing when the file cannot be had; never throws", async () => {
    vi.stubGlobal("fetch", reply({}, null, false));
    expect(await storeWaMedia("MSG1", "STORE1", ref)).toBeNull();
    h.account = null;
    expect(await storeWaMedia("MSG1", "STORE1", ref)).toBeNull();
    vi.stubGlobal("fetch", reply({ url: "https://lookaside.fbsbx.com/a", mime_type: "image/jpeg" }, JPEG));
    h.account = { token: "TOK" };
    h.put.mockRejectedValueOnce(new Error("Storage down"));
    expect(await storeWaMedia("MSG1", "STORE1", ref)).toBeNull();
    expect(h.updateMany).not.toHaveBeenCalled();
  });
});

describe("inboxMedia", () => {
  const url = "https://media.gituas.com/wa-in/S/M-abc.jpg";
  it("shows our copy next to a message of a kept type", () => {
    expect(inboxMedia("[image] caption", url)).toEqual({ type: "image", url });
    expect(inboxMedia("[document]", url)).toEqual({ type: "document", url });
  });
  it("shows nothing for text, voice notes, no address or an address that is not ours", () => {
    expect(inboxMedia("hello", url)).toBeNull();
    expect(inboxMedia("[audio] words", url)).toBeNull();
    expect(inboxMedia("[image]", null)).toBeNull();
    expect(inboxMedia("[image]", "https://evil.example.com/a.jpg")).toBeNull();
    expect(inboxMedia("[image]", "javascript:alert(1)")).toBeNull();
  });
});
