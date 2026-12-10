import { beforeEach, describe, expect, it, vi } from "vitest";

// OC-3-FB tools: the card and the run of each chat tool over mocked cores, the confirm step /mcp needs, and where the tools are registered.

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));

const core = vi.hoisted(() => ({
  fetchPagePost: vi.fn(),
  fetchPagePosts: vi.fn(),
  editPagePost: vi.fn(),
  deletePagePost: vi.fn(),
  updatePageInfo: vi.fn(),
  fetchPageInfo: vi.fn(),
  commentAuthor: vi.fn(),
  setPageBlock: vi.fn(),
  likePageComment: vi.fn(),
  editPageComment: vi.fn(),
  publishGeoPost: vi.fn(),
  saveMessengerProfile: vi.fn(),
  loadMessengerProfile: vi.fn(),
  sendSenderAction: vi.fn(),
  findConversation: vi.fn(),
  recentSignals: vi.fn(),
  loadConnections: vi.fn(),
  loadConversations: vi.fn(),
}));
vi.mock("@/lib/publishers/facebook-engage", () => ({ fetchPagePost: core.fetchPagePost, fetchPagePosts: core.fetchPagePosts }));
vi.mock("@/lib/publishers/facebook-manage", async () => {
  const real = await vi.importActual<typeof import("@/lib/publishers/facebook-manage")>("@/lib/publishers/facebook-manage");
  return { ...real, editPagePost: core.editPagePost, deletePagePost: core.deletePagePost, updatePageInfo: core.updatePageInfo, fetchPageInfo: core.fetchPageInfo, commentAuthor: core.commentAuthor, setPageBlock: core.setPageBlock, likePageComment: core.likePageComment, editPageComment: core.editPageComment, publishGeoPost: core.publishGeoPost };
});
vi.mock("@/lib/publishers/messenger-profile", () => ({ saveMessengerProfile: core.saveMessengerProfile, loadMessengerProfile: core.loadMessengerProfile }));
vi.mock("@/lib/publishers/message-signals", () => ({ sendSenderAction: core.sendSenderAction }));
vi.mock("@/lib/chat/tools/writes-new", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat/tools/writes-new")>()), findConversation: core.findConversation }));
vi.mock("@/lib/shop/webhook-signals", () => ({ recentSignals: core.recentSignals }));
vi.mock("@/app/app/data", () => ({ loadConnections: core.loadConnections, loadConversations: core.loadConversations, loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], YOUTUBE: [] })) }));

import { ALL_TOOLS } from "@/lib/chat/tools";
import { MORE_FB_READ_TOOLS, MORE_FB_TOOLS, MORE_FB_WRITE_TOOLS } from "@/lib/chat/tools/more-fb";
import { toolsFor } from "@/lib/chat/registry";
import type { ChatTool, ToolCtx, WriteTool } from "@/lib/chat/types";
import { mcpTools } from "@/lib/mcp/tools";
import { moreFbTools } from "@/lib/mcp/tools/more-fb";
import { TOOL_GROUPS, groupOf } from "@/lib/tools/groups";

const ctx = (o: Partial<ToolCtx> = {}): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "thread1", attachments: [], review: false, deadline: Date.now() + 30_000, ...o });
process.env.AUTH_SECRET = "test-secret-for-confirm-tokens";
const mcp = () => ctx({ threadId: "mcp" });
const w = (name: string) => MORE_FB_WRITE_TOOLS.find((t) => t.name === name) as WriteTool;
const r = (name: string) => MORE_FB_READ_TOOLS.find((t) => t.name === name)!;
const POST = { id: "100_5", message: "Price 4000", comments_count: 3, likes_count: 9, pageId: "100" };

beforeEach(() => {
  for (const f of Object.values(core)) f.mockReset();
  core.fetchPagePost.mockResolvedValue({ ok: true, data: POST });
  core.findConversation.mockResolvedValue({ conv: { participantName: "Ava", messages: [{ id: "m_1", fromUs: false, text: "price?" }, { id: "m_2", fromUs: true, text: "4000" }] }, recipient: "psid1", accountId: "100" });
});

