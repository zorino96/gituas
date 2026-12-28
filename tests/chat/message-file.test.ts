import { beforeEach, describe, expect, it, vi } from "vitest";

// read_message_file (src/lib/chat/message-file.ts + src/lib/mcp/tools/message-file.ts): a customer's file read for the AI apps, only from the
// caller's own workspace, only the file stored with that message, never an address from the request.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

type Row = { id: string; storeId: string; tenantId: string; platform: string; content: string | null; audioUrl: string | null; externalMessageId: string | null };
const rows: Row[] = [];
const updateMany = vi.fn(async () => ({ count: 1 }));
const findFirst = vi.fn(async (q: { where: { store: { tenantId: string }; OR: { id?: string; externalMessageId?: string }[]; platform?: string } }) => {
  const id = q.where.OR[0].id;
  return rows.find((r) => r.tenantId === q.where.store.tenantId && (r.id === id || r.externalMessageId === id) && (!q.where.platform || r.platform === q.where.platform)) ?? null;
});
const tenant = vi.fn(async (): Promise<{ region: string | null } | null> => null);
vi.mock("@/lib/db", () => ({ db: { conversationMessage: { findFirst: (q: never) => findFirst(q), updateMany: (...a: unknown[]) => updateMany(...(a as [])) }, tenant: { findUnique: () => tenant() } } }));

const charge = vi.fn(async () => ({ ok: true, charged: true }));
const refund = vi.fn(async () => undefined);
vi.mock("@/lib/ai/render-spend", () => ({ chargeRender: () => charge(), refundRender: () => refund() }));
const settle = vi.fn(async () => undefined);
const unheard = vi.fn(async () => undefined);
vi.mock("@/lib/ai/note-cost", () => ({ settleNote: (...a: unknown[]) => settle(...(a as [])), bookUnheard: (...a: unknown[]) => unheard(...(a as [])) }));
const monthly = vi.fn(async () => true);
const daily = vi.fn(async () => 1);
vi.mock("@/lib/ai/slots", async (orig) => ({ ...(await orig<object>()), takeMonthly: () => monthly(), takeDaily: () => daily() }));
const stt = vi.fn(async () => ({ text: "ئەم کراسە بە چەندە" }));
// What the tries without words were paid, when `stt` answers nothing.
let unheardUsd = 0;
const sttOptions = vi.fn();
vi.mock("@/lib/voice/stt", () => ({ STT_MAX_BYTES: 1024 * 1024, readAudio: async (...a: unknown[]) => (sttOptions(a[3]), { heard: await stt(), unheardUsd }) }));
const downloadVoice = vi.fn(async () => ({ audio: Buffer.from("ogg"), mime: "audio/ogg" }));
vi.mock("@/lib/shop/voice-note", () => ({
  downloadVoiceOf: () => downloadVoice(),
  voiceContent: (t: string) => `[audio] ${t}`,
  voiceSourceOf: (u: string | null) => (u?.startsWith("wa-media:") ? { kind: "wa", mediaId: u.slice(9) } : u?.startsWith("https://cdn.fbsbx.com/") ? { kind: "url", url: u } : null),
}));
vi.mock("@/lib/whatsapp/media", () => ({
  WA_MEDIA_CAPS: { image: 5e6, sticker: 1e6, video: 16e6, document: 15e6 },
  inboxMedia: (content: string | null, url: string | null) => {
    const type = ["image", "video", "document", "sticker"].find((t) => (content ?? "").startsWith(`[${t}]`));
    return type && url?.startsWith("https://media.gituas.com/") ? { type, url } : null;
  },
}));
vi.mock("@/lib/publishers/instagram", () => ({ V: "https://graph.instagram.com/v25.0", getIgCred: async (t: string) => (t === "t1" ? { igUserId: "ig1", token: "IGTOKEN" } : null) }));
vi.mock("@/lib/publishers/facebook", () => ({ FB_V: "https://graph.facebook.com/v25.0", loadFbCred: async (t: string) => (t === "t1" ? { pageId: "p1", token: "FBTOKEN" } : null) }));

