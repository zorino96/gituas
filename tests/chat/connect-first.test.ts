import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// "Connect your page first": the first screen of an owner with nothing connected. The panel shows with no account at all, goes away
// with one Facebook Page, Instagram account or WhatsApp number, keeps a short note when only TikTok or YouTube is connected, and a
// shop's shortcut answers carry the Connect buttons while nothing is connected.

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }), redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("@/lib/db", () => ({ db: {} }));
const store = vi.hoisted(() => ({ loadMessages: vi.fn(), appendMessage: vi.fn(), setTaintedSeq: vi.fn() }));
vi.mock("@/lib/chat/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/store")>()), ...store }));
vi.mock("@/lib/chat/confirm", () => ({ currentAccounts: () => ({}), executeClaimedRun: vi.fn(), toolCtx: () => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 100_000 }) }));
vi.mock("@/lib/ai/attachments", () => ({ turnContent: async (text: string) => ({ content: text, untrusted: false, unseen: [] }) }));
vi.mock("@/lib/chat/system", () => ({ systemPrompt: () => "system", hasProfileState: () => false }));
vi.mock("@/lib/chat/system-news", () => ({ systemPromptNews: () => "system" }));

import { ConnectFirst, connectFirstHref } from "@/app/app/assistant/connect-first";
import { connectFirstButtons, connectFirstMode, noCommentSourceIn, nothingConnectedIn, onlyVideoConnectedIn } from "@/lib/chat/connect-first";
import { aiNotInPlan } from "@/lib/ai/not-in-plan";
import { runQuick } from "@/lib/chat/loop";
import { defineRead, type ChatEvent, type ViewBlock } from "@/lib/chat/types";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const none = { facebook: false, instagram: false, tiktok: false, youtube: false, whatsapp: false };
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

describe("connectFirstMode", () => {
  it("shows the full step when nothing at all is connected", () => {
    expect(connectFirstMode(none)).toBe("none");
    expect(connectFirstMode({ facebook: false, instagram: false })).toBe("none");
  });
  it("hides it once a Facebook Page, an Instagram account or a WhatsApp number is connected", () => {
    expect(connectFirstMode({ ...none, facebook: true })).toBeNull();
    expect(connectFirstMode({ ...none, instagram: true })).toBeNull();
    expect(connectFirstMode({ ...none, whatsapp: true })).toBeNull();
    expect(connectFirstMode({ ...none, facebook: true, tiktok: true, youtube: true })).toBeNull();
  });
  it("keeps a short step when only TikTok or YouTube is connected (comments and orders come from the others)", () => {
    expect(connectFirstMode({ ...none, tiktok: true })).toBe("meta");
    expect(connectFirstMode({ ...none, youtube: true })).toBe("meta");
  });
  it("shows nothing when the connections are unknown", () => {
    expect(connectFirstMode(undefined)).toBeNull();
    expect(connectFirstMode(null)).toBeNull();
  });
  it("offers Instagram first (it needs no Page), then Facebook, TikTok and WhatsApp big, YouTube small", () => {
    expect(connectFirstButtons("none", none)).toEqual({ main: ["IG", "FB", "TT", "WA"], more: ["YT"] });
    expect(connectFirstButtons("meta", { ...none, tiktok: true })).toEqual({ main: ["IG", "FB", "WA"], more: [] });
  });
});

