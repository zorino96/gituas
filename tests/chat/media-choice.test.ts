import { beforeEach, describe, expect, it, vi } from "vitest";

// "Which model should I make it with?" (owner order 2026-12-11): a PICTURE or an AI VIDEO asked for in the chat shows the options with their
// prices (cheapest first, marked recommended) before anything is made. The rules, one test group each:
//   1. the owner named a model in the request: used at once, no question
//   2. a model was chosen before in this thread (or saved as "always"): used at once, no question
//   3. otherwise the card is a question; nothing is made by the card itself
//   4. the question is never asked twice for the same job; the chosen model is the one that is passed to the maker
//   5. only offered makers are accepted, and a picture maker dearer than the flat picture price is never offered
// The database and the app's server actions are replaced; the real tools, cards and catalog are used.

const shop = vi.hoisted(() => ({ access: { plan: null, hasCredit: true } as { plan: string | null; hasCredit: boolean }, chatModel: undefined as string | undefined }));
const db = vi.hoisted(() => ({
  store: { findMany: vi.fn(), findUnique: vi.fn() },
  product: { findMany: vi.fn(), findFirst: vi.fn() },
  order: { findFirst: vi.fn() },
  scheduledPost: { findFirst: vi.fn() },
  businessProfile: { findUnique: vi.fn() },
  chatMessage: { findMany: vi.fn() },
  chatRun: { findMany: vi.fn(), findFirst: vi.fn() },
  modelOverlay: { findUnique: vi.fn(), upsert: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/chat/jobs", async (orig) => ({ ...(await orig<typeof import("@/lib/chat/jobs")>()), linkChatJob: vi.fn(async () => true) }));
vi.mock("@/lib/chat/model-choice", async (orig) => ({
  ...(await orig<typeof import("@/lib/chat/model-choice")>()),
  modelAccessOf: vi.fn(async () => shop.access),
  videoModelFor: vi.fn(async () => shop.chatModel),
}));
vi.mock("@/app/app/data", () => ({
  loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [{}], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })),
  loadConnections: vi.fn(async () => ({ META_FACEBOOK: { connected: true, accountId: "fb1", name: "Page" }, META_INSTAGRAM: { connected: false }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } })),
  loadPosts: vi.fn(),
  loadConversations: vi.fn(),
}));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (lang: string) => (lang === "ar" ? ar : lang === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: vi.fn(async () => ({ aiUsd: 2, videos: { LITE: 16, PRO: 0 } })) }));
vi.mock("@/lib/ai/image", () => ({ imageEnabled: vi.fn(() => true) }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: vi.fn(() => true) }));
vi.mock("@/app/app/actions", () => ({ publishAction: vi.fn(), saveWhatsAppAction: vi.fn(), replyToCommentAction: vi.fn(), setCommentHiddenAction: vi.fn(), sendMessageAction: vi.fn() }));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: vi.fn(), saveProductAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: vi.fn(), editAiImageAction: vi.fn() }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: vi.fn(), cancelScheduledAction: vi.fn() }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: vi.fn(), saveVideoAutoAction: vi.fn() }));
vi.mock("@/app/app/orders/actions", () => ({ setOrderStatusAction: vi.fn() }));

import { createVideoAction } from "@/app/app/video/actions";
import { editAiImageAction, generateAiImageAction } from "@/app/app/publish/ai-image-action";
import { resetOverlay, setPictureMakers } from "@/lib/ai/overlay-state";
import { allowedPictureModel, pictureOptions } from "@/lib/ai/picture-models";
import { RENDER_USD } from "@/lib/billing/economics";
import { choiceOf, decideMedia, priceText, saveAlwaysMedia, videoOptions, VIDEO_STANDARD, waitingQuestion } from "@/lib/chat/media-choice";
import { choiceOfCard } from "@/lib/chat/store";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import type { Card, ToolCtx, WriteTool } from "@/lib/chat/types";

