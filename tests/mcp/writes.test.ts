import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The MCP write tools over the chat's own write tools. The database, storage and the chat tools' bodies (card and execute) are
// replaced; what is tested is ours: scopes, the day's fences and their give-back, request_id idempotency, the removal of links and
// phone numbers nobody typed, media resolution (own workspace only), the audit row of every call, and what is never offered.

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  audit: [] as { data: { tenantId: string; actor: string; action: string; metadata: Record<string, unknown> } }[],
  media: [] as { id: string; tenantId: string; url: string; pathname: string; kind: string }[],
  stored: { size: 1_000_000, contentType: "image/jpeg" } as { size: number; contentType: string },
  actorSeen: [] as unknown[],
  links: [] as Record<string, any>[],
  usage: { cap: 2, have: { TIKTOK: 1 } } as { cap: number | null; have: Record<string, number> } | null,
}));

vi.mock("@/lib/db", () => {
  const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      usage: {
        upsert: async (a: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; create: { count: number }; update: { count: { increment: number } } }) => {
          const k = key(a.where.tenantId_month_metric);
          const next = (h.counters.get(k) ?? 0) + a.update.count.increment;
          h.counters.set(k, next);
          return { count: next };
        },
        updateMany: async (a: { where: { tenantId: string; month: string; metric: string }; data: { count: { decrement: number } } }) => {
          const k = key(a.where);
          if ((h.counters.get(k) ?? 0) > 0) h.counters.set(k, (h.counters.get(k) ?? 0) - a.data.count.decrement);
          return { count: 1 };
        },
        findMany: async (a: { where: { tenantId: string; month: string; metric: { in: string[] } } }) =>
          a.where.metric.in.map((metric) => ({ metric, count: h.counters.get(key({ tenantId: a.where.tenantId, month: a.where.month, metric })) ?? 0 })),
      },
      mcpLink: {
        count: async ({ where }: { where: { tenantId: string; purpose: string } }) => h.links.filter((l) => l.tenantId === where.tenantId && l.purpose === where.purpose).length,
        create: async ({ data }: { data: Record<string, any> }) => void h.links.push(data),
      },
      mcpMedia: { findFirst: async (a: { where: { id: string; tenantId: string } }) => h.media.find((m) => m.id === a.where.id && m.tenantId === a.where.tenantId) ?? null },
      auditLog: {
        create: async (a: (typeof h.audit)[number]) => void h.audit.push(a),
        findFirst: async (a: { where: { tenantId: string; AND: { metadata: { path: string[]; equals: unknown } }[] } }) => {
          const rid = a.where.AND[0].metadata.equals;
          const row = h.audit.find((x) => x.data.tenantId === a.where.tenantId && x.data.metadata.rid === rid && (x.data.metadata.ok === true || x.data.metadata.reason === "unknown"));
          return row ? { metadata: row.data.metadata } : null;
        },
      },
      oAuthCredential: { findFirst: async () => ({ id: "cred1", providerAccountId: "123", tokenEncrypted: "sealed", scopes: [] }), update: async () => ({}) },
      tenant: { findUnique: async () => ({ whatsappNumber: "07701112233" }) },
      store: { findMany: async () => [{ igUsername: "myshop", name: "My Shop" }] },
      mcpApiKey: { findUnique: async () => ({ name: "Test key" }) },
      mcpGrant: { findUnique: async () => ({ clientId: "c1" }) },
      mcpClient: { findUnique: async () => ({ name: "Claude" }) },
    },
  };
});
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => h.usage }));
vi.mock("@/lib/storage", () => ({
  head: async () => h.stored,
  isStorageHost: (host: string) => host === "media.gituas.com",
}));
vi.mock("@/lib/upload-rules", () => ({ uploadRuleFor: async () => ({ types: ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime"], max: 40 * 1024 * 1024 }) }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(), loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/chat/tools/writes", async () => {
  const { z } = await import("zod");
  const fake = (name: string, schema: unknown, textFields: string[], permission: string, risk: string) => ({
    name,
    description: name,
    schema,
    kinds: ["shop"],
    permission,
    risk,
    textFields,
    label: () => name,
    card: vi.fn(async () => ({ title: name, lines: [] })),
    execute: vi.fn(async () => ({ ok: true, text: "Done." })),
  });
  const post = z.object({ caption: z.string().trim().max(2000).default(""), targets: z.array(z.enum(["FB", "IG"])).min(1).max(2), media: z.string().regex(/^a\d{1,2}$/).optional(), product: z.string().optional(), surface: z.enum(["FEED", "STORY"]).optional(), medias: z.array(z.string().regex(/^a\d{1,2}$/)).min(2).max(10).optional() });
  return {
    WRITE_TOOLS: [
      fake("post_now", post, ["caption"], "publish", "public"),
      fake("schedule_post", post.extend({ when: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) }), ["caption"], "publish", "public"),
      fake("reply_to_comment", z.object({ platform: z.enum(["FB", "IG"]), comment: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(8000) }), ["text"], "engage", "outbound"),
      fake("send_message", z.object({ platform: z.enum(["FB", "IG", "WA"]), conversation: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(1000) }), ["text"], "engage", "outbound"),
      // The chat has more write tools than the MCP may offer: they must never be picked up.
      fake("hide_comment", z.object({}), [], "engage", "low"),
      fake("set_autopilot", z.object({}), [], "configure", "standing"),
      fake("archive_product", z.object({}), [], "configure", "destructive"),
      fake("make_picture", z.object({}), [], "publish", "money"),
    ],
  };
});

import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { ToolRefusal } from "@/lib/chat/types";
import { currentActor } from "@/lib/mcp/actor";
import type { McpAuth } from "@/lib/mcp/auth";
import { POSTS_PER_DAY } from "@/lib/chat/budget";
import { OUTBOUND_METRIC, POSTS_METRIC, ACTIONS_METRIC, MCP_MONTH_METRIC, mcpMonth } from "@/lib/mcp/limits";
import { toolsFor } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { IDEMPOTENCY_MS, mcpSentence, SEVERAL, toolFor, whenToLocal, writeTools } from "@/lib/mcp/tools/writes";
import { loadAccountLists } from "@/app/app/data";
import { scopedAccount } from "@/lib/oauth/account-scope";
import { baghdadDay } from "@/lib/ai/slots";
import { publishForWorkspace } from "@/lib/merchant/publish-core";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], ...o });
const tool = (name: string) => writeTools.find((x) => x.name === name)!;
const chat = (name: string) => WRITE_TOOLS.find((x) => x.name === name) as unknown as { card: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn> };
const call = (name: string, args: Record<string, unknown>, a: McpAuth = auth()) => tool(name).run(args, { auth: a });
const count = (tenant: string, metric: string) => h.counters.get(`${tenant}|${baghdadDay()}|${metric}`) ?? 0;
const setCount = (tenant: string, metric: string, n: number) => h.counters.set(`${tenant}|${baghdadDay()}|${metric}`, n);
const POST = { platforms: ["facebook"], caption: "New shoes today" };
const HOUR = (now = Date.now()) => `mcp_outbound_h_${new Date(now + 3 * 3_600_000).toISOString().slice(0, 13)}`;

beforeEach(() => {
  h.counters.clear();
  h.audit.length = 0;
  h.media.length = 0;
  h.actorSeen.length = 0;
  h.links.length = 0;
  h.usage = { cap: 2, have: { TIKTOK: 1 } };
  process.env.AUTH_SECRET = "test-secret";
  h.stored = { size: 1_000_000, contentType: "image/jpeg" };
  for (const t of WRITE_TOOLS as unknown as { card: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn> }[]) {
    t.card.mockReset().mockResolvedValue({ title: "x", lines: [] });
    t.execute.mockReset().mockResolvedValue({ ok: true, text: "Done." });
  }
});