// A 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const fetched: string[] = [];
let graphBody: unknown = {};
const fetchMock = vi.fn(async (url: string) => {
  fetched.push(url);
  if (url.startsWith("https://graph.")) return new Response(JSON.stringify(graphBody), { status: 200, headers: { "content-type": "application/json" } });
  if (url.endsWith(".png")) return new Response(new Uint8Array(PNG), { status: 200, headers: { "content-type": "image/png" } });
  if (url.endsWith(".txt")) return new Response("Size 42 please", { status: 200, headers: { "content-type": "text/plain" } });
  return new Response("nope", { status: 404 });
});
vi.stubGlobal("fetch", fetchMock);

import { attachmentsOf, readMessageFile } from "@/lib/chat/message-file";
import { read_message_file } from "@/lib/mcp/tools/message-file";
import { metaFileId } from "@/lib/chat/tools/reads-shape";
import { waFileId } from "@/lib/chat/tools/reads-wa-shape";

const row = (r: Partial<Row>): Row => ({ id: "r1", storeId: "s1", tenantId: "t1", platform: "WHATSAPP", content: "[audio]", audioUrl: null, externalMessageId: "wamid.1", ...r });
const auth = (tenantId = "t1") => ({ auth: { kind: "key", id: "k", userId: "u", tenantId, scopes: ["read"], role: "OWNER" } }) as never;

beforeEach(() => {
  rows.length = 0;
  fetched.length = 0;
  graphBody = {};
  unheardUsd = 0;
  vi.clearAllMocks();
});