describe("registration", () => {
  it("is in the chat registry and in /mcp, each tool with a description, a permission and labels in three languages", () => {
    const chat = new Set(ALL_TOOLS.map((t) => t.name));
    const mcpNames = new Set(mcpTools.map((t) => t.name));
    expect(MORE_FB_TOOLS.map((t) => t.name).sort()).toEqual(
      ["block_page_user", "delete_facebook_post", "edit_facebook_post", "edit_page_comment", "get_messenger_profile", "get_page_info", "get_page_signals", "like_page_comment", "list_facebook_posts", "post_facebook_geo", "react_to_message", "send_typing_or_seen", "set_messenger_profile", "update_page_info"].sort(),
    );
    for (const t of MORE_FB_TOOLS) {
      expect(chat.has(t.name), `${t.name} in chat`).toBe(true);
      expect(mcpNames.has(t.name), `${t.name} in /mcp`).toBe(true);
      expect(t.description.length).toBeGreaterThan(60);
      for (const lang of ["ckb", "ar", "en"] as const) expect(t.label(lang).length).toBeGreaterThan(0);
    }
    expect(moreFbTools).toHaveLength(MORE_FB_TOOLS.length);
  });

  it("sits in one tool group so it costs nothing until asked for, and only a shop is offered it", () => {
    for (const t of MORE_FB_TOOLS) expect(groupOf(t.name), t.name).toBe("facebook_page");
    expect(TOOL_GROUPS.facebook_page.tools.slice().sort()).toEqual(MORE_FB_TOOLS.map((t) => t.name).sort());
    const shop = new Set(toolsFor(ALL_TOOLS as ChatTool[], "shop", "OWNER").map((t) => t.name));
    const news = new Set(toolsFor(ALL_TOOLS as ChatTool[], "news", "OWNER").map((t) => t.name));
    for (const t of MORE_FB_TOOLS) {
      expect(shop.has(t.name)).toBe(true);
      expect(news.has(t.name)).toBe(false);
    }
  });

  it("never gives /mcp a money tool, and has no broadcast or bulk tool", () => {
    for (const t of MORE_FB_WRITE_TOOLS) expect(t.risk).not.toBe("money");
    expect(MORE_FB_TOOLS.map((t) => t.name).filter((n) => /broadcast|bulk|mass|all/.test(n))).toEqual([]);
  });

  it("gives every /mcp write a request_id and the account argument, and the reads their own arguments", () => {
    for (const t of moreFbTools.filter((x) => w(x.name))) {
      expect(Object.keys(t.inputSchema)).toContain("request_id");
      expect(Object.keys(t.inputSchema)).toContain("facebook_account");
      expect(t.annotations.readOnlyHint).toBe(false);
    }
    for (const t of moreFbTools.filter((x) => !w(x.name))) {
      expect(t.scope).toBe("read");
      expect(t.annotations.readOnlyHint).toBe(true);
    }
    expect(moreFbTools.find((t) => t.name === "delete_facebook_post")!.description).toMatch(/confirm_token/);
  });

  it("marks the irreversible ones with a card risk and the geo post as a post", () => {
    expect(w("delete_facebook_post").risk).toBe("destructive");
    expect(w("edit_facebook_post").risk).toBe("public");
    expect(w("block_page_user").risk).toBe("standing");
    expect(w("post_facebook_geo").countsAsPost).toBe(true);
    expect(w("send_typing_or_seen").risk).toBe("low");
  });
});