const ctxOf = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 60_000, ...over });
const tool = (name: string): WriteTool => {
  const t = WRITE_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const parse = (name: string, args: unknown) => tool(name).schema.parse(args);
const cardOf = (name: string, args: unknown, ctx = ctxOf()): Promise<Card> => tool(name).card(ctx, parse(name, args));

const NB3 = "google/gemini-nano-banana-3";
const NB21 = "google/gemini-nano-banana-2.1";
const LITE = "google/gemini-nano-banana-2-lite";
const GPT = "openai/gpt-5.4-image-2";
const DEAR = "openai/gpt-image-dear";
const MAKERS = [
  { id: LITE, name: "Nano Banana 2 Lite", usd: 0.035 },
  { id: NB3, name: "Nano Banana 3", usd: 0.039 },
  { id: NB21, name: "Nano Banana 2.1", usd: 0.039 },
  { id: GPT, name: "GPT-5.4 Image 2", usd: 0.041 },
  { id: DEAR, name: "A dear maker", usd: 0.2 },
];
const OPUS = "anthropic/claude-opus-5.5";
const DEEPSEEK = "deepseek/deepseek-v4.1-flash";

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("OPENROUTER_API_KEY", "or-test");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENROUTER_IMAGE_MODEL", "");
  resetOverlay();
  setPictureMakers(MAKERS);
  shop.access = { plan: null, hasCredit: true };
  shop.chatModel = undefined;
  db.chatMessage.findMany.mockResolvedValue([]);
  db.chatRun.findMany.mockResolvedValue([]);
  db.modelOverlay.findUnique.mockResolvedValue(null);
  db.modelOverlay.upsert.mockResolvedValue({});
  db.businessProfile.findUnique.mockResolvedValue(null);
  db.store.findMany.mockResolvedValue([{ id: "s2", name: "Shop two", igUsername: null, fbPageId: "fb1", igUserId: null }]);
  db.store.findUnique.mockResolvedValue({ videoAutoHour: 21, videoAutoTier: "LITE" });
  db.product.findMany.mockResolvedValue([]);
});

describe("the picture makers on offer", () => {
  it("are the scan's makers no dearer than the flat picture price, cheapest first, at most four, the default role among them", () => {
    const list = pictureOptions();
    expect(list.map((o) => o.id)).toEqual([LITE, NB21, NB3, GPT]);
    expect(list.every((o) => o.usd <= RENDER_USD.image)).toBe(true);
    expect(list.map((o) => o.id)).not.toContain(DEAR);
  });

  it("are only the default role without a scan report (nothing to choose between)", () => {
    setPictureMakers([]);
    expect(pictureOptions().map((o) => o.id)).toEqual([NB21]);
  });

  it("refuse an id outside the list", () => {
    expect(allowedPictureModel(NB3)).toBe(NB3);
    expect(allowedPictureModel(DEAR)).toBeNull();
    expect(allowedPictureModel("made/up")).toBeNull();
    expect(allowedPictureModel("")).toBeNull();
    expect(allowedPictureModel(undefined)).toBeNull();
  });
});

describe("the video writers on offer", () => {
  it("are the standard chain and DeepSeek V4.1 Flash on a plan without Opus, Claude Haiku the cheapest at Haiku 5.5's price", () => {
    const list = videoOptions({ plan: null, hasCredit: true });
    expect(list.map((o) => o.id)).toEqual([VIDEO_STANDARD, DEEPSEEK]);
    expect(list[0].usd).toBeLessThan(list[1].usd);
  });

  it("add Claude Opus 5.5 only where the plan opens it, and it is the dearest", () => {
    expect(videoOptions({ plan: "PRO", hasCredit: false }).map((o) => o.id)).not.toContain(OPUS);
    const max = videoOptions({ plan: "MAX", hasCredit: true });
    expect(max.map((o) => o.id)).toEqual([VIDEO_STANDARD, DEEPSEEK, OPUS]);
  });

  it("are only the standard chain for a workspace that may use no catalog model (nothing to choose between)", () => {
    expect(videoOptions({ plan: null, hasCredit: false }).map((o) => o.id)).toEqual([VIDEO_STANDARD]);
  });
});