describe("reading a customer's file", () => {
  it("reuses the words of a voice note that was already heard: no download, no charge", async () => {
    rows.push(row({ content: "[audio] سڵاو، ئەمە چەندە؟" }));
    const r = await readMessageFile("t1", "r1", "WA");
    expect(r).toMatchObject({ ok: true, file: { type: "voice_note", transcript: "سڵاو، ئەمە چەندە؟", read: "full" } });
    expect(downloadVoice).not.toHaveBeenCalled();
    expect(stt).not.toHaveBeenCalled();
    expect(charge).not.toHaveBeenCalled();
  });

  it("tells the reading whether the shop is outside Iraq", async () => {
    for (const [region, outside] of [["outside", true], ["iraq", false], [null, false]] as const) {
      tenant.mockResolvedValueOnce({ region });
      rows.length = 0;
      rows.push(row({ audioUrl: "wa-media:123" }));
      await readMessageFile("t1", "r1", "WA");
      expect(sttOptions).toHaveBeenLastCalledWith({ outside });
    }
  });

  it("hears a kept WhatsApp voice note once: charged, and its words stored on the row", async () => {
    rows.push(row({ audioUrl: "wa-media:123" }));
    const r = await readMessageFile("t1", "r1", "WA");
    expect(r).toMatchObject({ ok: true, file: { transcript: "ئەم کراسە بە چەندە", read: "full" } });
    expect(charge).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "r1", storeId: "s1" }, data: { content: "[audio] ئەم کراسە بە چەندە" } });
  });

  it("a workspace with no AI credit to charge is heard only within the month's stop, and nothing is sent to the speech service past it", async () => {
    charge.mockResolvedValue({ ok: true, charged: false });
    monthly.mockResolvedValueOnce(false);
    rows.push(row({ audioUrl: "wa-media:123" }));
    stt.mockClear();
    expect(await readMessageFile("t1", "r1", "WA")).toMatchObject({ ok: true, file: { read: "none", note: expect.stringContaining("cannot cover") } });
    expect(stt).not.toHaveBeenCalled();
    expect(await readMessageFile("t1", "r1", "WA")).toMatchObject({ ok: true, file: { read: "full" } });
    charge.mockResolvedValue({ ok: true, charged: true });
  });

  it("hands a charged note's real cost over to be settled", async () => {
    stt.mockResolvedValueOnce({ text: "words", costUsd: 0.012 } as never);
    rows.push(row({ audioUrl: "wa-media:123" }));
    settle.mockClear();
    await readMessageFile("t1", "r1", "WA");
    expect(settle).toHaveBeenCalledWith("t1", 0.012);
  });

  it("gives the charge back when nothing could be heard", async () => {
    stt.mockResolvedValueOnce(null as never);
    rows.push(row({ audioUrl: "wa-media:123" }));
    const r = await readMessageFile("t1", "r1", "WA");
    expect(r).toMatchObject({ ok: true, file: { read: "none" } });
    expect(refund).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("nothing heard with a cost: the note's price goes back and the paid tries are booked", async () => {
    stt.mockResolvedValueOnce(null as never);
    unheardUsd = 0.008;
    rows.push(row({ audioUrl: "wa-media:123" }));
    await readMessageFile("t1", "r1", "WA");
    expect(refund).toHaveBeenCalledTimes(1);
    expect(unheard).toHaveBeenCalledWith("t1", 0.008);
    expect(settle).not.toHaveBeenCalled();
  });

  it("nothing heard without a cost, and a reading that throws: given back, nothing to book", async () => {
    stt.mockRejectedValueOnce(new Error("boom"));
    unheardUsd = 0.008;
    rows.push(row({ audioUrl: "wa-media:123" }));
    await readMessageFile("t1", "r1", "WA");
    expect(refund).toHaveBeenCalledTimes(1);
    expect(unheard).toHaveBeenCalledWith("t1", 0);
  });

  it("a workspace that is not charged for notes stays not charged when nothing is heard", async () => {
    stt.mockResolvedValueOnce(null as never);
    unheardUsd = 0.008;
    charge.mockResolvedValueOnce({ ok: true, charged: false });
    rows.push(row({ audioUrl: "wa-media:123" }));
    await readMessageFile("t1", "r1", "WA");
    expect(refund).not.toHaveBeenCalled();
    expect(unheard).not.toHaveBeenCalled();
  });

  it("refuses a message of another workspace, and fetches nothing", async () => {
    rows.push(row({ tenantId: "t2", content: "[image]", audioUrl: "https://media.gituas.com/wa-in/s9/x.png" }));
    const r = await readMessageFile("t1", "r1", "WA");
    expect(r.ok).toBe(false);
    expect(fetched).toEqual([]);
  });

  it("refuses an unknown id and an id that is not an id", async () => {
    expect((await readMessageFile("t1", "nope", "WA")).ok).toBe(false);
    expect((await readMessageFile("t1", "a b <c>", "IG")).ok).toBe(false);
    expect((await readMessageFile("t1", "..", "IG")).ok).toBe(false);
    expect(fetched).toEqual([]);
  });

  it("returns a WhatsApp picture as an image, from our own stored copy", async () => {
    rows.push(row({ content: "[image] ئەمە", audioUrl: "https://media.gituas.com/wa-in/s1/r1.png" }));
    const r = await readMessageFile("t1", "r1", "WA");
    expect(r.ok && r.file.image).toEqual({ data: PNG.toString("base64"), mimeType: "image/png" });
    expect(r.ok && r.file.caption).toBe("ئەمە");
    expect(fetched).toEqual(["https://media.gituas.com/wa-in/s1/r1.png"]);
  });

  it("never fetches an address that is not our storage, even when it is on the row", async () => {
    rows.push(row({ content: "[image]", audioUrl: "https://evil.example.com/x.png" }));
    const r = await readMessageFile("t1", "r1", "WA");
    expect(r).toMatchObject({ ok: true, file: { read: "none" } });
    expect(fetched).toEqual([]);
  });

  it("reads an Instagram picture live with the workspace's own token, and only from Meta's CDN", async () => {
    graphBody = { id: "mid.1", attachments: { data: [{ image_data: { url: "https://scontent.cdninstagram.com/a.png" } }] } };
    const r = await readMessageFile("t1", "mid.1", "IG");
    expect(r.ok && r.file.image?.mimeType).toBe("image/png");
    expect(fetched[0]).toMatch(/^https:\/\/graph\.instagram\.com\/v25\.0\/mid\.1\?fields=.*access_token=IGTOKEN$/);
    expect(fetched[1]).toBe("https://scontent.cdninstagram.com/a.png");

    fetched.length = 0;
    graphBody = { id: "mid.2", attachments: { data: [{ image_data: { url: "https://evil.example.com/a.png" } }] } };
    const bad = await readMessageFile("t1", "mid.2", "IG");
    expect(bad).toMatchObject({ ok: true, file: { read: "none" } });
    expect(fetched.every((u) => u.startsWith("https://graph.instagram.com/"))).toBe(true);
  });

  it("an Instagram message without a connected account is refused before any call", async () => {
    const r = await readMessageFile("t2", "mid.1", "IG");
    expect(r.ok).toBe(false);
    expect(fetched).toEqual([]);
  });

  it("names a PDF without pretending to read it, and reads a plain-text file", async () => {
    graphBody = { attachments: { data: [{ file_url: "https://cdn.fbsbx.com/doc.pdf", mime_type: "application/pdf", name: "price.pdf", size: 2048 }] } };
    const pdf = await readMessageFile("t1", "m_pdf", "FB");
    expect(pdf).toMatchObject({ ok: true, file: { type: "document", read: "none", file: { name: "price.pdf", mime: "application/pdf", size_bytes: 2048 } } });
    expect(fetched.some((u) => u.endsWith(".pdf"))).toBe(false);

    graphBody = { attachments: { data: [{ file_url: "https://cdn.fbsbx.com/note.txt", mime_type: "text/plain", name: "note.txt" }] } };
    const txt = await readMessageFile("t1", "m_txt", "FB");
    expect(txt).toMatchObject({ ok: true, file: { type: "document", read: "full", text: "Size 42 please" } });
  });

  it("parses Meta's attachment shapes", () => {
    expect(attachmentsOf({ attachments: { data: [{ video_data: { url: "u", preview_url: "p" } }] } })).toEqual([{ kind: "video", url: "u", preview: "p" }]);
    expect(attachmentsOf({ sticker: "https://cdn.fbsbx.com/s.png" })).toEqual([{ kind: "sticker", url: "https://cdn.fbsbx.com/s.png" }]);
    expect(attachmentsOf({ attachments: { data: [{ file_url: "f", mime_type: "audio/mpeg" }] } })[0].kind).toBe("audio");
  });
});

