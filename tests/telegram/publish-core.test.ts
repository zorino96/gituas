import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TP12: the publish engine gets a Telegram target. Part 1 pins the old four targets (outcome objects, publisher inputs, audit rows)
// so the new code is proven to change nothing for FB, IG, TT, YT. Part 2 covers the TG target behind the flag.

const auditCreate = vi.fn(async (_a: unknown) => ({}));
const chatFindMany = vi.fn(async (..._a: unknown[]) => [] as unknown[]);
const storeFindFirst = vi.fn(async (..._a: unknown[]) => null as unknown);
const credFindMany = vi.fn(async (..._a: unknown[]) => [] as unknown[]);
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: (a: unknown) => auditCreate(a) },
    telegramChat: { findMany: (...a: unknown[]) => chatFindMany(...a) },
    store: { findFirst: (...a: unknown[]) => storeFindFirst(...a) },
    oAuthCredential: { findMany: (...a: unknown[]) => credFindMany(...a) },
  },
}));
const loadLists = vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [], TELEGRAM: [] }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: () => loadLists() }));
const fbPublish = vi.fn();
vi.mock("@/lib/publishers/facebook", () => ({ publishToFacebookPage: (...a: unknown[]) => fbPublish(...a) }));
const igPublish = vi.fn();
vi.mock("@/lib/publishers/instagram", () => ({ publishToInstagram: (...a: unknown[]) => igPublish(...a) }));
const ytPublish = vi.fn();
vi.mock("@/lib/publishers/youtube", () => ({ publishToYouTube: (...a: unknown[]) => ytPublish(...a) }));
vi.mock("@/lib/merchant/ig-fit", () => ({ igFeedUrl: async (f: { url: string }) => f.url }));
const ttContext = vi.fn();
const ttVideo = vi.fn();
const ttPhoto = vi.fn();
vi.mock("@/lib/publishers/tiktok", () => ({
  getTikTokPostContext: (...a: unknown[]) => ttContext(...a),
  publishPhotoToTikTok: (...a: unknown[]) => ttPhoto(...a),
  publishToTikTok: (...a: unknown[]) => ttVideo(...a),
}));
const tgPublish = vi.fn();
vi.mock("@/lib/publishers/telegram", () => ({ publishToTelegram: (...a: unknown[]) => tgPublish(...a) }));
vi.mock("@/lib/shop/state", () => ({ tagPublishedPost: vi.fn(async () => undefined) }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ parkInstagramContainer: vi.fn(async () => false) }));
vi.mock("@/lib/ai/slots", () => ({ takeDaily: vi.fn(async () => 1) }));

import { publishForWorkspace, type PublishInput } from "@/lib/merchant/publish-core";
import { en } from "@/lib/i18n/en";

const ws = { id: "t1", role: "OWNER" as never };
const m = en.actions.publish;
const photo = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/p${n}.jpg`, pathname: `merchant/t1/p${n}.jpg`, type: "IMAGE" as const });
const video = (n: number) => ({ url: `https://media.gituas.com/merchant/t1/v${n}.mp4`, pathname: `merchant/t1/v${n}.mp4`, type: "VIDEO" as const, durationSec: 20 });
const tt = { privacy: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, branded: false };
const yt = { title: "T", description: "D", privacy: "public" as const, madeForKids: false };

beforeEach(() => {
  for (const f of [auditCreate, chatFindMany, storeFindFirst, credFindMany, fbPublish, igPublish, ytPublish, ttContext, ttVideo, ttPhoto, tgPublish]) f.mockReset();
  auditCreate.mockResolvedValue({});
  credFindMany.mockResolvedValue([]);
  fbPublish.mockResolvedValue({ ok: true, externalId: "fb1", permalinkUrl: "https://fb/1" });
  igPublish.mockResolvedValue({ ok: true, externalId: "ig1", permalinkUrl: "https://ig/1" });
  ytPublish.mockResolvedValue({ ok: true, externalId: "yt1", permalinkUrl: "https://yt/1" });
  ttContext.mockResolvedValue({ privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 600 });
  ttVideo.mockResolvedValue({ ok: true, externalId: "pub1" });
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
});
afterEach(() => {
  delete process.env.TELEGRAM_ENABLED;
  delete process.env.TELEGRAM_TENANTS;
});