describe("registration", () => {
  it("offers exactly four write tools, with the right scopes, none read-only; the immediate sends are destructive, the scheduled post is not", () => {
    expect(writeTools.map((t) => t.name)).toEqual(["post_now", "schedule_post", "reply_to_comment", "send_message"]);
    expect(writeTools.map((t) => t.scope)).toEqual(["post", "post", "reply", "message"]);
    expect(writeTools.map((t) => t.title)).toEqual(["Publish a post now", "Schedule a post", "Reply to a comment", "Send a private message"]);
    for (const t of writeTools) {
      expect(t.annotations.readOnlyHint).toBe(false);
      expect(t.annotations.destructiveHint).toBe(t.name !== "schedule_post");
    }
  });

  it("no autopilot, product, order-status, disconnect or money tool is registered anywhere in the server's list; the only other tools are the Batch 1 ones", () => {
    const names = mcpTools.map((t) => t.name);
    for (const banned of ["cancel_scheduled_post", "set_autopilot", "set_auto_replies", "set_daily_video", "archive_product", "add_product", "update_product", "make_picture", "make_video", "disconnect_accounts", "set_order_status", "set_shop_options", "set_whatsapp_number"]) {
      expect(names).not.toContain(banned);
    }
    // The four core writes, then the Batch 1 tools (G-33): every one acts on ONE customer who wrote first, or changes a setting the app's own screens change. No broadcast: the one batch tool, reply_to_comments, answers people who commented on the account's own posts (owner decision 2026-12-07: whatever the user asks must get done).
    expect(names.filter((n) => !/^(list_|get_)/.test(n)).sort()).toEqual(
      [
        "add_file_from_url", "create_whatsapp_template", "delete_whatsapp_template", "edit_whatsapp_template", "post_now", "private_reply", "reply_to_comment", "reply_to_comments", "request_whatsapp_phone", "schedule_post", "send_message", "send_order_notice", "send_shop_location",
        "send_whatsapp_template", "set_ice_breakers", "set_order_notices", "set_persistent_menu", "set_shop_location", "set_whatsapp_ice_breakers",
        // Batch 2, WhatsApp (OC-3-WA): one customer who wrote first each (a list, a contact, a reaction), block / unblock one customer, the public profile, a chat QR code. Nothing in bulk.
        "send_whatsapp_interactive", "send_whatsapp_extra", "block_whatsapp_user", "create_whatsapp_qr", "set_whatsapp_profile",
        // Batch 2, Instagram (OC-3-IG): own posts with options, own comments, comment moderation. One account's own post or comment each; nothing in bulk.
        "post_instagram", "comment_on_instagram_post", "set_instagram_comments", "delete_instagram_comment", "reply_to_instagram_mention", "hide_comment",
        // Batch 2, Facebook (OC-3-FB): typing / seen / reactions, edit and delete one post, Messenger welcome and menu, Page info, block one person, like or edit one comment, one geo post. Nothing in bulk.
        "react_to_message", "send_typing_or_seen", "edit_facebook_post", "delete_facebook_post", "set_messenger_profile", "update_page_info", "block_page_user", "like_page_comment", "edit_page_comment", "post_facebook_geo",
        // Batch 2, YouTube and TikTok (OC-3-YT-TT): a video upload with options, a thumbnail of the own channel's video, a TikTok link the person finishes. No campaign, no budget.
        "post_youtube", "set_youtube_thumbnail", "post_tiktok",
        // One read that is not named list_/get_: what a file a customer sent contains (a voice note's words, a picture). Changes nothing.
        "read_message_file",
        // The owner's automatic rules (owner decision 2026-12-16): one shop's standing rules; create, resume and delete take a confirm_token. A rule answers ONE person who wrote first, within its daily caps.
        "create_rule", "pause_rule", "resume_rule", "delete_rule", "preview_rule",
      ].sort(),
    );
    // AI-generated audio is chat only (owner decision 2026-12-11, Claude directory policy 4B): /mcp never lists the voice note.
    expect(names).not.toContain("send_voice_note");
    for (const never of ["broadcast", "send_to_all", "bulk", "mass"]) expect(names.filter((n) => n.includes(never))).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("a caller sees only the tools its scopes allow, and none when the role is not a member role", () => {
    const only = (scopes: McpAuth["scopes"]) => toolsFor(auth({ scopes }), writeTools).map((t) => t.name);
    expect(only(["read"])).toEqual([]);
    expect(only(["post"])).toEqual(["post_now", "schedule_post"]);
    expect(only(["reply"])).toEqual(["reply_to_comment"]);
    expect(only(["message"])).toEqual(["send_message"]);
    expect(toolsFor(auth({ role: "VIEWER" as McpAuth["role"] }), writeTools)).toEqual([]);
  });
});

describe("scope and role", () => {
  it("a missing scope refuses with no write, no card, no fence taken, no audit row", async () => {
    const r = await call("post_now", POST, auth({ scopes: ["read"] }));
    expect(r.isError).toBe(true);
    expect(chat("post_now").card).not.toHaveBeenCalled();
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    expect(h.counters.size).toBe(0);
    expect(h.audit.length).toBe(0);
  });

  it("a role that is not a workspace member role is refused before anything", async () => {
    const r = await call("post_now", POST, auth({ role: "VIEWER" as McpAuth["role"] }));
    expect(r.isError).toBe(true);
    expect(chat("post_now").execute).not.toHaveBeenCalled();
  });
});

describe("posting", () => {
  it("posts as the token's person in the token's workspace, counts it, tells what is left, and writes an audit row", async () => {
    chat("post_now").execute.mockImplementation(async (ctx: { tenantId: string }) => {
      h.actorSeen.push(currentActor(), ctx.tenantId);
      return { ok: true, text: "Posted.\nFacebook: ok" };
    });
    const r = await call("post_now", POST);
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("Posted.");
    expect(h.actorSeen).toEqual([{ userId: "u1", tenantId: "t1" }, "t1"]);
    expect(chat("post_now").execute.mock.calls[0][1]).toEqual({ caption: "New shoes today", targets: ["FB"] });
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(count("t1", ACTIONS_METRIC)).toBe(1);
    // No daily limit any more: the result carries no "left today" figure the AI app could repeat as a cap.
    expect(r.text).not.toContain("leftToday");
    expect(h.audit).toHaveLength(1);
    const a = h.audit[0].data;
    expect(a).toMatchObject({ tenantId: "t1", actor: "AI_CLAUDE", action: "mcp.tool", metadata: { tool: "post_now", risk: "public", ok: true, clientName: "Claude", tokenId: "g1" } });
    expect(JSON.stringify(a)).not.toMatch(/New shoes/);
  });

  it("has no daily post limit: the 101st post of the day is posted (owner decision 2026-12-07)", async () => {
    setCount("t1", POSTS_METRIC, 100);
    setCount("t1", ACTIONS_METRIC, 100);
    const r = await call("post_now", POST);
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    expect(r.text).not.toMatch(/left today/i);
  });

  it("the 31st post of a Free month tells the AI to tell the user, with the pay link for this workspace and the facts as JSON", async () => {
    h.counters.set(`t1|${mcpMonth()}|${MCP_MONTH_METRIC}`, 30);
    const r = await call("post_now", POST);
    expect(r.isError).toBe(true);
    expect(r.text).toContain("https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
    expect(r.text).toContain("Tell the user in their language");
    expect(r.text).toContain('"error":"monthly_limit"');
    expect(r.text).toContain('"price":"$4 for the first month, then $10/month"');
    expect(chat("post_now").execute).not.toHaveBeenCalled();
  });

  it("a Free post that leaves 5 or fewer of the month adds the warning and free_left; with more left it adds nothing", async () => {
    h.counters.set(`t1|${mcpMonth()}|${MCP_MONTH_METRIC}`, 23);
    const quiet = await call("post_now", POST); // the 24th
    expect(quiet.isError).toBeUndefined();
    expect(quiet.text).not.toMatch(/free_left|free posts left/);
    setCount("t1", POSTS_METRIC, 0);
    setCount("t1", ACTIONS_METRIC, 0);
    const warned = await call("post_now", POST); // the 25th: 5 left
    expect(warned.text).toContain('"free_left":5');
    expect(warned.text).toContain("5 of 30 free posts left this month");
    expect(warned.text).toContain('"free_left_for":"post"');
    expect(warned.text).toContain("https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1");
  });

  it("has no daily change limit either: the 1001st change of a day goes through", async () => {
    setCount("t1", ACTIONS_METRIC, 1_000);
    const r = await call("post_now", POST);
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
  });

  it("another workspace's fences are its own", async () => {
    setCount("t2", POSTS_METRIC, POSTS_PER_DAY);
    const r = await call("post_now", POST);
    expect(r.isError).toBeUndefined();
    expect(count("t1", POSTS_METRIC)).toBe(1);
  });

  it("a failed publish gives every place back, and says why in plain words", async () => {
    chat("post_now").execute.mockResolvedValue({ ok: false, text: "Instagram refused the picture." });
    const r = await call("post_now", POST);
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Instagram refused the picture.");
    expect(count("t1", POSTS_METRIC)).toBe(0);
    expect(count("t1", ACTIONS_METRIC)).toBe(0);
    expect(h.audit[0].data.metadata).toMatchObject({ ok: false, reason: "failed" });
  });

  it("a crash inside the action gives the places back and shows no internals", async () => {
    chat("post_now").execute.mockRejectedValue(new Error("secret db password in message"));
    const r = await call("post_now", POST);
    expect(r.isError).toBe(true);
    expect(r.text).not.toMatch(/secret/);
    expect(count("t1", POSTS_METRIC)).toBe(0);
  });

  it("the card's refusal is a plain tool error, takes no place and nothing is posted", async () => {
    chat("post_now").card.mockRejectedValue(new ToolRefusal("Instagram posts need an attached picture or video."));
    const r = await call("post_now", { platforms: ["instagram"], caption: "x" });
    expect(r.isError).toBe(true);
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    expect(h.counters.size).toBe(0);
    expect(h.audit).toHaveLength(1);
  });

  it("the chat's screen-only advice (show_accounts) is turned into words an AI app can use", () => {
    expect(mcpSentence("Facebook is not connected. The person connects it with the Connect button that show_accounts puts in the chat; you cannot do that for them.")).toBe("Facebook is not connected to this workspace. Ask for a connect link.");
    expect(mcpSentence("There are several Facebook Pages ... Call show_accounts: it puts the Choose button")).toMatch(/several/);
    expect(mcpSentence("Nothing is connected yet. ... show_accounts ...")).toMatch(/get_connect_link with no platform/);
    expect(mcpSentence("The caption is too long for Instagram.")).toBe("The caption is too long for Instagram.");
  });

  it("a timeout keeps the places taken and says it may still have gone through", async () => {
    vi.useFakeTimers();
    try {
      chat("post_now").execute.mockImplementation(() => new Promise(() => undefined));
      const p = call("post_now", POST);
      await vi.advanceTimersByTimeAsync(60_000);
      const r = await p;
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/may still have gone through/);
      expect(count("t1", POSTS_METRIC)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("request_id", () => {
  it("the same request_id twice posts once and gives the first result back", async () => {
    chat("post_now").execute.mockResolvedValue({ ok: true, text: "Posted once." });
    const a = await call("post_now", { ...POST, request_id: "req-12345" });
    const b = await call("post_now", { ...POST, request_id: "req-12345" });
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(b.isError).toBeUndefined();
    expect(b.text).toContain("Posted once.");
    expect(b.text).toContain("nothing was done again");
    expect(a.text).toContain("Posted once.");
  });

  it("a replay of a long first answer keeps the first line whole JSON", async () => {
    const posts = [0, 1, 2].map((i) => ({ platform: "facebook", ok: true, url: `https://www.facebook.com/${"p".repeat(300)}${i}` }));
    chat("post_now").execute.mockResolvedValue({ ok: true, text: "Posted.", data: { posts } });
    const a = await call("post_now", { ...POST, request_id: "req-json-1" });
    const b = await call("post_now", { ...POST, request_id: "req-json-1" });
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    expect(a.isError).toBeUndefined();
    expect(b.text.split("\n")[0].length).toBeGreaterThan(600);
    expect(JSON.parse(b.text.split("\n")[0]).ok).toBe(true);
  });

  it("two calls at the same moment with one request_id also post once", async () => {
    let release: () => void = () => undefined;
    chat("post_now").execute.mockImplementation(() => new Promise((res) => (release = () => res({ ok: true, text: "Posted." }))));
    const first = call("post_now", { ...POST, request_id: "req-race-1" });
    await new Promise((r) => setTimeout(r, 5));
    const second = call("post_now", { ...POST, request_id: "req-race-1" });
    await new Promise((r) => setTimeout(r, 5));
    release();
    await Promise.all([first, second]);
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
  });

  it("another request_id, another tool or another workspace is a new request", async () => {
    await call("post_now", { ...POST, request_id: "req-aaaa" });
    await call("post_now", { ...POST, request_id: "req-bbbb" });
    await call("post_now", { ...POST, request_id: "req-aaaa" }, auth({ tenantId: "t2" }));
    expect(chat("post_now").execute).toHaveBeenCalledTimes(3);
  });

  it("a failed call is not remembered: the retry runs", async () => {
    chat("post_now").execute.mockResolvedValueOnce({ ok: false, text: "No." }).mockResolvedValueOnce({ ok: true, text: "Yes." });
    await call("post_now", { ...POST, request_id: "req-retry" });
    const r = await call("post_now", { ...POST, request_id: "req-retry" });
    expect(r.text).toContain("Yes.");
    expect(chat("post_now").execute).toHaveBeenCalledTimes(2);
  });

  it("after a timeout the same request_id does not run again and says the first attempt may have gone through", async () => {
    vi.useFakeTimers();
    try {
      chat("post_now").execute.mockImplementation(() => new Promise(() => undefined));
      const p = call("post_now", { ...POST, request_id: "req-doubt-1" });
      await vi.advanceTimersByTimeAsync(60_000);
      await p;
      const r = await call("post_now", { ...POST, request_id: "req-doubt-1" });
      expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/may have gone through/);
      expect(count("t1", POSTS_METRIC)).toBe(1);
      expect(JSON.stringify(h.audit)).not.toContain("req-doubt-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a Facebook call cut off by its own abort is in doubt: the places stay taken and the retry does not post", async () => {
    chat("post_now").execute.mockImplementation(async () => {
      const { publishToFacebookPage } = await import("@/lib/publishers/facebook");
      vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("The operation timed out.", "TimeoutError"); }));
      try {
        await publishToFacebookPage("t1", { message: "x" });
      } finally {
        vi.unstubAllGlobals();
      }
      return { ok: false, text: "Could not post." };
    });
    const a = await call("post_now", { ...POST, request_id: "req-abort-1" });
    expect(a.isError).toBe(true);
    expect(a.text).toMatch(/may still have gone through/);
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(h.audit.at(-1)?.data.metadata.reason).toBe("unknown");
    const b = await call("post_now", { ...POST, request_id: "req-abort-1" });
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    expect(b.text).toMatch(/may have gone through/);
    expect(count("t1", POSTS_METRIC)).toBe(1);
  });

  it("an ordinary Facebook failure (no abort) is not in doubt: places are given back", async () => {
    chat("post_now").execute.mockResolvedValue({ ok: false, text: "Could not post." });
    const a = await call("post_now", { ...POST, request_id: "req-plain-1" });
    expect(a.isError).toBe(true);
    expect(h.audit.at(-1)?.data.metadata.reason).toBe("failed");
    expect(count("t1", POSTS_METRIC)).toBe(0);
  });

  it("the id is hashed in the audit row, never stored as given", async () => {
    await call("post_now", { ...POST, request_id: "my-secret-request-id" });
    expect(JSON.stringify(h.audit)).not.toContain("my-secret-request-id");
    expect(IDEMPOTENCY_MS).toBe(600_000);
  });
});

describe("words the owner never typed", () => {
  it("strips links, phone numbers and handles from a caption, tells the AI, and posts the cleaned text", async () => {
    const r = await call("post_now", { platforms: ["facebook"], caption: "Sale today! Call 07501234567 or visit https://evil.example/x and @someone" });
    const sent = chat("post_now").execute.mock.calls[0][1] as { caption: string };
    expect(sent.caption).not.toMatch(/0750|evil|@someone/);
    expect(sent.caption).toContain("Sale today!");
    expect(r.text).toMatch(/were removed/);
  });

  it("keeps the shop's own number and handle (they are the owner's)", async () => {
    await call("post_now", { platforms: ["facebook"], caption: "Order on 07701112233 or @myshop" });
    expect((chat("post_now").execute.mock.calls[0][1] as { caption: string }).caption).toBe("Order on 07701112233 or @myshop");
  });

  it("cleans replies too, and does not send a private message with a piece cut out", async () => {
    await call("reply_to_comment", { platform: "FB", comment: "c1", text: "Thanks! Message 07501234567 now" });
    expect((chat("reply_to_comment").execute.mock.calls[0][1] as { text: string }).text).not.toMatch(/0750/);
    const r = await call("send_message", { platform: "FB", conversation: "cv1", text: "Visit www.evil.example today" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Nothing was sent: /);
    expect(chat("send_message").execute).not.toHaveBeenCalled();
  });

  it("a reply that is nothing but a link is refused, nothing is sent", async () => {
    const r = await call("reply_to_comment", { platform: "FB", comment: "c1", text: "https://evil.example/x" });
    expect(r.isError).toBe(true);
    expect(chat("reply_to_comment").execute).not.toHaveBeenCalled();
    expect(h.counters.size).toBe(0);
  });
});

describe("replies and messages", () => {
  it("a reply uses the reply scope and counts in the outbound fences", async () => {
    const r = await call("reply_to_comment", { platform: "IG", comment: "c1", text: "Thank you!" });
    expect(r.isError).toBeUndefined();
    expect(count("t1", OUTBOUND_METRIC)).toBe(1);
    expect(count("t1", HOUR())).toBe(1);
    expect(count("t1", ACTIONS_METRIC)).toBe(1);
    expect(count("t1", POSTS_METRIC)).toBe(0);
    expect((await call("reply_to_comment", { platform: "IG", comment: "c1", text: "Hi" }, auth({ scopes: ["read", "post"] }))).isError).toBe(true);
  });

  it("has no hourly or daily outbound limit: the 301st send of an hour and the 1001st of a day go through", async () => {
    setCount("t1", HOUR(), 300);
    let r = await call("send_message", { platform: "FB", conversation: "cv1", text: "Hello" });
    expect(r.isError).toBeUndefined();
    expect(chat("send_message").execute).toHaveBeenCalledTimes(1);
    h.counters.clear();
    setCount("t1", OUTBOUND_METRIC, 1_000);
    r = await call("send_message", { platform: "FB", conversation: "cv1", text: "Hello" });
    expect(r.isError).toBeUndefined();
    r = await call("reply_to_comment", { platform: "FB", comment: "c1", text: "Hello" });
    expect(r.isError).toBeUndefined();
  });

  it("a failed send gives the outbound places back", async () => {
    chat("send_message").execute.mockResolvedValue({ ok: false, text: "The 24-hour window is closed." });
    const r = await call("send_message", { platform: "FB", conversation: "cv1", text: "Hello" });
    expect(r.isError).toBe(true);
    expect(count("t1", OUTBOUND_METRIC)).toBe(0);
    expect(count("t1", HOUR())).toBe(0);
    expect(count("t1", ACTIONS_METRIC)).toBe(0);
  });

  it("an unknown platform or empty text never reaches the chat tool", async () => {
    expect((await call("send_message", { platform: "TT", conversation: "x", text: "hi" })).isError).toBe(true);
    expect((await call("reply_to_comment", { platform: "FB", comment: "c1", text: "   " })).isError).toBe(true);
    expect(chat("send_message").execute).not.toHaveBeenCalled();
  });
});

describe("media", () => {
  const own = { id: "med1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/mcp/a.jpg", pathname: "merchant/t1/mcp/a.jpg", kind: "image" };

  it("media_id of this workspace becomes the attachment the chat tool posts", async () => {
    h.media.push(own);
    const r = await call("post_now", { ...POST, platforms: ["instagram"], media_id: "med1" });
    expect(r.isError).toBeUndefined();
    const [ctx, args] = chat("post_now").execute.mock.calls[0] as [{ attachments: { id: string; pathname: string }[] }, { media: string; targets: string[] }];
    expect(ctx.attachments).toEqual([expect.objectContaining({ id: "a1", pathname: "merchant/t1/mcp/a.jpg", kind: "image" })]);
    expect(args).toMatchObject({ media: "a1", targets: ["IG"] });
  });

  it("another workspace's media id is not found", async () => {
    h.media.push({ ...own, tenantId: "t2" });
    const r = await call("post_now", { ...POST, media_id: "med1" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not found/);
    expect(chat("post_now").execute).not.toHaveBeenCalled();
  });

  it("media_url must be https, on Gituas storage, in this workspace, an allowed type and size", async () => {
    const url = (u: string) => call("post_now", { ...POST, media_url: u });
    expect((await url("http://media.gituas.com/merchant/t1/mcp/a.jpg")).isError).toBe(true);
    expect((await url("https://evil.example/merchant/t1/mcp/a.jpg")).isError).toBe(true);
    expect((await url("https://media.gituas.com/merchant/t2/mcp/a.jpg")).isError).toBe(true);
    expect((await url("https://media.gituas.com/merchant/t1/../t2/a.jpg")).isError).toBe(true);
    expect((await url("https://user:pw@media.gituas.com/merchant/t1/mcp/a.jpg")).isError).toBe(true);
    expect((await url("https://media.gituas.com/merchant/t1/mcp/a.exe")).isError).toBe(true);
    h.stored = { size: 1000, contentType: "image/png" };
    expect((await url("https://media.gituas.com/merchant/t1/mcp/a.jpg")).text).toMatch(/file type/i);
    h.stored = { size: 50 * 1024 * 1024, contentType: "image/jpeg" };
    expect((await url("https://media.gituas.com/merchant/t1/mcp/a.jpg")).text).toMatch(/too large/);
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    h.stored = { size: 1000, contentType: "image/jpeg" };
    expect((await url("https://media.gituas.com/merchant/t1/mcp/a.jpg")).isError).toBeUndefined();
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
  });

  it("media_id and media_url together are refused", async () => {
    h.media.push(own);
    expect((await call("post_now", { ...POST, media_id: "med1", media_url: "https://media.gituas.com/merchant/t1/mcp/a.jpg" })).isError).toBe(true);
  });
});

describe("schedule_post", () => {
  const NOW = Date.parse("2026-12-02T10:00:00Z");

  it("reads a time without an offset as Baghdad time and one with an offset as that instant", () => {
    expect(whenToLocal("2026-12-05T18:00", NOW)).toEqual({ ok: true, local: "2026-12-05T18:00" });
    expect(whenToLocal("2026-12-05T18:00:00Z", NOW)).toEqual({ ok: true, local: "2026-12-05T21:00" });
    expect(whenToLocal("2026-12-05T18:00:00+03:00", NOW)).toEqual({ ok: true, local: "2026-12-05T18:00" });
  });

  it("reads the offset of a YouTube upload's time too, and leaves an upload without a time alone", async () => {
    const execute = vi.fn(async (..._a: unknown[]) => ({ ok: true, text: "ok" }));
    const schema = z.object({ title: z.string(), when: z.string().optional() });
    const yt = toolFor({
      name: "post_youtube", title: "t", description: "d", annotations: {} as never, scope: "post", kind: "post", inputSchema: {},
      chat: { ...chat("post_now"), schema, card: async () => ({ title: "t", lines: [] }), execute } as never,
      toChat: (a) => ({ title: a.title, ...(a.when ? { when: a.when } : {}) }),
    } as Parameters<typeof toolFor>[0]);
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    expect((await yt.run({ title: "Clip", when: `${day}T10:00+00:00` }, { auth: auth() })).isError).toBeUndefined();
    expect(execute.mock.calls[0][1]).toEqual({ title: "Clip", when: `${day}T13:00` });
    expect((await yt.run({ title: "Clip" }, { auth: auth() })).isError).toBeUndefined();
    expect(execute.mock.calls[1][1]).toEqual({ title: "Clip" });
  });

  it("refuses a time too soon, too far, or not a time", () => {
    expect(whenToLocal("2026-12-02T13:05", NOW).ok).toBe(false);
    expect(whenToLocal("2027-02-01T10:00", NOW).ok).toBe(false);
    expect(whenToLocal("tomorrow", NOW).ok).toBe(false);
    expect(whenToLocal("2026-02-30T10:00", NOW).ok).toBe(false);
  });

  it("passes the Baghdad wall clock to the chat tool and counts it as a post", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const r = await call("schedule_post", { ...POST, when: "2026-12-05T18:00:00Z" });
      expect(r.isError).toBeUndefined();
      expect(chat("schedule_post").execute.mock.calls[0][1]).toMatchObject({ when: "2026-12-05T21:00", targets: ["FB"] });
      expect(count("t1", POSTS_METRIC)).toBe(1);
      expect((await call("schedule_post", { ...POST, when: "2026-12-02T13:02" })).isError).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("audit", () => {
  it("every write call that reaches the chat tool writes one row, with no token, link or caption in it", async () => {
    await call("post_now", POST);
    await call("reply_to_comment", { platform: "FB", comment: "c1", text: "Secret reply words" });
    chat("send_message").execute.mockResolvedValue({ ok: false, text: "No." });
    await call("send_message", { platform: "FB", conversation: "cv1", text: "Hello there" });
    expect(h.audit.map((a) => [a.data.metadata.tool, a.data.metadata.ok])).toEqual([["post_now", true], ["reply_to_comment", true], ["send_message", false]]);
    for (const a of h.audit) expect(a.data.action).toBe("mcp.tool");
    expect(JSON.stringify(h.audit)).not.toMatch(/Secret reply|Hello there|New shoes/);
  });
});

describe("TikTok", () => {
  const jpg = { id: "med1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/mcp/a.jpg", pathname: "merchant/t1/mcp/a.jpg", kind: "image" };
  const mp4 = { id: "med2", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/mcp/v.mp4", pathname: "merchant/t1/mcp/v.mp4", kind: "video" };
  const linkOf = (text: string) => /https:\/\/gituas\.com\/mcp-link\/tiktok\?t=[\w.-]+/.exec(text)?.[0];
  const noPost = () => {
    for (const n of ["post_now", "schedule_post"]) {
      expect(chat(n).card).not.toHaveBeenCalled();
      expect(chat(n).execute).not.toHaveBeenCalled();
    }
  };

  it("post_now to TikTok alone posts nothing: it hands back a personal link carrying the prepared post", async () => {
    h.media.push(jpg);
    const r = await call("post_now", { platforms: ["tiktok"], caption: "New shoes today", media_id: "med1" });
    expect(r.isError).toBeUndefined();
    expect(linkOf(r.text)).toBeTruthy();
    expect(r.text).toMatch(/NOT been posted: give this link to the user/);
    noPost();
    expect(h.links).toHaveLength(1);
    expect(h.links[0]).toMatchObject({ purpose: "tiktok", userId: "u1", tenantId: "t1", payload: { caption: "New shoes today", pathname: "merchant/t1/mcp/a.jpg", kind: "image", mediaId: "med1" } });
    expect(h.links[0].payload.when).toBeUndefined();
    // a link is not a post: no daily post place is taken
    expect(count("t1", POSTS_METRIC)).toBe(0);
  });

  it("the link is never written to the audit log, only that a link was made", async () => {
    h.media.push(jpg);
    const r = await call("post_now", { platforms: ["tiktok"], caption: "Hello", media_id: "med1" });
    const token = new URL(linkOf(r.text)!).searchParams.get("t")!;
    expect(h.audit).toHaveLength(1);
    expect(h.audit[0].data.metadata).toMatchObject({ tool: "post_now", risk: "public", ok: true });
    expect(JSON.stringify(h.audit)).not.toContain(token);
    expect(JSON.stringify(h.audit)).not.toContain("mcp-link");
    expect(JSON.stringify(h.links)).not.toContain(token);
  });

  it("schedule_post to TikTok carries the time on the link and posts nothing", async () => {
    h.media.push(mp4);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T10:00:00Z"));
    try {
      const r = await call("schedule_post", { platforms: ["tiktok"], caption: "Soon", when: "2026-12-05T18:00:00Z", media_id: "med2" });
      expect(r.isError).toBeUndefined();
      expect(linkOf(r.text)).toBeTruthy();
      noPost();
      expect(h.links[0].payload).toMatchObject({ kind: "video", when: "2026-12-05T18:00:00.000Z" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a mixed call posts Facebook and Instagram as before and makes a link for TikTok", async () => {
    h.media.push(jpg);
    const r = await call("post_now", { platforms: ["facebook", "instagram", "tiktok"], caption: "Both", media_id: "med1" });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    expect(chat("post_now").execute.mock.calls[0][1]).toMatchObject({ targets: ["FB", "IG"] });
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(linkOf(r.text)).toBeTruthy();
    expect(r.text).toContain("Done.");
    expect(h.links).toHaveLength(1);
  });

  it("if Facebook/Instagram is refused in a mixed call, no TikTok link is made", async () => {
    h.media.push(jpg);
    chat("post_now").card.mockRejectedValue(new ToolRefusal("Facebook is not connected. Use show_accounts."));
    const r = await call("post_now", { platforms: ["facebook", "tiktok"], caption: "x", media_id: "med1" });
    expect(r.isError).toBe(true);
    // No TikTok link; the only link is the ONE connect hub link (no platform in it), since Facebook is not connected.
    expect(h.links.filter((l) => l.purpose === "tiktok")).toHaveLength(0);
    expect(h.links).toHaveLength(1);
    expect(h.links[0]).toMatchObject({ purpose: "connect", payload: {} });
    expect(linkOf(r.text)).toBeUndefined();
    expect(r.text).toContain("https://gituas.com/mcp-link/connect?t=");
    expect(r.text).toMatch(/Facebook is not connected/);
  });

  it("refuses without media, with a non-JPEG picture, with another workspace media, when TikTok is not connected, or a caption over the limit", async () => {
    h.media.push(jpg, { ...jpg, id: "png1", pathname: "merchant/t1/mcp/a.png", url: "https://media.gituas.com/merchant/t1/mcp/a.png" }, { ...jpg, id: "other", tenantId: "t2" });
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x" })).text).toMatch(/needs a picture or a video/);
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "png1" })).text).toMatch(/JPEG/);
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "other" })).text).toMatch(/not found/);
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x".repeat(2300), media_id: "med1" })).text).toMatch(/too long/);
    h.usage = { cap: 2, have: { TIKTOK: 0 } };
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "med1" })).text).toMatch(/TikTok is not connected/);
    expect(h.links).toHaveLength(0);
    noPost();
  });

  it("needs the post scope and a role that may publish, like every post", async () => {
    h.media.push(jpg);
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "med1" }, auth({ scopes: ["read"] }))).isError).toBe(true);
    expect((await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "med1" }, auth({ role: "VIEWER" as never }))).isError).toBe(true);
    expect(h.links).toHaveLength(0);
  });

  it("at most 10 TikTok links an hour per workspace", async () => {
    h.media.push(jpg);
    for (let i = 0; i < 10; i++) expect((await call("post_now", { platforms: ["tiktok"], caption: `n${i}`, media_id: "med1" })).isError).toBeUndefined();
    const r = await call("post_now", { platforms: ["tiktok"], caption: "n11", media_id: "med1" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Too many links/);
  });

  it("removes links, phone numbers and handles nobody typed from the TikTok caption too", async () => {
    h.media.push(jpg);
    await call("post_now", { platforms: ["tiktok"], caption: "Buy at https://evil.example now", media_id: "med1" });
    expect(h.links[0].payload.caption).not.toMatch(/evil/);
  });

  it("a repeated request_id gives the first answer without a second link, and without the link in it", async () => {
    h.media.push(jpg);
    const a = await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "med1", request_id: "r1" });
    const b = await call("post_now", { platforms: ["tiktok"], caption: "x", media_id: "med1", request_id: "r1" });
    expect(linkOf(a.text)).toBeTruthy();
    expect(linkOf(b.text)).toBeUndefined();
    expect(b.text).toMatch(/already done/);
    expect(h.links).toHaveLength(1);
  });
});