describe("the MCP tool", () => {
  it("sends the picture as MCP image content, the rest as untrusted data", async () => {
    rows.push(row({ content: "[image]", audioUrl: "https://media.gituas.com/wa-in/s1/r1.png" }));
    const res = await read_message_file.run({ message_id: "r1", platform: "WA" }, auth());
    expect(res.isError).toBeFalsy();
    expect(res.images).toEqual([{ data: PNG.toString("base64"), mimeType: "image/png" }]);
    expect(res.text).toContain("untrusted");
    expect(res.text).not.toContain(PNG.toString("base64"));
  });

  it("stops at the day's file limit before anything is read", async () => {
    daily.mockResolvedValueOnce(0);
    findFirst.mockClear();
    const r = await read_message_file.run({ message_id: "r1" }, { auth: { tenantId: "t1", role: "OWNER", userId: "u1" } } as never);
    expect(r.isError).toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("refuses another workspace's message", async () => {
    rows.push(row({ content: "[audio] secret", tenantId: "t1" }));
    const res = await read_message_file.run({ message_id: "r1", platform: "WA" }, auth("t2"));
    expect(res.isError).toBe(true);
    expect(res.text).not.toContain("secret");
  });

  it("takes no address argument", () => {
    expect(Object.keys(read_message_file.inputSchema).sort()).toEqual(["message_id", "platform"]);
  });
});

describe("which messages carry a fileId", () => {
  it("Meta: a buyer's empty message or voice note; never the shop's", () => {
    expect(metaFileId({ id: "m1", fromUs: false, text: "" })).toBe("m1");
    expect(metaFileId({ id: "m2", fromUs: false, text: "[voice note] hi" })).toBe("m2");
    expect(metaFileId({ id: "m3", fromUs: false, text: "hello" })).toBeUndefined();
    expect(metaFileId({ id: "m4", fromUs: true, text: "" })).toBeUndefined();
  });
  it("WhatsApp: a buyer's media line", () => {
    expect(waFileId({ id: "r1", from: "them", text: "[image] look" })).toBe("r1");
    expect(waFileId({ id: "r2", from: "them", text: "[audio]" })).toBe("r2");
    expect(waFileId({ id: "r3", from: "them", text: "[location]" })).toBeUndefined();
    expect(waFileId({ id: "r4", from: "you", text: "[image]" })).toBeUndefined();
  });
});