describe("the four old targets are unchanged", () => {
  it("FB + IG photo post: same outcomes, same publisher inputs, same audit rows", async () => {
    const input: PublishInput = { caption: "Hello", targets: ["FB", "IG"], media: photo(1) };
    const r = await publishForWorkspace(ws, input, en);
    expect(r).toEqual([
      { target: "FB", ok: true, url: "https://fb/1", externalId: "fb1", error: undefined },
      { target: "IG", ok: true, url: "https://ig/1", externalId: "ig1", error: undefined },
    ]);
    expect(fbPublish.mock.calls[0]).toEqual([ws.id, { message: "Hello", mediaUrl: photo(1).url, mediaType: "IMAGE" }]);
    expect(igPublish.mock.calls[0].slice(0, 2)).toEqual([ws.id, { caption: "Hello", mediaUrl: photo(1).url, mediaType: "IMAGE" }]);
    const rows = auditCreate.mock.calls.map((c) => (c[0] as { data: unknown }).data);
    expect(rows).toEqual([
      { tenantId: "t1", actor: "USER", action: "app.publish", reasoning: "Published to FB.", metadata: { target: "FB", url: "https://fb/1" } },
      { tenantId: "t1", actor: "USER", action: "app.publish", reasoning: "Published to IG.", metadata: { target: "IG", url: "https://ig/1" } },
    ]);
  });

  it("TT video and YT video: same outcomes and inputs; a failure keeps its audit action", async () => {
    ytPublish.mockResolvedValueOnce({ ok: false, error: "nope" });
    const r = await publishForWorkspace(ws, { caption: "Clip", targets: ["TT", "YT"], media: video(1), tiktok: tt, youtube: yt }, en);
    expect(r).toEqual([
      { target: "TT", ok: true, publishId: "pub1", error: undefined },
      { target: "YT", ok: false, url: undefined, externalId: undefined, error: "nope" },
    ]);
    expect(ttVideo.mock.calls[0][1]).toEqual({ title: "Clip", videoUrl: expect.stringContaining("/m/merchant/t1/v1.mp4"), durationSec: 20 });
    expect(ytPublish.mock.calls[0][1]).toMatchObject({ title: "T", videoUrl: video(1).url, privacy: "public", paidPromotion: false });
    expect(auditCreate.mock.calls.map((c) => (c[0] as { data: { action: string } }).data.action)).toEqual(["app.publish", "app.publish_failed"]);
  });

  it("the refusals are the old ones", async () => {
    expect(await publishForWorkspace(ws, { caption: "x", targets: [] }, en)).toEqual({ error: t0() });
    expect(await publishForWorkspace(ws, { caption: "x", targets: ["XX" as never] }, en)).toEqual({ error: m.unknownTarget });
    expect(await publishForWorkspace(ws, { caption: "x", targets: ["IG"] }, en)).toEqual({ error: m.needMedia });
  });
});

function t0() {
  return en.publish.blockPickTarget;
}

describe("the TG target behind the flag", () => {
  it("flag off: TG is refused exactly like an unknown target, nothing is called", async () => {
    const r = await publishForWorkspace(ws, { caption: "x", targets: ["TG"] }, en);
    expect(r).toEqual({ error: m.unknownTarget });
    const r2 = await publishForWorkspace(ws, { caption: "x", targets: ["FB", "TG"], media: photo(1) }, en);
    expect(r2).toEqual({ error: m.unknownTarget });
    for (const f of [fbPublish, tgPublish, chatFindMany, auditCreate]) expect(f).not.toHaveBeenCalled();
  });

  it("flag on for other tenants only: still refused", async () => {
    process.env.TELEGRAM_ENABLED = "1";
    process.env.TELEGRAM_TENANTS = "someone-else";
    expect(await publishForWorkspace(ws, { caption: "x", targets: ["TG"] }, en)).toEqual({ error: m.unknownTarget });
  });
});