describe("the question", () => {
  it("lists the cheapest first and marks only it recommended, with every price", () => {
    const c = choiceOf("picture", pictureOptions(), "en");
    expect(c.options.map((o) => o.id)).toEqual([LITE, NB21, NB3, GPT]);
    expect(c.options.map((o) => o.recommended)).toEqual([true, false, false, false]);
    expect(c.options[0].badge).toBe("Recommended");
    expect(c.options[1].badge).toBeUndefined();
    expect(c.options[0].price).toBe("about $0.035 per picture");
    expect(c.question).toBe("Which model should I make the picture with?");
  });

  it("speaks Sorani, Arabic and English", () => {
    const words = (["ckb", "ar", "en"] as const).map((l) => choiceOf("video", videoOptions({ plan: null, hasCredit: true }), l));
    expect(new Set(words.map((c) => c.question)).size).toBe(3);
    expect(new Set(words.map((c) => c.options[0].price)).size).toBe(3);
    expect(new Set(words.map((c) => c.options[0].badge)).size).toBe(3);
    expect(new Set(words.map((c) => c.always)).size).toBe(3);
    expect(priceText("picture", 0.039, "ar")).toBe("حوالي $0.039 للصورة");
    expect(priceText("picture", 0.039, "ckb")).toMatch(/\$0\.039/);
    expect(priceText("video", 0.156, "en")).toBe("about $0.16 per video (script writing)");
  });

  it("round-trips through a stored card, and a card with fewer than two options is no question", () => {
    const c = choiceOf("picture", pictureOptions(), "en");
    expect(choiceOfCard({ title: "x", lines: [], choice: c })).toEqual(c);
    expect(choiceOfCard({ title: "x", lines: [], choice: { ...c, options: c.options.slice(0, 1) } })).toBeUndefined();
    expect(choiceOfCard({ title: "x", lines: [] })).toBeUndefined();
    expect(choiceOfCard(null)).toBeUndefined();
  });
});