describe("the ConnectFirst panel", () => {
  it("draws the buttons of the existing connect flows, each Facebook/Instagram/TikTok/YouTube link carrying ack=1", () => {
    const html = renderToStaticMarkup(createElement(ConnectFirst, { connections: none }));
    expect(hrefs(html)).toEqual([
      "/api/oauth/meta_instagram/start?next=/app/assistant&ack=1",
      "/api/oauth/meta_facebook/start?next=/app/assistant&ack=1",
      "/api/oauth/tiktok/start?next=/app/assistant&ack=1",
      "/app/whatsapp",
      "/api/oauth/youtube/start?next=/app/assistant&ack=1",
    ]);
    expect(html).toContain('data-mode="none"');
  });
  it("draws nothing once an account is connected", () => {
    expect(renderToStaticMarkup(createElement(ConnectFirst, { connections: { ...none, facebook: true } }))).toBe("");
    expect(renderToStaticMarkup(createElement(ConnectFirst, { connections: { ...none, whatsapp: true } }))).toBe("");
  });
  it("with only TikTok connected, asks for Facebook, Instagram or WhatsApp", () => {
    const html = renderToStaticMarkup(createElement(ConnectFirst, { connections: { ...none, tiktok: true } }));
    expect(html).toContain('data-mode="meta"');
    expect(hrefs(html)).toEqual(["/api/oauth/meta_instagram/start?next=/app/assistant&ack=1", "/api/oauth/meta_facebook/start?next=/app/assistant&ack=1", "/app/whatsapp"]);
  });
  it("lands back where it was asked to, and a shop with no store yet goes on to the setup interview", () => {
    expect(connectFirstHref("FB", none, "/app")).toBe("/api/oauth/meta_facebook/start?next=/app&ack=1");
    expect(connectFirstHref("FB", { ...none, setupFirst: true }, "/app")).toBe("/api/oauth/meta_facebook/start?next=/app/setup&ack=1");
    expect(connectFirstHref("TT", { ...none, setupFirst: true }, "/app")).toBe("/api/oauth/tiktok/start?next=/app&ack=1");
  });
  it("is a slim bar above a chat that has messages", () => {
    const html = renderToStaticMarkup(createElement(ConnectFirst, { connections: none, compact: true }));
    expect(html).toContain("cf compact");
    expect(html).not.toContain("cf-nopage");
  });
  it("outside Iraq: says what to press and what is needed, numbers the box and the buttons, and offers e-mail before anything fails", () => {
    const html = renderToStaticMarkup(createElement(ConnectFirst, { connections: { ...none, outside: true } }));
    const t = ckb.assistant.connectFirst.outside; // no provider: the app's default language
    for (const line of [t.how, t.needs, t.press]) expect(html).toContain(line);
    expect(html).not.toContain(ckb.assistant.connectFirst.why);
    // The ownership box stays, in front of the buttons, and the buttons still carry ack=1.
    expect(html.indexOf(ckb.settings.authorityAck)).toBeLessThan(html.indexOf("/api/oauth/meta_instagram/start?next=/app/assistant&amp;ack=1"));
    expect(hrefs(html)).toContain("mailto:hello@gituas.com");
  });
  it("in Iraq the step is as it was", () => {
    const html = renderToStaticMarkup(createElement(ConnectFirst, { connections: none }));
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("cf-num");
    expect(html).toContain('<label class="ch-ack cf-ack">');
  });
  it("has its words in all three languages", () => {
    for (const d of [en, ckb, ar]) {
      const t = d.assistant.connectFirst;
      for (const k of ["how", "needs", "press", "help"] as const) expect(t.outside[k].length).toBeGreaterThan(3);
      for (const k of ["title", "why", "whyMeta", "noPage", "facebook", "instagram", "tiktok", "whatsapp", "youtube", "bar", "barMeta", "noComments", "noMessages"] as const) expect(t[k].length).toBeGreaterThan(3);
    }
    // the Kurdish title is an instruction, not "your accounts were connected"
    expect(ckb.assistant.connect.title).toContain("پەیوەست بکە");
  });
  it("tells a person without a Facebook Page how to get one, in all three languages", () => {
    for (const d of [en, ckb, ar]) expect(d.settings.connectErrors.no_pages).toContain("facebook.com/pages/create");
  });
});

describe("nothingConnectedIn", () => {
  const empty = { platforms: { facebook: [], instagram: [], tiktok: [], youtube: [] } };
  it("is true only when no account of any platform and no WhatsApp number is connected", () => {
    expect(nothingConnectedIn({ ...empty, whatsapp: { connected: false } })).toBe(true);
    expect(nothingConnectedIn({ ...empty, whatsapp: { connected: true } })).toBe(false);
    expect(nothingConnectedIn({ platforms: { ...empty.platforms, tiktok: [{ name: "x" }] }, whatsapp: { connected: false } })).toBe(false);
  });
  it("is false when the WhatsApp state could not be read, or the data are not the accounts", () => {
    expect(nothingConnectedIn(empty)).toBe(false);
    expect(nothingConnectedIn(null)).toBe(false);
    expect(nothingConnectedIn({})).toBe(false);
  });
});

describe("a Free workspace's AI allowance", () => {
  it("is 'not in the plan' when the cap is 0 and there is no top-up, never 'used up'", () => {
    expect(aiNotInPlan({ totalUsd: 0 })).toBe(true);
    // Every new workspace holds welcome credit: it must not turn "not in this plan" into "used up".
    expect(aiNotInPlan({ totalUsd: 0, creditUsd: 0.18 } as { totalUsd: number })).toBe(true);
    expect(aiNotInPlan({ totalUsd: 5 })).toBe(false);
    expect(aiNotInPlan(null)).toBe(false);
  });
});

