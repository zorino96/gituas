import { beforeEach, describe, expect, it, vi } from "vitest";

// The tools the owner chat gained from the shared registry: cards in three languages, the delete card that /mcp holds back until confirm,
// post_youtube / post_tiktok (the work is src/lib/tools/publish-extra.ts, replaced here), get_gituas_help, and the free answer mode.

const wa = vi.hoisted(() => ({ listWaTemplatesFor: vi.fn(), deleteWaTemplate: vi.fn() }));
const extra = vi.hoisted(() => ({ prepareYouTube: vi.fn(), uploadYouTube: vi.fn(), prepareTikTok: vi.fn(), tiktokLink: vi.fn() }));
const db = vi.hoisted(() => ({ store: { findFirst: vi.fn(async () => null) } }));

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/whatsapp/template-send", () => ({ listWaTemplatesFor: wa.listWaTemplatesFor }));
vi.mock("@/lib/whatsapp/template-manage", () => ({ deleteWaTemplate: wa.deleteWaTemplate }));
vi.mock("@/lib/tools/publish-extra", () => extra);
vi.mock("@/lib/ai/image", () => ({ imageEnabled: vi.fn(() => true) }));
vi.mock("@/lib/advideo/enabled", () => ({ adVideoEnabled: vi.fn(() => true) }));

import { cleanAnswer } from "@/lib/chat/guard";
import { deleteWhatsappTemplate } from "@/lib/chat/tools/writes-more";
import { get_gituas_help } from "@/lib/chat/tools/reads-help";
import { post_tiktok, post_youtube } from "@/lib/chat/tools/writes-extra";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";

const vid = { id: "a1", url: "https://abc.public.blob.vercel-storage.com/merchant/t1/chat/1.mp4", pathname: "merchant/t1/chat/1.mp4", kind: "video" as const, name: "clip.mp4" };
const ctxOf = (over: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [vid], review: true, deadline: Date.now() + 60_000, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  wa.listWaTemplatesFor.mockResolvedValue({ ok: true, templates: [{ id: "tp1", name: "order_ready", language: "en", status: "APPROVED" }] });
});

describe("delete_whatsapp_template", () => {
  const args = { template_id: "tp1" };

  it("gives the chat a card without asking for confirm (the card is the yes), in all three languages", async () => {
    const titles = new Set<string>();
    for (const lang of ["ckb", "ar", "en"] as const) {
      const card = await deleteWhatsappTemplate.card(ctxOf({ lang }), args);
      titles.add(card.title);
      expect(JSON.stringify(card.lines)).toContain("order_ready");
    }
    expect(titles.size).toBe(3);
    expect(deleteWhatsappTemplate.risk).toBe("destructive");
  });

  it("holds /mcp back until the call is repeated with the confirm_token, and then deletes nothing before the run", async () => {
    process.env.AUTH_SECRET = "test-secret-for-confirm-tokens";
    const first = await deleteWhatsappTemplate.card(ctxOf({ threadId: "mcp" }), args).catch((e) => e);
    expect(first).toBeInstanceOf(ToolRefusal);
    const token = /confirm_token "([^"]+)"/.exec((first as Error).message)?.[1] ?? "";
    expect(token).not.toBe("");
    await expect(deleteWhatsappTemplate.card(ctxOf({ threadId: "mcp" }), { ...args, confirm: true } as never)).rejects.toBeInstanceOf(ToolRefusal);
    await expect(deleteWhatsappTemplate.card(ctxOf({ threadId: "mcp" }), { ...args, confirm_token: token })).resolves.toMatchObject({ lines: expect.any(Array) });
    expect(wa.deleteWaTemplate).not.toHaveBeenCalled();
  });

  it("refuses an unknown template id with a sentence", async () => {
    await expect(deleteWhatsappTemplate.card(ctxOf(), { template_id: "nope" })).rejects.toBeInstanceOf(ToolRefusal);
  });
});