describe("make_picture", () => {
  it("rule 3: with no model named or chosen the card asks, cheapest first, and pins nothing (nothing is made by the card)", async () => {
    const c = await cardOf("make_picture", { idea: "a ring on marble" });
    expect(c.choice?.kind).toBe("picture");
    expect(c.choice?.options.map((o) => o.id)).toEqual([LITE, NB21, NB3, GPT]);
    expect(c.choice?.options[0].recommended).toBe(true);
    expect(c.pin?.model).toBeUndefined();
    expect(generateAiImageAction).not.toHaveBeenCalled();
  });

  it("rule 1: a model the owner named is used at once, shown on the card and pinned (no question)", async () => {
    const c = await cardOf("make_picture", { idea: "a ring on marble", model: NB3 });
    expect(c.choice).toBeUndefined();
    expect(c.pin?.model).toBe(NB3);
    expect(c.lines).toContainEqual({ label: "Model", value: "Nano Banana 3" });
  });

  it("rule 5: a named model that is not on offer is dropped, and the owner is asked instead", async () => {
    for (const bad of [DEAR, "made/up"]) {
      const c = await cardOf("make_picture", { idea: "a ring on marble", model: bad });
      expect(c.choice?.options).toHaveLength(4);
      expect(c.pin?.model).toBe("");
    }
  });

  it("rule 2: a model chosen earlier in this thread is used with no question", async () => {
    db.chatRun.findMany.mockResolvedValue([{ args: { idea: "x", model: GPT } }]);
    const c = await cardOf("make_picture", { idea: "another ring" });
    expect(c.choice).toBeUndefined();
    expect(c.pin?.model).toBe(GPT);
    const q = db.chatRun.findMany.mock.calls[0][0];
    expect(q.where).toMatchObject({ threadId: "th1", tenantId: "t1", tool: { in: ["make_picture", "edit_picture"] } });
  });

  it("rule 2: a run of the thread with no usable model does not count (a cleared or outdated one)", async () => {
    db.chatRun.findMany.mockResolvedValue([{ args: { idea: "x", model: "" } }, { args: { idea: "y", model: DEAR } }]);
    expect((await cardOf("make_picture", { idea: "another ring" })).choice).toBeDefined();
  });

  it('rule 2: the person\'s saved "always" is used with no question, in this workspace only', async () => {
    db.modelOverlay.findUnique.mockResolvedValue({ data: { picture: NB3 } });
    const c = await cardOf("make_picture", { idea: "a ring" });
    expect(c.choice).toBeUndefined();
    expect(c.pin?.model).toBe(NB3);
    expect(db.modelOverlay.findUnique.mock.calls[0][0].where.key).toBe("pref:media:t1:u1");
    // an "always" that is no longer on offer is ignored
    db.modelOverlay.findUnique.mockResolvedValue({ data: { picture: DEAR } });
    expect((await cardOf("make_picture", { idea: "a ring" })).choice).toBeDefined();
  });

  it("asks nothing when there is nothing to choose between, or when OpenAI makes the pictures", async () => {
    setPictureMakers([]);
    const one = await cardOf("make_picture", { idea: "a ring on marble" });
    expect(one.choice).toBeUndefined();
    expect(one.pin?.model).toBeUndefined();
    setPictureMakers(MAKERS);
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    expect((await cardOf("make_picture", { idea: "a ring on marble" })).choice).toBeUndefined();
  });

  it("asks in the language the owner writes in", async () => {
    db.chatMessage.findMany.mockResolvedValue([{ role: "user", seq: 3, content: "وێنەیەکی ئەڵقەیەک دروست بکە لەسەر مەرمەر", meta: null }]);
    const c = await cardOf("make_picture", { idea: "a ring on marble" }, ctxOf({ lang: "en" }));
    expect(c.choice?.question).toBe(choiceOf("picture", pictureOptions(), "ckb").question);
  });

  it("rule 4: the model the card pinned (or the tap set) is the one passed to the picture maker, and none changes nothing", async () => {
    vi.mocked(generateAiImageAction).mockResolvedValue({ ok: true, media: { url: "https://x/y.jpg", pathname: "p", type: "IMAGE" }, prompt: "p", reviewed: false, summary: "" });
    await tool("make_picture").execute(ctxOf(), parse("make_picture", { idea: "ring on marble", model: NB3 }));
    expect(vi.mocked(generateAiImageAction).mock.calls[0][0]).toMatchObject({ idea: "ring on marble", model: NB3 });
    await tool("make_picture").execute(ctxOf(), parse("make_picture", { idea: "ring on marble" }));
    expect(vi.mocked(generateAiImageAction).mock.calls[1][0]).not.toHaveProperty("model");
    await tool("make_picture").execute(ctxOf(), parse("make_picture", { idea: "ring on marble", model: "" }));
    expect(vi.mocked(generateAiImageAction).mock.calls[2][0]).not.toHaveProperty("model");
  });
});