describe("edit and delete a post", () => {
  it("shows the old and the new text on the card and edits through the core", async () => {
    const card = await w("edit_facebook_post").card(ctx(), { post: "100_5", text: "Price 5000" });
    expect(card.lines.map((l) => l.value).join("|")).toContain("Price 4000");
    expect(card.lines.map((l) => l.value).join("|")).toContain("Price 5000");
    core.editPagePost.mockResolvedValue({ ok: true, data: true });
    expect(await w("edit_facebook_post").execute(ctx(), { post: "100_5", text: "Price 5000" })).toMatchObject({ ok: true });
    expect(core.editPagePost).toHaveBeenCalledWith("t1", "100_5", "Price 5000");
  });

  it("refuses a post that is not on the Page", async () => {
    core.fetchPagePost.mockResolvedValue({ ok: false, error: "not this Page's post" });
    await expect(w("edit_facebook_post").card(ctx(), { post: "9_9", text: "x" })).rejects.toThrow(/not on the connected Facebook Page/);
  });

  it("passes Facebook's refusal on as the result, not as a crash", async () => {
    core.editPagePost.mockResolvedValue({ ok: false, error: "Facebook only lets Gituas edit posts that Gituas itself published." });
    const res = await w("edit_facebook_post").execute(ctx(), { post: "100_5", text: "x" });
    expect(res).toMatchObject({ ok: false });
    expect(res.text).toMatch(/Gituas itself published/);
  });

  it("over /mcp the delete and the edit wait for the confirm_token of the first call; the chat's card needs none", async () => {
    const tokenOf = (e: unknown): string => /confirm_token "([^"]+)"/.exec((e as Error).message)?.[1] ?? "";
    const first = await w("delete_facebook_post").card(mcp(), { post: "100_5" }).catch((e) => e);
    expect(first.message).toMatch(/confirm_token/);
    await expect(w("edit_facebook_post").card(mcp(), { post: "100_5", text: "x" })).rejects.toThrow(/confirm_token/);
    // confirm true (the old way) and a made-up token do nothing
    await expect(w("delete_facebook_post").card(mcp(), { post: "100_5", confirm: true })).rejects.toThrow(/confirm_token/);
    await expect(w("delete_facebook_post").card(mcp(), { post: "100_5", confirm_token: "9999999999.abc" })).rejects.toThrow(/not valid/);
    // a token for one post does not work for another post or another tool
    await expect(w("delete_facebook_post").card(mcp(), { post: "100_5", confirm_token: tokenOf(first) })).resolves.toMatchObject({ title: expect.any(String) });
    await expect(w("delete_facebook_post").card(mcp(), { post: "9_9", confirm_token: tokenOf(first) })).rejects.toThrow();
    await expect(w("edit_facebook_post").card(mcp(), { post: "100_5", text: "x", confirm_token: tokenOf(first) })).rejects.toThrow(/confirm_token/);
    await expect(w("delete_facebook_post").card(ctx(), { post: "100_5" })).resolves.toMatchObject({ lines: expect.any(Array) });
    core.deletePagePost.mockResolvedValue({ ok: true, data: true });
    expect((await w("delete_facebook_post").execute(ctx(), { post: "100_5" })).ok).toBe(true);
    expect(core.deletePagePost).toHaveBeenCalledWith("t1", "100_5");
  });

  it("the delete card tells the owner what is lost, in each language", async () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const card = await w("delete_facebook_post").card(ctx({ lang }), { post: "100_5" });
      expect(card.title.length).toBeGreaterThan(3);
      expect(card.lines.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("block, like and edit a comment, geo post", () => {
  it("blocks the author of a comment after confirm, and asks for exactly one target", async () => {
    core.commentAuthor.mockResolvedValue({ ok: true, data: { id: "999", name: "Spammer" } });
    await expect(w("block_page_user").card(ctx(), {})).rejects.toThrow(/exactly one/);
    await expect(w("block_page_user").card(ctx(), { comment: "1_2", conversation: "c" })).rejects.toThrow(/exactly one/);
    await expect(w("block_page_user").card(mcp(), { comment: "1_2" })).rejects.toThrow(/confirm_token/);
    const card = await w("block_page_user").card(ctx(), { comment: "1_2" });
    expect(card.lines[0].value).toBe("Spammer");
    core.setPageBlock.mockResolvedValue({ ok: true, data: true });
    expect((await w("block_page_user").execute(ctx(), { comment: "1_2" })).ok).toBe(true);
    expect(core.setPageBlock).toHaveBeenCalledWith("t1", "999", true);
    await w("block_page_user").execute(ctx(), { comment: "1_2", unblock: true });
    expect(core.setPageBlock).toHaveBeenLastCalledWith("t1", "999", false);
  });

  it("blocks the person of a Messenger conversation", async () => {
    core.loadConnections.mockResolvedValue({ META_FACEBOOK: { connected: true }, META_INSTAGRAM: { connected: true } });
    core.loadConversations.mockResolvedValue({ conversations: [{ platform: "FB", id: "c1", participantId: "555", participantName: "Rude" }, { platform: "IG", id: "c1", participantId: "777" }] });
    core.setPageBlock.mockResolvedValue({ ok: true, data: true });
    await w("block_page_user").execute(ctx(), { conversation: "c1" });
    expect(core.setPageBlock).toHaveBeenCalledWith("t1", "555", true);
  });

  it("likes and edits a comment and says Facebook's refusal", async () => {
    core.likePageComment.mockResolvedValue({ ok: true, data: true });
    expect((await w("like_page_comment").execute(ctx(), { comment: "1_2" })).ok).toBe(true);
    core.editPageComment.mockResolvedValue({ ok: false, error: "Facebook only lets the Page edit a comment that the Page itself wrote." });
    const res = await w("edit_page_comment").execute(ctx(), { comment: "1_2", text: "ok" });
    expect(res.ok).toBe(false);
    expect(res.text).toMatch(/Page itself wrote/);
  });

  it("posts for chosen countries only, with the countries on the card", async () => {
    const card = await w("post_facebook_geo").card(ctx(), { text: "Hello Iraq", countries: ["iq", "tr"] });
    expect(card.lines.find((l) => l.value.includes("IQ"))).toBeTruthy();
    await expect(w("post_facebook_geo").card(ctx(), { text: "x", countries: ["IQ"], link: "http://x.co" })).rejects.toThrow(/https/);
    core.publishGeoPost.mockResolvedValue({ ok: true, data: { id: "100_9" } });
    const res = await w("post_facebook_geo").execute(ctx(), { text: "Hello Iraq", countries: ["iq"] });
    expect(res).toMatchObject({ ok: true, data: { posts: [{ platform: "facebook", id: "100_9", countries: ["IQ"] }] } });
    expect(core.publishGeoPost).toHaveBeenCalledWith("t1", { message: "Hello Iraq", link: undefined, countries: ["iq"] });
  });
});

describe("Messenger profile and Page info", () => {
  it("the Get Started button defaults to the standard 'how to order' payload in the person's language, and an off switch removes it", async () => {
    core.saveMessengerProfile.mockResolvedValue({ ok: true, data: {} });
    await w("set_messenger_profile").execute(ctx({ lang: "ckb" }), { get_started: { enabled: true }, greeting: "Hi" });
    expect(core.saveMessengerProfile).toHaveBeenLastCalledWith("t1", { getStarted: "gt:order:ckb", greeting: "Hi", iceBreakers: undefined, persistentMenu: undefined });
    await w("set_messenger_profile").execute(ctx(), { get_started: { enabled: false } });
    expect(core.saveMessengerProfile.mock.calls.at(-1)![1].getStarted).toBe("");
    await expect(w("set_messenger_profile").card(ctx(), {})).rejects.toThrow(/at least one/);
  });

  it("Page info: the card lists only what changes, bad input is refused before a card, and the core gets the fields", async () => {
    await expect(w("update_page_info").card(ctx(), {})).rejects.toThrow(/Nothing to change/);
    await expect(w("update_page_info").card(ctx(), { website: "ftp://x" })).rejects.toThrow(/http/);
    const card = await w("update_page_info").card(ctx(), { phone: "0770", hours: [{ day: "mon", open: "09:00", close: "17:00" }] });
    const labels = card.lines.map((l) => l.label);
    expect(labels).toContain("Phone");
    expect(labels).toContain("Opening hours");
    expect(labels).not.toContain("About");
    core.updatePageInfo.mockResolvedValue({ ok: true, data: { changed: ["phone"] } });
    expect((await w("update_page_info").execute(ctx(), { phone: "0770" })).ok).toBe(true);
    expect(core.updatePageInfo).toHaveBeenCalledWith("t1", { phone: "0770" });
  });
});

describe("typing, seen and reactions", () => {
  it("reacts to the customer's latest message (not the shop's own) and can remove the reaction", async () => {
    core.sendSenderAction.mockResolvedValue({ ok: true });
    expect((await w("react_to_message").execute(ctx(), { platform: "FB", conversation: "c1", reaction: "👍" })).ok).toBe(true);
    expect(core.sendSenderAction).toHaveBeenLastCalledWith("t1", "FB", "psid1", "react", { messageId: "m_1", reaction: "👍" });
    await w("react_to_message").execute(ctx(), { platform: "IG", conversation: "c1", remove: true });
    expect(core.sendSenderAction).toHaveBeenLastCalledWith("t1", "IG", "psid1", "unreact", { messageId: "m_1", reaction: undefined });
  });

  it("says so when the customer has no message, and when the window closed since the card", async () => {
    core.findConversation.mockResolvedValue({ conv: { participantName: "Ava", messages: [{ id: "m_2", fromUs: true, text: "hi" }] }, recipient: "psid1" });
    await expect(w("react_to_message").card(ctx(), { platform: "FB", conversation: "c1" })).rejects.toThrow(/no message/);
    const { ToolRefusal } = await import("@/lib/chat/types");
    core.findConversation.mockRejectedValue(new ToolRefusal("The 24-hour window is closed"));
    const res = await w("react_to_message").execute(ctx(), { platform: "FB", conversation: "c1" });
    expect(res.ok).toBe(false);
  });

  it("maps seen to Meta's mark_seen and passes typing through", async () => {
    core.sendSenderAction.mockResolvedValue({ ok: true });
    await w("send_typing_or_seen").execute(ctx(), { platform: "FB", conversation: "c1", action: "seen" });
    expect(core.sendSenderAction).toHaveBeenLastCalledWith("t1", "FB", "psid1", "mark_seen");
    await w("send_typing_or_seen").execute(ctx(), { platform: "IG", conversation: "c1", action: "typing_on" });
    expect(core.sendSenderAction).toHaveBeenLastCalledWith("t1", "IG", "psid1", "typing_on");
    core.sendSenderAction.mockResolvedValue({ ok: false, error: "IG typing_on 400: nope" });
    expect((await w("send_typing_or_seen").execute(ctx(), { platform: "IG", conversation: "c1", action: "typing_on" })).text).toMatch(/nope/);
  });
});

describe("reads", () => {
  it("lists posts with ids a write tool takes", async () => {
    core.fetchPagePosts.mockResolvedValue({ ok: true, data: [{ id: "100_5", message: "Price 4000", permalink_url: "https://fb/x", created_time: "2026-12-01", comments_count: 1, likes_count: 2 }] });
    const res = await r("list_facebook_posts").run(ctx(), { limit: 3 });
    expect(core.fetchPagePosts).toHaveBeenCalledWith("t1", 3);
    expect((res.data as { posts: { id: string }[] }).posts[0].id).toBe("100_5");
  });

  it("says when no Page is connected", async () => {
    core.fetchPagePosts.mockResolvedValue({ ok: false, error: "Facebook Page not connected (or token expired — reconnect)" });
    await expect(r("list_facebook_posts").run(ctx(), {})).rejects.toThrow(/No Facebook Page is connected/);
  });

  it("reads the Page info and the Messenger profile", async () => {
    core.fetchPageInfo.mockResolvedValue({ ok: true, data: { name: "Shop", about: "Hi", phone: "0770" } });
    expect((await r("get_page_info").run(ctx(), {})).data).toMatchObject({ name: "Shop", phone: "0770" });
    core.loadMessengerProfile.mockResolvedValue({ ok: true, data: { getStarted: "GO", greeting: null, iceBreakers: [], persistentMenu: [] } });
    expect((await r("get_messenger_profile").run(ctx(), {})).data).toMatchObject({ get_started: "GO", greeting: null });
  });

  it("returns the stored signals as untrusted data", async () => {
    core.recentSignals.mockResolvedValue([{ at: "2026-12-07T00:00:00.000Z", signal: { kind: "share", postId: "100_5", shareId: null, fromName: "Ali", link: null, text: "look" } }]);
    const res = await r("get_page_signals").run(ctx(), { days: 7 });
    expect(r("get_page_signals").untrusted).toBe(true);
    expect((res.data as { events: { kind: string }[] }).events[0].kind).toBe("share");
    expect(core.recentSignals).toHaveBeenCalledWith("t1", 7, 25);
  });
});
