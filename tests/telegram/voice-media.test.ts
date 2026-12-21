import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findUnique: vi.fn(), findMany: vi.fn() },
  conversationMessage: { updateMany: vi.fn(), deleteMany: vi.fn() },
  oAuthCredential: { findFirst: vi.fn(), count: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: h }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "123:TEST", vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/chat/store", () => ({ purgeBuyerData: vi.fn(async () => undefined) }));
const put = vi.hoisted(() => vi.fn(async () => ({ url: "https://files.example/tg-in/x.jpg" })));
vi.mock("@/lib/storage", () => ({ put, isStorageHost: () => true }));

import { downloadVoiceOf, voiceSourceOf } from "@/lib/shop/voice-note";
import { forgetStoredMessages } from "@/lib/shop/forget";
import { storeTgMedia } from "@/lib/telegram/media";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
let calls: string[] = [];
function stubFetch(size: number | undefined, body: Uint8Array = new Uint8Array([79, 103, 103, 83, 1])) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/f.oga", file_size: size } }), { status: 200 });
      return new Response(body as BodyInit, { status: 200, headers: { "content-type": "audio/ogg" } });
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  h.store.findUnique.mockResolvedValue({ tenantId: "t1", fbPageId: null, igUserId: null, waPhoneNumberId: null, tgBotId: "123" });
  h.oAuthCredential.findFirst.mockResolvedValue({ tokenEncrypted: "x" });
});

describe("telegram voice", () => {
  it("recognises tg refs and leaves wa/url as before", () => {
    expect(voiceSourceOf("tg-file:abc_-1")).toEqual({ kind: "tg", fileId: "abc_-1" });
    expect(voiceSourceOf("tg-file:bad id")).toBeNull();
    expect(voiceSourceOf("wa-media:123")).toEqual({ kind: "wa", mediaId: "123" });
    expect(voiceSourceOf("https://example.com/x.mp3")).toBeNull();
  });

  it("downloads with the token only on the Telegram host", async () => {
    stubFetch(1000);
    const got = await downloadVoiceOf("s1", { kind: "tg", fileId: "abc" });
    expect(got?.mime).toBe("audio/ogg");
    expect(calls.length).toBe(2);
    for (const c of calls) expect(new URL(c).host).toBe("api.telegram.org");
  });

  it("returns null for a file that is too big", async () => {
    stubFetch(50 * 1024 * 1024);
    expect(await downloadVoiceOf("s1", { kind: "tg", fileId: "abc" })).toBeNull();
    expect(calls.length).toBe(1);
  });
});

describe("telegram forget", () => {
  it("looks stores up by tgBotId and uses the TELEGRAM provider", async () => {
    h.store.findMany.mockResolvedValue([{ id: "s1" }]);
    h.conversationMessage.deleteMany.mockResolvedValue({ count: 2 });
    h.oAuthCredential.count.mockResolvedValue(1);
    await forgetStoredMessages("t1", "TELEGRAM", "123");
    expect(h.store.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: "t1", tgBotId: "123" } }));
    expect(h.oAuthCredential.count).toHaveBeenCalledWith({ where: { tenantId: "t1", provider: "TELEGRAM" } });
  });
});

describe("storeTgMedia", () => {
  it("keeps a photo and records its address", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("/getFile")
          ? new Response(JSON.stringify({ ok: true, result: { file_path: "photos/a.jpg", file_size: 7 } }), { status: 200 })
          : new Response(jpeg as BodyInit, { status: 200 }),
      ),
    );
    await storeTgMedia("m1", "s1", { type: "image", fileId: "f", mime: null });
    expect(put).toHaveBeenCalled();
    expect(h.conversationMessage.updateMany).toHaveBeenCalled();
  });

  it("swallows errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); }));
    await expect(storeTgMedia("m1", "s1", { type: "image", fileId: "f", mime: null })).resolves.toBeUndefined();
    h.store.findUnique.mockRejectedValue(new Error("db"));
    await expect(storeTgMedia("m1", "s1", { type: "image", fileId: "f", mime: null })).resolves.toBeUndefined();
  });
});