describe("edit_picture", () => {
  const MAP = { id: "a1", url: "https://media.gituas.com/merchant/t1/map.jpg", pathname: "merchant/t1/map.jpg", kind: "image" as const, name: "map.jpg" };
  const CLIP = { id: "a2", url: "https://media.gituas.com/merchant/t1/c.mp4", pathname: "merchant/t1/c.mp4", kind: "video" as const, name: "c.mp4" };
  const withMap = (over: Partial<ToolCtx> = {}) => ctxOf({ attachments: [MAP, CLIP], ...over });
  const EDIT_ARGS = { source: "a1", instruction: "translate the text on this map to Kurdish", texts: [{ from: "Erbil", to: "هەولێر" }] };
  const editMakers = () => setPictureMakers([{ id: LITE, name: "Nano Banana 2 Lite", usd: 0.035 }, { id: NB3, name: "Nano Banana 3", usd: 0.039, edit: true }, { id: GPT, name: "GPT-5.4 Image 2", usd: 0.041, edit: true }]);

  it("asks which model, offering only makers that read a picture in (the default role, Nano Banana 2.1, always does)", async () => {
    editMakers();
    const c = await cardOf("edit_picture", EDIT_ARGS, withMap());
    expect(c.choice?.kind).toBe("picture");
    expect(c.choice?.options.map((o) => o.id)).toEqual([NB3, NB21, GPT]);
    expect(editAiImageAction).not.toHaveBeenCalled();
  });

  it("shows the instruction, the picture and the exact words on the card", async () => {
    editMakers();
    const c = await cardOf("edit_picture", { ...EDIT_ARGS, model: NB3 }, withMap());
    expect(c.title).toBe("Edit a picture");
    expect(c.pin?.model).toBe(NB3);
    const text = c.lines.map((l) => `${l.label}: ${l.value}`).join("\n");
    expect(text).toContain("translate the text on this map to Kurdish");
    expect(text).toContain("map.jpg");
    expect(text).toContain("Erbil \u2192 \u0647\u06d5\u0648\u0644\u06ce\u0631");
  });

  it("keeps a model chosen for a make earlier in the thread only when it can edit", async () => {
    editMakers();
    db.chatRun.findMany.mockResolvedValueOnce([{ args: { model: LITE } }, { args: { model: NB3 } }]);
    const c = await cardOf("edit_picture", EDIT_ARGS, withMap());
    expect(c.pin?.model).toBe(NB3);
    expect(c.choice).toBeUndefined();
    expect(db.chatRun.findMany.mock.calls[0][0].where.tool).toEqual({ in: ["make_picture", "edit_picture"] });
  });

  it("refuses an id that is not attached, and a video as the source, in words the model can act on", async () => {
    await expect(cardOf("edit_picture", { ...EDIT_ARGS, source: "a9" }, withMap())).rejects.toThrow(/not one of the files attached/);
    await expect(cardOf("edit_picture", { ...EDIT_ARGS, source: "a2" }, withMap())).rejects.toThrow(/needs a picture/);
  });

  it("runs the edit with the attached picture's address, the exact words and the chosen model; one picture, nothing else", async () => {
    vi.mocked(editAiImageAction).mockResolvedValue({ ok: true, media: { url: "https://x/e.jpg", pathname: "merchant/t1/ai-edit-1.jpg", type: "IMAGE" }, prompt: "p" });
    const r = await tool("edit_picture").execute(withMap(), parse("edit_picture", { ...EDIT_ARGS, extra: ["a1"], model: NB3 }));
    expect(r.ok).toBe(true);
    expect(r.ok && r.media).toMatchObject({ url: "https://x/e.jpg", kind: "image" });
    expect(vi.mocked(editAiImageAction).mock.calls[0][0]).toMatchObject({ instruction: EDIT_ARGS.instruction, sourceUrl: MAP.url, extraUrls: [MAP.url], texts: EDIT_ARGS.texts, model: NB3 });
    expect(generateAiImageAction).not.toHaveBeenCalled();
  });

  it("tells the model what to do instead when the picture maker is not set up", async () => {
    const image = await import("@/lib/ai/image");
    vi.mocked(image.imageEnabled).mockReturnValueOnce(false);
    await expect(cardOf("edit_picture", EDIT_ARGS, withMap())).rejects.toThrow(/nearest useful thing/);
  });
});