describe("TG on", () => {
  beforeEach(() => {
    process.env.TELEGRAM_ENABLED = "1";
    storeFindFirst.mockResolvedValue({ id: "s1" });
    chatFindMany.mockResolvedValue([{ id: "c1", chatId: "-1001", title: "My channel", canPost: true }]);
    tgPublish.mockResolvedValue({ ok: true, externalId: "77", permalinkUrl: "https://t.me/x/77", chatId: "-1001" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200, headers: { "content-length": "1000" } })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("text post goes to the only saved channel", async () => {
    const r = await publishForWorkspace(ws, { caption: "Hello channel", targets: ["TG"] }, en);
    expect(r).toEqual([{ target: "TG", ok: true, url: "https://t.me/x/77", externalId: "77", error: undefined, chatId: "-1001", accountId: "c1", accountName: "My channel" }]);
    expect(tgPublish).toHaveBeenCalledTimes(1);
    expect(tgPublish.mock.calls[0][0]).toBe("t1");
    expect(tgPublish.mock.calls[0][1]).toBe("s1");
    expect(tgPublish.mock.calls[0][2]).toMatchObject({ chatRowId: "c1", caption: "Hello channel", items: [] });
    expect(auditCreate.mock.calls[0][0]).toMatchObject({ data: { action: "app.publish", metadata: { target: "TG", accountId: "c1", url: "https://t.me/x/77" } } });
    expect(JSON.stringify(auditCreate.mock.calls)).not.toMatch(/token/i);
  });

  it("photo post sends one photo item with size and mime", async () => {
    await publishForWorkspace(ws, { caption: "Pic", targets: ["TG"], media: photo(1), telegram: { silent: true, pin: true } }, en);
    const sent = tgPublish.mock.calls[0][2];
    expect(sent.items).toEqual([{ url: photo(1).url, kind: "photo", size: 1000, mime: "image/jpeg" }]);
    expect(sent).toMatchObject({ silent: true, pin: true });
  });

  it("album of three mixed files keeps the order", async () => {
    await publishForWorkspace(ws, { caption: "Album", targets: ["TG"], mediaList: [photo(1), video(2), photo(3)] }, en);
    expect(tgPublish.mock.calls[0][2].items.map((i: { kind: string }) => i.kind)).toEqual(["photo", "video", "photo"]);
  });

  it("several channels and none picked is refused in words; a picked list is clamped to 5 and only this store's rows", async () => {
    chatFindMany.mockResolvedValue([
      { id: "c1", chatId: "-1", title: "A", canPost: true },
      { id: "c2", chatId: "-2", title: "B", canPost: true },
    ]);
    const none = await publishForWorkspace(ws, { caption: "x", targets: ["TG"] }, en);
    expect(none).toEqual([{ target: "TG", ok: false, error: en.publish.blockPickAccount }]);
    expect(tgPublish).not.toHaveBeenCalled();

    chatFindMany.mockResolvedValue(["a", "b", "c", "d", "e", "f"].map((k) => ({ id: k, chatId: `-${k}`, title: k, canPost: true })));
    const many = await publishForWorkspace(ws, { caption: "x", targets: ["TG"], accounts: { TG: ["a", "b", "c", "d", "e", "f"] } }, en);
    expect(Array.isArray(many) && many.length).toBe(5);
    expect(chatFindMany.mock.calls.at(-1)?.[0]).toMatchObject({ where: { storeId: "s1", id: { in: ["a", "b", "c", "d", "e", "f"] } } });
  });

  it("a picked channel that is gone is reported, not dropped", async () => {
    chatFindMany.mockResolvedValue([]);
    const r = await publishForWorkspace(ws, { caption: "x", targets: ["TG"], accounts: { TG: ["gone"] } }, en);
    expect(r).toMatchObject([{ target: "TG", accountId: "gone", ok: false }]);
    expect(tgPublish).not.toHaveBeenCalled();
  });

  it("no channel saved at all is a failure in words", async () => {
    chatFindMany.mockResolvedValue([]);
    const r = await publishForWorkspace(ws, { caption: "x", targets: ["TG"] }, en);
    expect(r).toMatchObject([{ target: "TG", ok: false }]);
    expect(tgPublish).not.toHaveBeenCalled();
  });

  it("a caption over 1024 with a file is refused by telegramProblem before sending", async () => {
    const r = await publishForWorkspace(ws, { caption: "y".repeat(1500), targets: ["TG"], media: photo(1) }, en);
    expect(r).toMatchObject([{ target: "TG", ok: false }]);
    expect(tgPublish).not.toHaveBeenCalled();
  });

  it("a story with TG is refused with its own sentence", async () => {
    const r = await publishForWorkspace(ws, { caption: "", targets: ["TG"], media: photo(1), surface: "STORY" }, en);
    expect(r).toEqual({ error: "Telegram has no stories for bots." });
    expect(tgPublish).not.toHaveBeenCalled();
  });

  it("a failed Telegram post keeps the old failure audit action", async () => {
    tgPublish.mockResolvedValue({ ok: false, error: "Telegram 403: not admin" });
    const r = await publishForWorkspace(ws, { caption: "x", targets: ["TG"] }, en);
    expect(r).toMatchObject([{ target: "TG", ok: false, error: "Telegram 403: not admin" }]);
    expect(auditCreate.mock.calls[0][0]).toMatchObject({ data: { action: "app.publish_failed" } });
  });

  it("FB + TG together: each target on its own", async () => {
    const r = await publishForWorkspace(ws, { caption: "x", targets: ["FB", "TG"] }, en);
    expect(Array.isArray(r) && r.map((o) => [o.target, o.ok])).toEqual([["FB", true], ["TG", true]]);
  });
});