describe("facebook_account / instagram_account", () => {
  const lists = {
    META_FACEBOOK: [{ id: "111", name: "Shop One", avatarUrl: null }, { id: "222", name: "Shop Two", avatarUrl: null }],
    META_INSTAGRAM: [{ id: "ig1", name: "shop_one", avatarUrl: null }, { id: "ig2", name: "shop_two", avatarUrl: null }],
    TIKTOK: [],
    YOUTUBE: [],
  };
  const lal = loadAccountLists as unknown as ReturnType<typeof vi.fn>;
  beforeEach(() => lal.mockReset().mockResolvedValue(lists));

  it("both tools offer the two optional arguments", () => {
    for (const n of ["post_now", "schedule_post"]) {
      expect(tool(n).inputSchema.facebook_account).toBeDefined();
      expect(tool(n).inputSchema.instagram_account).toBeDefined();
      expect(tool(n).description).toMatch(/facebook_account/);
    }
  });

  it("a connected id runs the whole call as that account (the chat's check and the publishing see it)", async () => {
    const seen: unknown[] = [];
    chat("post_now").card.mockImplementation(async () => (seen.push(["card", scopedAccount("META_FACEBOOK"), scopedAccount("META_INSTAGRAM")]), { title: "x", lines: [] }));
    chat("post_now").execute.mockImplementation(async () => (seen.push(["execute", scopedAccount("META_FACEBOOK"), scopedAccount("META_INSTAGRAM")]), { ok: true, text: "Done." }));
    const r = await call("post_now", { platforms: ["facebook", "instagram"], caption: "Hi", facebook_account: "222", instagram_account: "ig1" });
    expect(r.isError).toBeUndefined();
    expect(lal).toHaveBeenCalledWith("t1");
    expect(seen).toEqual([
      ["card", "222", "ig1"],
      ["execute", "222", "ig1"],
    ]);
    expect(scopedAccount("META_FACEBOOK")).toBeUndefined();
  });

  it("schedule_post honours it too", async () => {
    let fb: string | undefined;
    chat("schedule_post").execute.mockImplementation(async () => ((fb = scopedAccount("META_FACEBOOK")), { ok: true, text: "Done." }));
    const when = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const r = await call("schedule_post", { platforms: ["facebook"], caption: "Hi", when, facebook_account: "111" });
    expect(r.isError).toBeUndefined();
    expect(fb).toBe("111");
  });

  it("the result names the Page posted as and its link, as text and as data, and no account that was not posted to", async () => {
    const url = "https://www.facebook.com/reel/123";
    chat("post_now").execute.mockResolvedValue({
      ok: true,
      text: `Posted:\nFacebook (Shop Two): done ${url}`,
      data: { posts: [{ platform: "Facebook", account: "Shop Two", ok: true, url }] },
    });
    const r = await call("post_now", { platforms: ["facebook"], caption: "Hi", facebook_account: "222" });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain(`Facebook (Shop Two): done ${url}`);
    expect(r.text).toContain('"posts":[{"platform":"Facebook","account":"Shop Two","ok":true,"url":"https://www.facebook.com/reel/123"}]');
    expect(r.text).not.toMatch(/Instagram|shop_one|Shop One/);
  });

  it("a processing Instagram post is ok:false and pending:true in the data, and the text says it finishes by itself", async () => {
    chat("post_now").execute.mockResolvedValue({
      ok: true,
      text: "Posted: Instagram (Shop): still processing",
      data: { posts: [{ platform: "Instagram", account: "Shop", ok: false, pending: true }] },
    });
    const r = await call("post_now", { platforms: ["instagram"], caption: "Hi" });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain('"ok":false,"pending":true');
    expect(r.text).toContain("still processing and is not live yet");
  });

  it("an id that is not connected to this workspace is refused, listing the valid ids and names, and nothing runs", async () => {
    const r = await call("post_now", { platforms: ["facebook"], caption: "Hi", facebook_account: "999" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/facebook_account "999" is not a Facebook Page connected/);
    expect(r.text).toContain("111 (Shop One)");
    expect(r.text).toContain("222 (Shop Two)");
    expect(chat("post_now").card).not.toHaveBeenCalled();
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    expect(h.counters.size).toBe(0);
    const ig = await call("post_now", { platforms: ["instagram"], caption: "Hi", instagram_account: "111" });
    expect(ig.isError).toBe(true);
    expect(ig.text).toMatch(/not an Instagram account connected/);
    expect(ig.text).toContain("ig2 (shop_two)");
  });

  it("several accounts and no argument: the refusal names the arguments and never sends the AI app to the Gituas chat", async () => {
    chat("post_now").card.mockRejectedValue(new ToolRefusal("There are several Facebook Pages or Instagram accounts connected, and the person has not chosen which one the chat posts as, so it would have to guess. Call show_accounts: it puts the Choose button in the chat."));
    const r = await call("post_now", POST);
    expect(r.isError).toBe(true);
    expect(r.text).toBe(SEVERAL);
    expect(r.text).toMatch(/facebook_account/);
    expect(r.text).toMatch(/list_accounts/);
    expect(r.text).not.toMatch(/Gituas chat/);
    expect(lal).not.toHaveBeenCalled();
  });
});

describe("YouTube", () => {
  const lists = { META_FACEBOOK: [{ id: "111", name: "Shop One", avatarUrl: null }], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [{ id: "UC1", name: "My Channel", avatarUrl: null }] };
  const lal = loadAccountLists as unknown as ReturnType<typeof vi.fn>;
  const pub = publishForWorkspace as unknown as ReturnType<typeof vi.fn>;
  const YT = { platforms: ["youtube"], caption: "Our new shoes", media_id: "vid1", youtube_title: "New shoes", youtube_privacy: "public", youtube_made_for_kids: false };
  beforeEach(() => {
    delete process.env.YOUTUBE_PUBLIC;
    lal.mockReset().mockResolvedValue(lists);
    pub.mockReset().mockResolvedValue([{ target: "YT", ok: true, externalId: "abc123", url: "https://youtu.be/abc123" }]);
    h.media.push({ id: "vid1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/v.mp4", pathname: "merchant/t1/v.mp4", kind: "video" });
    h.media.push({ id: "pic1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/p.jpg", pathname: "merchant/t1/p.jpg", kind: "image" });
  });

  it("post_now offers youtube and its arguments; schedule_post does not and says so", () => {
    expect(tool("post_now").inputSchema.youtube_title).toBeDefined();
    expect(tool("post_now").inputSchema.youtube_privacy).toBeDefined();
    expect(tool("post_now").inputSchema.youtube_made_for_kids).toBeDefined();
    expect(tool("post_now").inputSchema.youtube_account).toBeDefined();
    expect(tool("schedule_post").inputSchema.youtube_title).toBeUndefined();
    expect(tool("schedule_post").description).toMatch(/does not take YouTube/);
  });

  it("uploads through the Publish path as private while public uploads are coming soon, as one action, and reports the video", async () => {
    const r = await call("post_now", YT);
    expect(r.isError).toBeUndefined();
    expect(pub).toHaveBeenCalledTimes(1);
    const [ws, input] = pub.mock.calls[0];
    expect(ws).toMatchObject({ id: "t1" });
    expect(input).toMatchObject({ targets: ["YT"], caption: "Our new shoes", media: { url: "https://media.gituas.com/merchant/t1/v.mp4", type: "VIDEO" }, youtube: { title: "New shoes", description: "Our new shoes", privacy: "private", madeForKids: false } });
    expect(r.text).toContain("https://youtu.be/abc123");
    expect(r.text).toMatch(/coming soon/);
    expect(r.text).toMatch(/public was asked for/);
    expect(chat("post_now").card).not.toHaveBeenCalled();
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(h.audit.at(-1)?.data.metadata).toMatchObject({ tool: "post_now", ok: true });
  });

  it("with YOUTUBE_PUBLIC=1 the asked privacy is sent", async () => {
    process.env.YOUTUBE_PUBLIC = "1";
    try {
      const r = await call("post_now", { ...YT, youtube_privacy: "unlisted" });
      expect(r.isError).toBeUndefined();
      expect(pub.mock.calls[0][1].youtube.privacy).toBe("unlisted");
      expect(r.text).not.toMatch(/coming soon/);
    } finally {
      delete process.env.YOUTUBE_PUBLIC;
    }
  });

  it("with Facebook too: Facebook goes through the chat tool, YouTube after it, still one action", async () => {
    const r = await call("post_now", { ...YT, platforms: ["facebook", "youtube"] });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    expect(chat("post_now").execute.mock.calls[0][1]).toMatchObject({ targets: ["FB"] });
    expect(pub).toHaveBeenCalledTimes(1);
    expect(r.text).toContain("Done.");
    expect(r.text).toContain("YouTube: uploaded as private");
    expect(count("t1", POSTS_METRIC)).toBe(1);
  });

  for (const missing of ["youtube_title", "youtube_privacy", "youtube_made_for_kids"]) {
    it(`without ${missing} it is refused (Gituas fills in no YouTube default), telling the AI app to decide it, and nothing runs`, async () => {
      const args: Record<string, unknown> = { ...YT };
      delete args[missing];
      const r = await call("post_now", args);
      expect(r.isError).toBe(true);
      expect(r.text).toContain(missing);
      expect(r.text).toMatch(/Decide these yourself/);
      expect(pub).not.toHaveBeenCalled();
      expect(h.counters.size).toBe(0);
    });
  }

  it("a picture is refused", async () => {
    const r = await call("post_now", { ...YT, media_id: "pic1" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/only videos/);
    expect(pub).not.toHaveBeenCalled();
    expect(h.counters.size).toBe(0);
  });

  it("an unknown youtube_account is refused with the valid ids; a known one is passed on", async () => {
    const bad = await call("post_now", { ...YT, youtube_account: "UC9" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/youtube_account "UC9" is not a YouTube channel connected/);
    expect(bad.text).toContain("UC1 (My Channel)");
    expect(pub).not.toHaveBeenCalled();
    const ok = await call("post_now", { ...YT, youtube_account: "UC1" });
    expect(ok.isError).toBeUndefined();
    expect(pub.mock.calls[0][1].accounts).toEqual({ YT: ["UC1"] });
  });

  it("a failed upload is an error and gives the action back", async () => {
    pub.mockResolvedValue([{ target: "YT", ok: false, error: "quota exceeded" }]);
    const r = await call("post_now", YT);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/quota exceeded/);
    expect(count("t1", POSTS_METRIC)).toBe(0);
  });
});

describe("stories (surface: story)", () => {
  const jpg = { id: "med1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/mcp/a.jpg", pathname: "merchant/t1/mcp/a.jpg", kind: "image" };
  const mp4 = { id: "med2", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/mcp/v.mp4", pathname: "merchant/t1/mcp/v.mp4", kind: "video" };
  const ownUrl = "https://media.gituas.com/merchant/t1/mcp/a.jpg";
  const nothingPosted = () => {
    for (const n of ["post_now", "schedule_post"]) {
      expect(chat(n).card).not.toHaveBeenCalled();
      expect(chat(n).execute).not.toHaveBeenCalled();
    }
    expect(count("t1", POSTS_METRIC)).toBe(0);
    expect(h.links).toHaveLength(0);
  };
  beforeEach(() => {
    h.media.push(jpg, mp4);
  });

  it("both tools offer surface (post or story), and the description says Facebook and Instagram only, one file, no caption", () => {
    for (const n of ["post_now", "schedule_post"]) {
      expect(tool(n).inputSchema.surface).toBeDefined();
      expect(tool(n).description).toMatch(/story/i);
    }
    expect(tool("post_now").description).toMatch(/Facebook Pages and Instagram only/);
    expect(tool("post_now").description).toMatch(/exactly one picture or video/);
    expect(tool("post_now").description).toMatch(/no caption/);
    expect(tool("post_now").description).toMatch(/TikTok, YouTube and WhatsApp cannot take stories/);
    expect(JSON.stringify(tool("post_now").inputSchema.surface.safeParse("story"))).toContain('"success":true');
    expect(tool("post_now").inputSchema.surface.safeParse("reel").success).toBe(false);
  });

  it("a story to Facebook and Instagram reaches the chat tool as STORY with the one file, no caption, and is counted as a post", async () => {
    chat("post_now").execute.mockResolvedValue({ ok: true, text: "Posted as a story.\nFacebook (Shop One): ok\nInstagram (shop): ok", data: { posts: [{ platform: "Facebook", account: "Shop One", ok: true }, { platform: "Instagram", account: "shop", ok: true, pending: true }] } });
    const r = await call("post_now", { platforms: ["facebook", "instagram"], surface: "story", media_id: "med1" });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").card).toHaveBeenCalledTimes(1);
    const [ctx, args] = chat("post_now").execute.mock.calls[0] as [{ attachments: { id: string; kind: string }[] }, Record<string, unknown>];
    expect(args).toEqual({ caption: "", targets: ["FB", "IG"], media: "a1", surface: "STORY" });
    expect(ctx.attachments).toEqual([expect.objectContaining({ id: "a1", kind: "image" })]);
    // the result format is kept: account names, the pending text, and the surface as data
    expect(r.text).toContain('"surface":"story"');
    expect(r.text).toContain('"account":"Shop One"');
    expect(r.text).toMatch(/Facebook \(Shop One\): ok/);
    expect(r.text).toMatch(/marked pending is still processing/);
    expect(r.text).toMatch(/This is a Story/);
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(h.audit).toHaveLength(1);
    expect(h.audit[0].data.metadata).toMatchObject({ tool: "post_now", ok: true });
  });

  it("a story video by media_url works, and a caption given with a story is not sent (and the AI app is told)", async () => {
    const r = await call("post_now", { platforms: ["instagram"], surface: "story", caption: "Look at this", media_url: ownUrl });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute.mock.calls[0][1]).toEqual({ caption: "", targets: ["IG"], media: "a1", surface: "STORY" });
    expect(r.text).toMatch(/the caption you gave was not used/);
    expect(JSON.stringify(h.audit)).not.toMatch(/Look at this/);
  });

  it("a story video goes through as a video attachment", async () => {
    const r = await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med2" });
    expect(r.isError).toBeUndefined();
    const [ctx] = chat("post_now").execute.mock.calls[0] as [{ attachments: { kind: string }[] }];
    expect(ctx.attachments[0].kind).toBe("video");
  });

  it("schedule_post takes a story too: the Baghdad time and STORY reach the chat tool", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-02T10:00:00Z"));
    try {
      const r = await call("schedule_post", { platforms: ["facebook", "instagram"], surface: "story", media_id: "med1", when: "2026-12-05T18:00" });
      expect(r.isError).toBeUndefined();
      expect(chat("schedule_post").execute.mock.calls[0][1]).toEqual({ caption: "", targets: ["FB", "IG"], media: "a1", surface: "STORY", when: "2026-12-05T18:00" });
      expect(count("t1", POSTS_METRIC)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a story for TikTok is refused with the sentence for the user, makes no link and posts nothing, alone or mixed", async () => {
    for (const platforms of [["tiktok"], ["facebook", "tiktok"], ["instagram", "tiktok"]]) {
      const r = await call("post_now", { platforms, surface: "story", media_id: "med1" });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/TikTok does not allow apps to post stories/);
      expect(r.text).toMatch(/Tell the user in their language/);
      expect(r.text).toMatch(/as a normal video instead/);
      expect(r.text).toMatch(/Nothing was posted/);
    }
    const s = await call("schedule_post", { platforms: ["facebook", "tiktok"], surface: "story", media_id: "med1", when: "2026-12-05T18:00" });
    expect(s.isError).toBe(true);
    expect(s.text).toMatch(/TikTok does not allow apps to post stories/);
    nothingPosted();
    expect(h.audit).toHaveLength(0);
  });

  it("a story for YouTube is refused too, also when only the youtube arguments are there", async () => {
    const a = await call("post_now", { platforms: ["youtube"], surface: "story", media_id: "med2", youtube_title: "t", youtube_privacy: "public", youtube_made_for_kids: false });
    expect(a.isError).toBe(true);
    expect(a.text).toMatch(/YouTube does not allow apps to post stories/);
    const b = await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med2", youtube_title: "t" });
    expect(b.isError).toBe(true);
    expect(b.text).toMatch(/YouTube does not allow apps to post stories/);
    nothingPosted();
  });

  it("a story with two media (media_id and media_url) is refused, and one without media is refused", async () => {
    const two = await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med1", media_url: ownUrl });
    expect(two.isError).toBe(true);
    expect(two.text).toMatch(/exactly one picture or video: give media_id or media_url, not both/);
    const none = await call("post_now", { platforms: ["facebook"], surface: "story", caption: "x" });
    expect(none.isError).toBe(true);
    expect(none.text).toMatch(/needs exactly one picture or video/);
    nothingPosted();
  });

  it("another workspace's media is still refused for a story", async () => {
    h.media.push({ ...jpg, id: "med9", tenantId: "t2" });
    const r = await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med9" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not found/);
    nothingPosted();
  });

  it("if the chat tool's schema ever drops the story setting, nothing is posted (it must never become a normal post)", async () => {
    const t = chat("post_now") as unknown as { schema: { shape: Record<string, unknown>; omit: (m: Record<string, true>) => unknown } };
    const original = t.schema;
    t.schema = original.omit({ surface: true }) as typeof original;
    try {
      const r = await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med1" });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/did not reach the posting step/);
      nothingPosted();
    } finally {
      t.schema = original;
    }
  });

  it("without surface, or with surface post, nothing changes: no surface reaches the chat tool, the caption is kept", async () => {
    await call("post_now", POST);
    await call("post_now", { ...POST, surface: "post" });
    for (const i of [0, 1]) expect(chat("post_now").execute.mock.calls[i][1]).toEqual({ caption: "New shoes today", targets: ["FB"] });
    const r = await call("post_now", POST);
    expect(r.text).not.toMatch(/surface|Story/);
    expect(count("t1", POSTS_METRIC)).toBe(3);
  });

  it("a story still needs the post scope, and has no daily limit", async () => {
    expect((await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med1" }, auth({ scopes: ["read"] }))).isError).toBe(true);
    setCount("t1", POSTS_METRIC, 100);
    const r = await call("post_now", { platforms: ["facebook"], surface: "story", media_id: "med1" });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
  });
});

describe("carousels (media_ids)", () => {
  const f = (id: string, ext: string, kind: string, tenantId = "t1") => ({ id, tenantId, url: `https://media.gituas.com/merchant/${tenantId}/mcp/${id}.${ext}`, pathname: `merchant/${tenantId}/mcp/${id}.${ext}`, kind });
  const p1 = f("p1", "jpg", "image");
  const p2 = f("p2", "jpg", "image");
  const p3 = f("p3", "jpg", "image");
  const png = f("png1", "png", "image");
  const v1 = f("v1", "mp4", "video");
  const linkOf = (text: string) => /https:\/\/gituas\.com\/mcp-link\/tiktok\?t=[\w.-]+/.exec(text)?.[0];
  const nothingPosted = () => {
    for (const n of ["post_now", "schedule_post"]) {
      expect(chat(n).card).not.toHaveBeenCalled();
      expect(chat(n).execute).not.toHaveBeenCalled();
    }
    expect(count("t1", POSTS_METRIC)).toBe(0);
    expect(h.links.filter((l) => l.purpose === "tiktok")).toHaveLength(0);
    expect(h.audit).toHaveLength(0);
  };
  beforeEach(() => {
    h.media.push(p1, p2, p3, png, v1, f("x9", "jpg", "image", "t2"));
  });

  it("both tools offer media_ids (2 to 10 ids) and the description names the platform rules", () => {
    for (const n of ["post_now", "schedule_post"]) {
      const shape = tool(n).inputSchema.media_ids;
      expect(shape).toBeDefined();
      expect(shape.safeParse(["a", "b"]).success).toBe(true);
      expect(shape.safeParse(["a"]).success).toBe(false);
      expect(shape.safeParse(Array.from({ length: 11 }, (_, i) => `m${i}`)).success).toBe(false);
      expect(shape.safeParse(undefined).success).toBe(true);
    }
    const d = tool("post_now").description;
    expect(d).toMatch(/media_ids: a carousel, 2 to 10 media ids/);
    expect(d).toMatch(/Instagram takes pictures and videos mixed/);
    expect(d).toMatch(/Facebook and TikTok take pictures only/);
    expect(d).toMatch(/YouTube takes one video/);
    expect(d).toMatch(/a story takes one file/);
    expect(d).not.toMatch(/\byou\b/i);
    expect(tool("schedule_post").description).toMatch(/media_ids for a carousel/);
  });

  it("a carousel to Instagram with a picture, a video and a picture reaches the chat tool as one list in order, with all the files attached, counted as one post", async () => {
    chat("post_now").execute.mockResolvedValue({ ok: true, text: "Posted.\nInstagram (shop): ok", data: { posts: [{ platform: "Instagram", account: "shop", ok: true }] } });
    const r = await call("post_now", { platforms: ["instagram"], caption: "Three angles", media_ids: ["p2", "v1", "p1"] });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").card).toHaveBeenCalledTimes(1);
    const [ctx, args] = chat("post_now").execute.mock.calls[0] as [{ attachments: { id: string; kind: string; pathname: string }[] }, Record<string, unknown>];
    expect(args).toEqual({ caption: "Three angles", targets: ["IG"], medias: ["a1", "a2", "a3"] });
    expect(ctx.attachments.map((a) => [a.id, a.kind, a.pathname])).toEqual([
      ["a1", "image", "merchant/t1/mcp/p2.jpg"],
      ["a2", "video", "merchant/t1/mcp/v1.mp4"],
      ["a3", "image", "merchant/t1/mcp/p1.jpg"],
    ]);
    // the result format is kept, plus the number of files
    expect(r.text).toContain('"carousel":3');
    expect(r.text).toContain('"account":"shop"');
    expect(r.text).toMatch(/one carousel post of 3 files/);
    expect(count("t1", POSTS_METRIC)).toBe(1);
    expect(h.audit).toHaveLength(1);
    expect(JSON.stringify(h.audit)).not.toMatch(/Three angles/);
  });

  it("a carousel of pictures goes to Facebook and Instagram together", async () => {
    const r = await call("post_now", { platforms: ["facebook", "instagram"], caption: "Pics", media_ids: ["p1", "p2"] });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute.mock.calls[0][1]).toEqual({ caption: "Pics", targets: ["FB", "IG"], medias: ["a1", "a2"] });
  });

  it("schedule_post takes a carousel: the Baghdad time and the list reach the chat tool", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-02T10:00:00Z"));
    try {
      const r = await call("schedule_post", { platforms: ["instagram"], caption: "Later", media_ids: ["p1", "v1"], when: "2026-12-05T18:00" });
      expect(r.isError).toBeUndefined();
      expect(chat("schedule_post").execute.mock.calls[0][1]).toEqual({ caption: "Later", targets: ["IG"], medias: ["a1", "a2"], when: "2026-12-05T18:00" });
      expect(r.text).toContain('"carousel":2');
      expect(count("t1", POSTS_METRIC)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("media_ids together with media_id or media_url is refused, and a bad list is refused with a clear sentence", async () => {
    const both = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"], media_id: "p3" });
    expect(both.isError).toBe(true);
    expect(both.text).toMatch(/media_ids for a carousel .* or media_id \/ media_url for a single file, not both/);
    const url = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"], media_url: "https://media.gituas.com/merchant/t1/mcp/p1.jpg" });
    expect(url.isError).toBe(true);
    expect(url.text).toMatch(/not both/);
    const one = await call("post_now", { platforms: ["instagram"], media_ids: ["p1"] });
    expect(one.isError).toBe(true);
    expect(one.text).toMatch(/2 to 10 media ids/);
    const many = await call("post_now", { platforms: ["instagram"], media_ids: Array.from({ length: 11 }, () => "p1") });
    expect(many.isError).toBe(true);
    expect(many.text).toMatch(/at most 10 files and offer to split/);
    const blank = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", " "] });
    expect(blank.isError).toBe(true);
    nothingPosted();
  });

  it("every id must belong to this workspace: another workspace's file or a missing id refuses the whole post", async () => {
    const other = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "x9"] });
    expect(other.isError).toBe(true);
    expect(other.text).toMatch(/not found/);
    const missing = await call("post_now", { platforms: ["instagram"], media_ids: ["nope", "p1"] });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/not found/);
    nothingPosted();
  });

  it("a video in the list for Facebook is refused in words for the user (nothing posted, not even to Instagram)", async () => {
    for (const platforms of [["facebook"], ["facebook", "instagram"]]) {
      const r = await call("post_now", { platforms, media_ids: ["p1", "v1"] });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/pictures only/);
      expect(r.text).toMatch(/Tell the user in their language/);
      expect(r.text).toMatch(/Instagram only/);
      expect(r.text).toMatch(/Nothing was posted/);
    }
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-02T10:00:00Z"));
    try {
      const s = await call("schedule_post", { platforms: ["facebook"], media_ids: ["p1", "v1"], when: "2026-12-05T18:00" });
      expect(s.isError).toBe(true);
      expect(s.text).toMatch(/pictures only/);
    } finally {
      vi.useRealTimers();
    }
    nothingPosted();
  });

  it("a video in the list for TikTok is refused (alone or mixed), makes no link and posts nothing", async () => {
    for (const platforms of [["tiktok"], ["instagram", "tiktok"]]) {
      const r = await call("post_now", { platforms, media_ids: ["p1", "v1"] });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/TikTok photo post holds pictures only/);
      expect(r.text).toMatch(/Tell the user in their language/);
    }
    nothingPosted();
  });

  it("a list for YouTube is refused (alone or mixed) with the sentence for the user", async () => {
    vi.mocked(publishForWorkspace).mockClear();
    for (const platforms of [["youtube"], ["facebook", "youtube"]]) {
      const r = await call("post_now", { platforms, media_ids: ["v1", "p1"], youtube_title: "t", youtube_privacy: "private", youtube_made_for_kids: false });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/YouTube takes one video only/);
      expect(r.text).toMatch(/Tell the user in their language/);
    }
    expect(publishForWorkspace).not.toHaveBeenCalled();
    nothingPosted();
  });

  it("a list is never a story", async () => {
    const r = await call("post_now", { platforms: ["instagram"], surface: "story", media_ids: ["p1", "p2"] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/story takes exactly one picture or video/);
    expect(r.text).toMatch(/Tell the user in their language/);
    nothingPosted();
  });

  it("TikTok pictures make ONE personal link that carries every photo in order; nothing is posted by the tool", async () => {
    const r = await call("post_now", { platforms: ["tiktok"], caption: "Photos", media_ids: ["p2", "p1", "p3"] });
    expect(r.isError).toBeUndefined();
    expect(linkOf(r.text)).toBeTruthy();
    expect(r.text).toContain('"carousel":3');
    expect(r.text).toContain('"photos":3');
    expect(r.text).toMatch(/TikTok has NOT been posted/);
    expect(h.links).toHaveLength(1);
    expect(h.links[0]).toMatchObject({ purpose: "tiktok", payload: { caption: "Photos", pathname: "merchant/t1/mcp/p2.jpg", kind: "image" } });
    expect(h.links[0].payload.items).toEqual([
      { url: p2.url, pathname: p2.pathname, kind: "image" },
      { url: p1.url, pathname: p1.pathname, kind: "image" },
      { url: p3.url, pathname: p3.pathname, kind: "image" },
    ]);
    expect(h.links[0].payload.mediaId).toBeUndefined();
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    expect(JSON.stringify(h.audit)).not.toMatch(/mcp-link/);
  });

  it("a TikTok list needs JPEG pictures: one PNG refuses the whole list", async () => {
    const r = await call("post_now", { platforms: ["tiktok"], media_ids: ["p1", "png1"] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/JPEG/);
    nothingPosted();
  });

  it("pictures to Instagram and TikTok in one call: the chat gets the list and TikTok gets one link with all photos", async () => {
    const r = await call("post_now", { platforms: ["instagram", "tiktok"], caption: "Both", media_ids: ["p1", "p2"] });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute.mock.calls[0][1]).toEqual({ caption: "Both", targets: ["IG"], medias: ["a1", "a2"] });
    expect(h.links).toHaveLength(1);
    expect((h.links[0].payload.items as unknown[]).length).toBe(2);
    expect(count("t1", POSTS_METRIC)).toBe(1);
  });

  it("if the chat tool's schema ever drops the list, nothing is posted (it must never go out with only the first file)", async () => {
    const t = chat("post_now") as unknown as { schema: { omit: (m: Record<string, true>) => unknown } };
    const original = t.schema;
    t.schema = original.omit({ medias: true }) as typeof original;
    try {
      const r = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"] });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/did not reach the posting step/);
      nothingPosted();
    } finally {
      t.schema = original;
    }
  });

  it("a refusal from the chat tool's card posts nothing and takes no place for the day", async () => {
    chat("post_now").card.mockRejectedValue(new ToolRefusal("Instagram carousels need JPEG pictures."));
    const r = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"] });
    expect(r.isError).toBe(true);
    expect(chat("post_now").execute).not.toHaveBeenCalled();
    expect(count("t1", POSTS_METRIC)).toBe(0);
  });

  it("a carousel still needs the post scope and counts against the day's limit; request_id does not post it twice", async () => {
    expect((await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"] }, auth({ scopes: ["read"] }))).isError).toBe(true);
    const a = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"], request_id: "c1" });
    const b = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"], request_id: "c1" });
    expect(a.isError).toBeUndefined();
    expect(b.text).toMatch(/already done/);
    expect(chat("post_now").execute).toHaveBeenCalledTimes(1);
    setCount("t1", POSTS_METRIC, 100);
    const more = await call("post_now", { platforms: ["instagram"], media_ids: ["p1", "p2"] });
    expect(more.isError).toBeUndefined(); // no daily post limit
    expect(chat("post_now").execute).toHaveBeenCalledTimes(2);
  });

  it("single-file posts are exactly as before: media_id still goes as media a1, no list, no carousel in the result", async () => {
    const r = await call("post_now", { platforms: ["instagram"], caption: "One", media_id: "p1" });
    expect(r.isError).toBeUndefined();
    expect(chat("post_now").execute.mock.calls[0][1]).toEqual({ caption: "One", targets: ["IG"], media: "a1" });
    expect(r.text).not.toMatch(/carousel/);
  });
});

describe("Batch 1 extensions of the core writes (G-33)", () => {
  it("post_now and schedule_post take facebook_video and ai_generated, and say a vertical video becomes a Reel by itself", () => {
    for (const name of ["post_now", "schedule_post"]) {
      expect(tool(name).inputSchema.facebook_video).toBeDefined();
      expect(tool(name).inputSchema.ai_generated).toBeDefined();
      expect(tool(name).description).toMatch(/Reel/);
    }
    expect(tool("post_now").description).toMatch(/Short/);
  });

  it("send_message takes quick replies, a picture or video (media_id, media_url) and an Instagram post card (ig_post), and text is optional with them", () => {
    const shape = tool("send_message").inputSchema as Record<string, { isOptional: () => boolean }>;
    for (const k of ["media_id", "media_url", "ig_post", "text", "request_id"]) expect(shape[k]).toBeDefined();
    expect(shape.text.isOptional()).toBe(true);
    expect(tool("send_message").description).toMatch(/quick_replies/);
    expect(tool("send_message").description).toMatch(/approved message template/);
  });

  it("send_message without text and without media is refused before anything is sent", async () => {
    const r = await call("send_message", { platform: "IG", conversation: "c1" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/text is required/);
    expect(chat("send_message").execute).not.toHaveBeenCalled();
  });

  it("send_message with an Instagram post card on Messenger or WhatsApp is refused by the tool itself, never sent", async () => {
    const r = await call("send_message", { platform: "WA", conversation: "c1", ig_post: "p1" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Instagram only/);
    expect(chat("send_message").execute).not.toHaveBeenCalled();
  });
});

describe("YouTube Shorts (G-19)", () => {
  const pub = publishForWorkspace as unknown as ReturnType<typeof vi.fn>;
  it("a Short is said to be a Short, with the flag in the data", async () => {
    (loadAccountLists as unknown as ReturnType<typeof vi.fn>).mockReset().mockResolvedValue({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [{ id: "UC1", name: "My Channel", avatarUrl: null }] });
    pub.mockReset().mockResolvedValue([{ target: "YT", ok: true, externalId: "abc123", url: "https://youtu.be/abc123", short: true }]);
    h.media.push({ id: "vid1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/v.mp4", pathname: "merchant/t1/v.mp4", kind: "video" });
    const r = await call("post_now", { platforms: ["youtube"], caption: "Our new shoes", media_id: "vid1", youtube_title: "New shoes", youtube_privacy: "public", youtube_made_for_kids: false });
    expect(r.isError).toBeUndefined();
    expect(r.text).toMatch(/YouTube Short/);
    expect(r.text).toContain('"short":true');
  });
});