describe("make_video", () => {
  it("rule 3: with no model named or chosen the card asks, cheapest first (Claude Haiku recommended), with the approximate cost of a video", async () => {
    const c = await cardOf("make_video", { idea: "a short ad", kind: "ad" });
    expect(c.choice?.kind).toBe("video");
    expect(c.choice?.options.map((o) => o.id)).toEqual([VIDEO_STANDARD, DEEPSEEK]);
    expect(c.choice?.options[0]).toMatchObject({ recommended: true, badge: "Recommended" });
    expect(c.choice?.options[1]).toMatchObject({ price: "about $0.004 per video (script writing)" });
    expect(c.choice?.options[1].recommended).toBe(false);
    expect(createVideoAction).not.toHaveBeenCalled();
  });

  it("offers Claude Opus 5.5 where the plan allows it, last (the dearest)", async () => {
    shop.access = { plan: "MAX", hasCredit: true };
    const c = await cardOf("make_video", { idea: "a short ad", kind: "ad" });
    expect(c.choice?.options.map((o) => o.id)).toEqual([VIDEO_STANDARD, DEEPSEEK, OPUS]);
    expect(c.choice?.options[2].price).toBe("about $0.16 per video (script writing)");
  });

  it("rule 1: a model the owner named is used at once; one the plan does not open is dropped and the owner is asked", async () => {
    shop.access = { plan: "MAX", hasCredit: true };
    const named = await cardOf("make_video", { idea: "a short ad", kind: "ad", model: OPUS });
    expect(named.choice).toBeUndefined();
    expect(named.pin?.model).toBe(OPUS);
    expect(named.lines).toContainEqual({ label: "Model", value: "Claude Opus 5.5" });
    shop.access = { plan: null, hasCredit: true };
    const refused = await cardOf("make_video", { idea: "a short ad", kind: "ad", model: OPUS });
    expect(refused.choice?.options.map((o) => o.id)).toEqual([VIDEO_STANDARD, DEEPSEEK]);
    expect(refused.pin?.model).toBe("");
  });

  it("rule 2: a model chosen earlier in this thread (even the standard chain) is used with no question", async () => {
    db.chatRun.findMany.mockResolvedValue([{ args: { idea: "x", model: VIDEO_STANDARD } }]);
    const c = await cardOf("make_video", { idea: "a short ad", kind: "ad" });
    expect(c.choice).toBeUndefined();
    expect(c.pin?.model).toBe(VIDEO_STANDARD);
    expect(c.lines).toContainEqual({ label: "Model", value: "Claude Haiku" });
    expect(db.chatRun.findMany.mock.calls[0][0].where).toMatchObject({ threadId: "th1", tool: "make_video" });
  });

  it('rule 2: the person\'s saved "always" is used with no question', async () => {
    db.modelOverlay.findUnique.mockResolvedValue({ data: { video: DEEPSEEK } });
    const c = await cardOf("make_video", { idea: "a short ad", kind: "ad" });
    expect(c.choice).toBeUndefined();
    expect(c.pin?.model).toBe(DEEPSEEK);
  });

  it("rule 2: a model the person already set for the chat (this thread's, theirs or the workspace's, Auto included) counts as chosen: no question, nothing pinned", async () => {
    shop.chatModel = DEEPSEEK;
    const c = await cardOf("make_video", { idea: "a short ad", kind: "ad" });
    expect(c.choice).toBeUndefined();
    expect(c.pin?.model).toBeUndefined();
  });

  it("asks nothing when the workspace may use no catalog model (only the standard chain is left)", async () => {
    shop.access = { plan: null, hasCredit: false };
    expect((await cardOf("make_video", { idea: "a short ad", kind: "ad" })).choice).toBeUndefined();
  });

  it("never throws when the choice cannot be worked out: the card is what it was before", async () => {
    db.chatRun.findMany.mockRejectedValue(new Error("db down"));
    const c = await cardOf("make_video", { idea: "a short ad", kind: "ad" });
    expect(c.choice).toBeUndefined();
    expect(c.lines.length).toBeGreaterThan(0);
  });

  it("rule 4: the model of the run is the writers' first try; the standard chain sends none; with none the chat's own choice decides", async () => {
    vi.mocked(createVideoAction).mockResolvedValue({ ok: true, id: "job1" });
    await tool("make_video").execute(ctxOf(), parse("make_video", { idea: "a short ad", kind: "ad", model: DEEPSEEK }));
    expect(vi.mocked(createVideoAction).mock.calls[0][1]).toMatchObject({ aiModel: DEEPSEEK });
    shop.chatModel = "google/gemini-4-neon";
    await tool("make_video").execute(ctxOf(), parse("make_video", { idea: "a short ad", kind: "ad", model: VIDEO_STANDARD }));
    expect(vi.mocked(createVideoAction).mock.calls[1][1]).not.toHaveProperty("aiModel");
    await tool("make_video").execute(ctxOf(), parse("make_video", { idea: "a short ad", kind: "ad" }));
    expect(vi.mocked(createVideoAction).mock.calls[2][1]).toMatchObject({ aiModel: "google/gemini-4-neon" });
  });
});