describe("a shortcut in a shop with nothing connected", () => {
  const view: ViewBlock[] = [{ kind: "accounts" }];
  const tool = (name: string, data: unknown, v: ViewBlock[]) =>
    defineRead({ name, description: "x", schema: z.object({}).strict(), kinds: ["shop"], permission: "read", risk: "read", label: () => "reading", run: async () => ({ data, view: v }) });
  const zeros = tool("orders_summary", { orders: 0 }, [{ kind: "note", text: "No orders" }]);
  const run = async (accounts: unknown, quick: "orders" | "comments" | "messages" | "today" = "orders", read = zeros) => {
    const events: ChatEvent[] = [];
    store.loadMessages.mockResolvedValue([]);
    let n = 0;
    store.appendMessage.mockImplementation(async (_t: string, m: { role: string; content: string; meta?: unknown }) => ({ id: `m${++n}`, seq: n, createdAt: new Date(), ...m }));
    const tools = [read, ...(accounts ? [tool("show_accounts", accounts, view)] : [])];
    await runQuick({ actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" } as never, thread: { id: "th1", taintedSeq: 0 } as never, emit: (e) => events.push(e) }, quick, [{ tool: "orders_summary", args: {} }], { tools, now: Date.now });
    return store.appendMessage.mock.calls.map((c) => c[1] as { role: string; content: string; meta?: { blocks?: ViewBlock[] } }).find((m) => m.role === "assistant")!;
  };
  beforeEach(() => vi.clearAllMocks());

  it("says the reading failed instead of a heading with nothing under it, and logs which tool", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { ...zeros, run: async () => Promise.reject(new TypeError("secret")) } as typeof zeros;
    const failedRun = async (accounts: unknown) => {
      store.appendMessage.mockClear();
      await run(accounts, "orders", broken);
      return store.appendMessage.mock.calls.map((c) => c[1] as { role: string; content: string }).find((m) => m.role === "assistant")!.content;
    };
    expect(await failedRun(null)).toBe(en.chat.quickFailed);
    expect(log).toHaveBeenCalledWith("[chat] shortcut lookup failed:", "orders_summary", "TypeError");
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
    log.mockRestore();
  });
  it("carries the accounts card (the Connect buttons) with the zeros", async () => {
    const msg = await run({ platforms: { facebook: [], instagram: [], tiktok: [], youtube: [] }, whatsapp: { connected: false } });
    expect(msg.meta?.blocks?.some((b) => b.kind === "accounts")).toBe(true);
  });
  it("says nothing is connected instead of announcing comments that cannot exist", async () => {
    const msg = await run({ platforms: { facebook: [], instagram: [], tiktok: [], youtube: [] }, whatsapp: { connected: false } }, "comments");
    expect(msg.content).toBe(en.assistant.connectFirst.bar);
    expect(msg.meta?.blocks?.map((b) => b.kind)).toEqual(["accounts"]);
  });
  const lists = { facebook: [], instagram: [], tiktok: [], youtube: [] };
  const kinds = (m: { meta?: { blocks?: ViewBlock[] } }) => m.meta?.blocks?.map((b) => b.kind);
  it("with only TikTok or YouTube, says where comments and messages come from instead of announcing an empty list", async () => {
    for (const platforms of [{ ...lists, tiktok: [{ name: "x" }] }, { ...lists, youtube: [{ name: "x" }] }]) {
      const c = await run({ platforms, whatsapp: { connected: false } }, "comments");
      expect(c.content).toBe(en.assistant.connectFirst.noComments);
      expect(kinds(c)).toEqual(["accounts"]);
      vi.clearAllMocks();
      const m = await run({ platforms, whatsapp: { connected: false } }, "messages");
      expect(m.content).toBe(en.assistant.connectFirst.noMessages);
      expect(kinds(m)).toEqual(["accounts"]);
      vi.clearAllMocks();
    }
  });
  it("with only TikTok, today keeps its numbers and adds the card", async () => {
    const msg = await run({ platforms: { ...lists, tiktok: [{ name: "x" }] }, whatsapp: { connected: false } }, "today");
    expect(msg.content).toBe(en.assistant.connectFirst.barMeta);
    expect(kinds(msg)).toEqual(["note", "accounts"]);
  });
  it("with only WhatsApp, comments need Facebook or Instagram while messages are shown as they are", async () => {
    const c = await run({ platforms: lists, whatsapp: { connected: true } }, "comments");
    expect(c.content).toBe(en.assistant.connectFirst.noComments);
    expect(kinds(c)).toEqual(["accounts"]);
    vi.clearAllMocks();
    const m = await run({ platforms: lists, whatsapp: { connected: true } }, "messages");
    expect(m.content).toBe(en.chat.quick.messages.lead);
    expect(kinds(m)).toEqual(["note"]);
  });
  it("does not call an unreadable WhatsApp state 'not connected'", async () => {
    const data = { platforms: { ...lists, tiktok: [{ name: "x" }] } };
    expect(onlyVideoConnectedIn(data)).toBe(false);
    expect((await run(data, "messages")).content).toBe(en.chat.quick.messages.lead);
    expect(noCommentSourceIn(data)).toBe(true);
    expect(noCommentSourceIn(null)).toBe(false);
    expect(noCommentSourceIn({ platforms: {} })).toBe(false);
  });
  it("adds no card once something is connected", async () => {
    const msg = await run({ platforms: { facebook: [{ name: "Page" }], instagram: [], tiktok: [], youtube: [] }, whatsapp: { connected: false } });
    expect(msg.meta?.blocks?.some((b) => b.kind === "accounts")).toBe(false);
  });
});