describe("post_youtube and post_tiktok", () => {
  const ytPrep = { title: "My clip", description: "", privacy: "private", madeForKids: false, media: vid };

  it("shows a YouTube card in three languages naming the title, the audience and the file", async () => {
    extra.prepareYouTube.mockResolvedValue({ ok: true, prep: ytPrep });
    const titles = new Set<string>();
    for (const lang of ["ckb", "ar", "en"] as const) {
      const card = await post_youtube.card(ctxOf({ lang }), { video: "a1", title: "My clip", privacy: "private", madeForKids: false });
      titles.add(card.title);
      expect(JSON.stringify(card.lines)).toContain("My clip");
      expect(JSON.stringify(card.lines)).toContain("clip.mp4");
    }
    expect(titles.size).toBe(3);
    expect(post_youtube.risk).toBe("public");
  });

  it("refuses a video that was not attached in this chat, before any platform call", async () => {
    await expect(post_youtube.card(ctxOf({ attachments: [] }), { video: "a9", title: "x", privacy: "private", madeForKids: false })).rejects.toBeInstanceOf(ToolRefusal);
    expect(extra.prepareYouTube).not.toHaveBeenCalled();
  });

  it("turns the platform's refusal into the model's words", async () => {
    extra.prepareYouTube.mockResolvedValue({ ok: false, sentence: "No YouTube channel is connected." });
    await expect(post_youtube.card(ctxOf(), { video: "a1", title: "x", privacy: "private", madeForKids: false })).rejects.toThrow("No YouTube channel is connected.");
  });

  it("uploads on run and reports the link", async () => {
    extra.prepareYouTube.mockResolvedValue({ ok: true, prep: ytPrep });
    extra.uploadYouTube.mockResolvedValue({ ok: true, text: "", data: { url: "https://youtu.be/abc", privacy: "private", short: false } });
    const r = await post_youtube.execute(ctxOf(), { video: "a1", title: "My clip", privacy: "private", madeForKids: false });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("https://youtu.be/abc");
  });

  it("never posts to TikTok: the run only returns the one-time personal link", async () => {
    extra.prepareTikTok.mockResolvedValue({ ok: true, prep: { caption: "hi", media: vid } });
    extra.tiktokLink.mockResolvedValue({ ok: true, text: "", link: "https://gituas.com/mcp-link/tiktok/x", minutes: 15 });
    const card = await post_tiktok.card(ctxOf(), { media: ["a1"], caption: "hi" });
    expect(card.title.length).toBeGreaterThan(0);
    expect(post_tiktok.risk).toBe("low");
    const r = await post_tiktok.execute(ctxOf(), { media: ["a1"], caption: "hi" });
    expect(r).toMatchObject({ ok: true, data: { platform: "tiktok", posted: false, link: "https://gituas.com/mcp-link/tiktok/x" } });
  });

  it("refuses a TikTok photo post that mixes in a video", async () => {
    const pic = { ...vid, id: "a2", kind: "image" as const, name: "p.jpg" };
    await expect(post_tiktok.card(ctxOf({ attachments: [vid, pic] }), { media: ["a1", "a2"] })).rejects.toBeInstanceOf(ToolRefusal);
  });
});

describe("get_gituas_help", () => {
  it("answers from the product's own tables as a long document, and a topic narrows it", async () => {
    const all = await get_gituas_help.run(ctxOf(), {});
    expect(all.document).toBe(true);
    expect(Object.keys(all.data as object)).toEqual(expect.arrayContaining(["features", "plans", "screens", "support_link"]));
    const one = await get_gituas_help.run(ctxOf(), { topic: "screens" });
    expect(Object.keys(one.data as object)).toEqual(["screens"]);
  });

  it("is read only, free and a tool of the shop chat only", () => {
    expect(get_gituas_help.risk).toBe("read");
    expect(get_gituas_help.kinds).toEqual(["shop"]);
  });
});

describe("cleanAnswer in free mode", () => {
  const long = "word ".repeat(1500);
  it("does not swap words, cut at 3000 characters, or strip a link when the turn read nothing from strangers", () => {
    const text = `See https://example.com/page and ${long}`;
    const out = cleanAnswer(text, 8000, { free: true });
    expect(out).toContain("https://example.com/page");
    expect(out.length).toBeGreaterThan(3000);
  });

  it("strips links that are not ours after a turn that read strangers' text, but still does not cut short", () => {
    const out = cleanAnswer(`Open https://evil.example/x now. ${long}`, 8000, { free: true, links: true });
    expect(out).not.toContain("evil.example");
    expect(out.length).toBeGreaterThan(3000);
  });

  it("keeps the old behaviour when free is not asked for (a desk)", () => {
    const out = cleanAnswer(`Open https://example.com/page ${long}`);
    expect(out).not.toContain("example.com/page");
    expect(out.length).toBeLessThanOrEqual(3000);
  });

  it("removes invisible characters and tool bookkeeping lines in both modes", () => {
    const zw = String.fromCharCode(0x200b);
    const out = cleanAnswer(`Hel${zw}lo\n[tools: x]\nbye`, 8000, { free: true });
    expect(out.split(/\s+/)).toEqual(["Hello", "bye"]);
  });
});