describe("a model named in the owner's own words", () => {
  it("a picture maker named loosely ('nano banana', 'GPT 5.4') resolves to the cheapest matching offered one, no question", async () => {
    expect(await decideMedia(ctxOf(), "picture", "nano banana")).toEqual({ kind: "use", model: LITE });
    expect(await decideMedia(ctxOf(), "picture", "Nano Banana 3")).toEqual({ kind: "use", model: NB3 });
    expect(await decideMedia(ctxOf(), "picture", "gpt-5.4 image")).toEqual({ kind: "use", model: GPT });
  });

  it("a maker that is too dear, or a word too short to mean anything, is not matched: the owner is asked", async () => {
    expect((await decideMedia(ctxOf(), "picture", "dear maker")).kind).toBe("ask");
    expect((await decideMedia(ctxOf(), "picture", "ai")).kind).toBe("ask");
  });

  it("a video writer named loosely ('deepseek', 'haiku', 'opus') resolves; Opus only where the plan opens it", async () => {
    expect(await decideMedia(ctxOf(), "video", "DeepSeek")).toEqual({ kind: "use", model: DEEPSEEK });
    expect(await decideMedia(ctxOf(), "video", "haiku")).toEqual({ kind: "use", model: VIDEO_STANDARD });
    expect((await decideMedia(ctxOf(), "video", "opus")).kind).toBe("ask");
    shop.access = { plan: "MAX", hasCredit: true };
    expect(await decideMedia(ctxOf(), "video", "opus")).toEqual({ kind: "use", model: OPUS });
  });
});

describe("decideMedia and the person's always", () => {
  it("never asks twice for the same job: once the thread holds a run with a model, the next card does not ask", async () => {
    expect((await decideMedia(ctxOf(), "picture", undefined)).kind).toBe("ask");
    db.chatRun.findMany.mockResolvedValue([{ args: { model: LITE } }]);
    expect(await decideMedia(ctxOf(), "picture", undefined)).toEqual({ kind: "use", model: LITE });
    expect(await decideMedia(ctxOf(), "picture", undefined)).toEqual({ kind: "use", model: LITE });
  });

  it("looks only at runs that were really started (not cancelled or expired cards)", async () => {
    await decideMedia(ctxOf(), "video", undefined);
    expect(db.chatRun.findMany.mock.calls[0][0].where.status).toEqual({ in: ["RUNNING", "DONE", "FAILED"] });
  });

  it("saves the person's choice per kind in the key-value table, keeping the other kind", async () => {
    db.modelOverlay.findUnique.mockResolvedValue({ data: { video: DEEPSEEK } });
    await saveAlwaysMedia({ tenantId: "t1", userId: "u1" }, "picture", NB3);
    expect(db.modelOverlay.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: "pref:media:t1:u1" }, update: { data: { video: DEEPSEEK, picture: NB3 } } }));
    db.modelOverlay.upsert.mockRejectedValue(new Error("db down"));
    await expect(saveAlwaysMedia({ tenantId: "t1", userId: "u1" }, "video", DEEPSEEK)).resolves.toBeUndefined();
  });
});

describe("the question is not asked twice", () => {
  it("finds the question of the same job that still waits for its tap, and asks the database for exactly that", async () => {
    db.chatRun.findFirst.mockResolvedValue({ id: "run1" });
    expect(await waitingQuestion({ tenantId: "t1", threadId: "th1" }, "make_picture", { idea: "a cake", model: "" })).toBe("run1");
    const where = db.chatRun.findFirst.mock.calls.at(-1)![0].where;
    expect(where).toMatchObject({ threadId: "th1", tenantId: "t1", tool: "make_picture", status: "PROPOSED" });
    expect(typeof where.argsHash).toBe("string");
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
  });
  it("is null when none waits, and never throws", async () => {
    db.chatRun.findFirst.mockResolvedValue(null);
    expect(await waitingQuestion({ tenantId: "t1", threadId: "th1" }, "make_video", {})).toBeNull();
    db.chatRun.findFirst.mockRejectedValue(new Error("down"));
    expect(await waitingQuestion({ tenantId: "t1", threadId: "th1" }, "make_video", {})).toBeNull();
  });
});
