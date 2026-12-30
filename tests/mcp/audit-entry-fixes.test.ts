import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Faults of the 2026-12-30 audit through the real MCP tools and chat tools (the world is that of every-option-engage.test.ts).

const world = vi.hoisted(() => {
  Object.assign(process.env, { AUTH_SECRET: "test-secret", SHOP_RULES_ENABLED: "1", TELEGRAM_ENABLED: "1", TELEGRAM_OWNER_ALERTS: "1", PLAYBOOK_ENABLED: "1", NEXT_PUBLIC_APP_URL: "https://app.example.com" });
  type Row = Record<string, unknown>;
  const calls: { to: string; with?: unknown }[] = [];
  const tables: Record<string, Row[]> = {};
  const matches = (row: Row, where: Row = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (!(k in row)) return true;
      if (v === null || typeof v !== "object") return row[k] === v;
      const list = (v as { in?: unknown[] }).in;
      return list ? list.includes(row[k]) : true;
    });
  const op = (model: string, name: string) => async (q: { where?: Row; data?: Row; create?: Row } = {}) => {
    if (/^(create|update|upsert|updateMany|delete|deleteMany)$/.test(name) && !/^(auditLog|usage)$/.test(model)) calls.push({ to: `db ${model}.${name}`, with: q.data ?? q.create ?? q.where });
    const found = (tables[model] ?? []).filter((r) => matches(r, q.where));
    if (name === "findFirst" || name === "findUnique") return found[0] ?? null;
    if (name === "findMany") return found;
    if (name === "count") return 0;
    if (name === "groupBy") return [];
    if (name === "create" || name === "upsert") return { id: "new1", count: 1, createdAt: new Date(), ...(q.data ?? q.create) };
    if (name === "update") return { id: "new1", ...q.data };
    return { count: 1 };
  };
  const db: unknown = new Proxy(
    {},
    {
      get: (_, model: string) => {
        if (model === "then") return undefined;
        if (model === "$transaction") return async (x: unknown) => (typeof x === "function" ? (x as (d: unknown) => unknown)(db) : Promise.all(x as unknown[]));
        return new Proxy({}, { get: (__, name: string) => op(model, name) });
      },
    },
  );
  const step = (to: string, result: unknown = { ok: true }) =>
    vi.fn(async (...args: unknown[]) => {
      calls.push({ to, with: args });
      return result;
    });
  return { calls, tables, db, step };
});

vi.mock("@/lib/db", () => ({ db: world.db }));
vi.mock("@/lib/chat/message-file", () => ({ readMessageFile: async () => ({ ok: true, file: { kind: "audio", transcript: `New shoes\n\n${"z".repeat(700)}\nCall us`, note: "The whole recording." } }) }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => `tok-${s}`, vaultEncrypt: () => "sealed" }));
vi.mock("@/lib/storage", () => ({
  head: async (p: string) => {
    const path = p.replace(/^https:\/\/[^/]+\//, "");
    const ext = path.split(".").pop() ?? "";
    const type = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", pdf: "application/pdf" }[ext] ?? "image/jpeg";
    return { contentType: type, size: 1000, pathname: path, url: `https://files.example.com/${path}` };
  },
  isStorageHost: (h: string) => h === "files.example.com",
  publicUrl: (p: string) => `https://files.example.com/${p}`,
  put: async (p: string) => ({ url: `https://files.example.com/${p}`, pathname: p }),
  del: async () => undefined,
  withRandomSuffix: (p: string) => p,
}));
vi.mock("@/lib/storage-host", () => ({ isStorageHost: (h: string) => h === "files.example.com" }));
vi.mock("@/lib/upload-rules", async (orig) => ({
  ...(await orig<object>()),
  takeUploadSpace: async () => undefined,
  uploadRuleFor: async () => ({ max: 50_000_000, types: ["image/jpeg", "image/png", "image/webp", "video/mp4", "application/pdf"] }),
}));
vi.mock("@/lib/web/read-page", async (orig) => ({
  ...(await orig<object>()),
  nodeTransport: async () => {
    const sharp = (await import("sharp")).default;
    return { status: 200, headers: {}, cut: false, body: await sharp({ create: { width: 4, height: 4, channels: 3, background: "#ffffff" } }).png().toBuffer() };
  },
}));
vi.mock("@/lib/mcp/limits", async (orig) => ({
  ...(await orig<object>()),
  takeSlots: async () => ({ ok: true, taken: [] }),
  giveBackSlots: async () => undefined,
  leftToday: async () => ({}),
  takeRead: async () => ({ ok: true, taken: [] }),
}));
vi.mock("@/app/app/assistant/run-shop-tool", () => ({
  cleanAttachments: () => [],
  runShopToolNamed: vi.fn(),
  postProblem: vi.fn(),
  resolveShop: async () => ({ ok: true, store: { id: "s1", name: "Shop A", igUsername: null, fbPageId: "111", igUserId: "222" }, productId: null, productName: null, shopName: "Shop A", shopCount: 1 }),
}));
vi.mock("@/app/app/data", async () => {
  const { scopedAccount } = await import("@/lib/oauth/account-scope");
  const comments = [{ id: "111_900100", text: "how much?", author: "Buyer", from: "Buyer", fromId: "9000000001", replies: [] }];
  const post = (platform: string) => ({ id: "111_800100", platform, message: "A post", comments });
  const talk = (platform: string, id: string) => ({ id, platform, participantId: platform === "FB" ? "9000000002" : "9000000003", participantName: "Buyer", withinWindow: true, messages: [{ id: "mid.in", text: "hi", fromUs: false }] });
  return {
    loadConnections: async () => ({ META_FACEBOOK: { connected: true, accountId: scopedAccount("META_FACEBOOK") ?? "111" }, META_INSTAGRAM: { connected: true, accountId: scopedAccount("META_INSTAGRAM") ?? "222" }, TIKTOK: { connected: false }, YOUTUBE: { connected: true, accountId: "yt1" } }),
    loadAccountLists: async () => ({ META_FACEBOOK: [{ id: "111", name: "Page" }, { id: "112", name: "Second Page" }], META_INSTAGRAM: [{ id: "222", name: "shop" }, { id: "223", name: "second" }], TIKTOK: [], YOUTUBE: [{ id: "yt1", name: "Channel" }] }),
    findChat: (await import("../inbox-more/by-id")).chatById(() => ({ conversations: [talk("FB", "conv-fb"), talk("IG", "conv-ig")] })),
    loadChat: (await import("../inbox-more/by-id")).chatById(() => ({ conversations: [talk("FB", "conv-fb"), talk("IG", "conv-ig")] })),
    loadPosts: async () => ({ posts: [post("FB"), post("IG")] }),
  };
});
vi.mock("@/app/app/actions", () => {
  const names = ["publishAction", "replyToCommentAction", "sendMessageAction", "setCommentHiddenAction", "deleteCommentAction"];
  return Object.fromEntries(names.map((n) => [n, world.step(n)]));
});
vi.mock("@/app/app/whatsapp/actions", () => Object.fromEntries(["requestContactInfoAction", "sendWhatsAppAction", "sendWhatsAppButtonsAction"].map((n) => [n, world.step(n)])));
vi.mock("@/app/app/automation/actions", () => ({ saveStoreSettingsAction: world.step("saveStoreSettingsAction") }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ schedulePublishAction: world.step("schedulePublishAction", { ok: true, id: "job1" }), cancelScheduledAction: world.step("cancelScheduledAction") }));
vi.mock("@/lib/merchant/publish-core", async (orig) => ({ ...(await orig<object>()), publishForWorkspace: world.step("publishForWorkspace", [{ accountId: "ch1", ok: true }]) }));

import type { McpAuth } from "@/lib/mcp/auth";
import { mcpTools } from "@/lib/mcp/tools";
import { openAiTools } from "@/lib/mcp/tools/chat-files";
import { playbookTools } from "@/lib/mcp/tools/playbook";
import { telegramTools } from "@/lib/mcp/tools/telegram";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { NEW } from "@/lib/chat/tools/writes-words";
import { ToolRefusal, type WriteTool } from "@/lib/chat/types";

const auth = { kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], zone: "Asia/Baghdad" } as unknown as McpAuth;
const all = [...mcpTools, ...telegramTools, ...playbookTools, ...openAiTools];

// --- the world the tools act in -----------------------------------------------------------------------------------------------

const cred = (provider: string, id: string) => ({ id: `c${id}`, tenantId: "t1", provider, providerAccountId: id, tokenEncrypted: id, expiresAt: null });
const media = (id: string, ext: string, kind: string) => ({ id, tenantId: "t1", url: `https://files.example.com/merchant/t1/${id}.${ext}`, pathname: `merchant/t1/${id}.${ext}`, kind });

function seed() {
  for (const k of Object.keys(world.tables)) delete world.tables[k];
  const now = new Date();
  Object.assign(world.tables, {
    tenant: [{ id: "t1", kind: "MERCHANT", whatsappNumber: null }],
    store: [{ id: "s1", tenantId: "t1", name: "Shop A", fbPageId: "111", igUserId: "222", igUsername: null, waPhoneNumberId: "333", waBusinessId: "444", tgBotId: "555", tgBotUsername: "shop_bot", waPinEncrypted: "pin", orderNotices: { enabled: true, events: Object.fromEntries(["CONFIRMED", "SENT", "DELIVERED"].map((k) => [k, { name: "order_update", language: "ar", fields: ["order"] }])) }, shopLat: 36.19, shopLng: 44.0, shopPlace: "Main street" }],
    oAuthCredential: [cred("META_FACEBOOK", "111"), cred("META_FACEBOOK", "112"), cred("META_INSTAGRAM", "222"), cred("META_INSTAGRAM", "223"), cred("META_WHATSAPP", "333"), cred("TELEGRAM", "555")],
    conversationMessage: [{ id: "message01", storeId: "s1", platform: "WHATSAPP", direction: "INBOUND", content: "hello", authorId: "buyer-wa", authorName: "Buyer", createdAt: now, outcomeReason: null, audioUrl: null, referral: null, intent: null, externalMessageId: "wamid.in1" }, { id: "m2", storeId: "s1", platform: "TELEGRAM", direction: "INBOUND", content: "hi", authorId: "700", authorName: "Buyer", createdAt: now, externalMessageId: "700:5" }],
    mcpMedia: [media("pic", "jpg", "image"), media("clip", "mp4", "video"), media("doc", "pdf", "document"), media("sticker", "webp", "image")],
    order: [{ id: "o1", tenantId: "t1", buyerKey: "buyer-wa", status: "CONFIRMED", sourceMessageId: "message01" }],
    telegramChat: [{ id: "ch1", storeId: "s1", chatId: "-100123", title: "Channel", username: "chan", type: "channel", canPost: true, autopost: false }],
    telegramPost: [{ id: "tp1", storeId: "s1", tenantId: "t1", chatRowId: "ch1", chatId: "-100123", messageId: "7", messageIds: ["7"], text: "old", hasMedia: false, createdAt: now }],
  });
}

// Every request that changes something is recorded as "METHOD host/path as <account>" with its body.
const JPEG = await (await import("sharp")).default({ create: { width: 200, height: 200, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();

vi.stubGlobal("fetch", async (input: string | URL, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const u = new URL(String(input));
  const method = init.method ?? "GET";
  let body: Record<string, unknown> = {};
  if (typeof init.body === "string") {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = Object.fromEntries(new URLSearchParams(init.body));
    }
  } else if (init.body instanceof URLSearchParams || init.body instanceof FormData) body = Object.fromEntries(init.body as unknown as Iterable<[string, unknown]>);
  const token = u.searchParams.get("access_token") ?? (body.access_token as string | undefined) ?? init.headers?.Authorization?.replace("Bearer ", "") ?? u.pathname.match(/bot(tok-\d+)/)?.[1] ?? "";
  delete body.access_token;
  u.searchParams.delete("access_token");
  const path = u.pathname.replace(/^\/v\d+\.\d+/, "").replace(/bot[^/]+\//, "");
  if (method !== "GET") world.calls.push({ to: `${method} ${u.host.split(".").slice(-2, -1)[0]}${path}${u.search}${token ? ` as ${token.replace("tok-", "")}` : ""}`, with: body });
  const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
  if (u.host === "files.example.com") return new Response(new Uint8Array(JPEG), { status: 200, headers: { "content-type": "image/jpeg" } });
  if (u.host === "api.telegram.org") {
    if (path === "/getChat") return json({ ok: true, result: { id: -100999, type: "channel", title: "New", username: "new_channel" } });
    if (path === "/getChatMember") return json({ ok: true, result: { status: "administrator", can_post_messages: true } });
    if (path === "/getMe") return json({ ok: true, result: { id: 555, username: "shop_bot" } });
    return json({ ok: true, result: { message_id: 8 } });
  }
  if (method === "GET" && path === "/111_800100800100") return json({ id: "111_800100800100", message: "A post", from: { id: "111" } });
  if (method === "GET" && path === "/222/media") return json({ data: [{ id: "17900000000000001", permalink: "https://www.instagram.com/p/abc/", caption: "A post", timestamp: "2026-12-01T00:00:00+0000" }] });
  if (path.endsWith("/message_templates") && method === "GET") return json({ data: [{ id: "tpl1", name: "order_update", language: "ar", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "Order {{1}}" }] }, { id: "tpl7", name: "order_full", language: "ar", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "Order {{1}} {{2}} {{3}} {{4}} {{5}} {{6}} {{7}} done" }] }] });
  return json({ h: "handle1", code: "QR1", deep_link_url: "https://wa.me/message/QR1", qr_image_url: "https://files.example.com/qr.png", id: "new1", success: true, message_id: "mid1", messages: [{ id: "wamid.out1" }], data: [], from: { id: "9000000001", name: "Buyer" } });
});


const stored = (status: string) => () =>
  void (world.tables.shopRule = [{ id: "rule_000001", tenantId: "t1", storeId: "s1", name: "Price rule", sentence: "", status, version: 1, priority: 100, spec: {}, specHash: "x", createdAt: new Date(), updatedAt: new Date(), store: { name: "Shop A", igUsername: null } }]);

const call = async (name: string, args: Record<string, unknown>) => all.find((t) => t.name === name)!.run(args, { auth });
const chat = (name: string) => ALL_TOOLS.find((t) => t.name === name) as WriteTool;
const changes = () => world.calls.filter((c) => !/auditLog|usage/.test(c.to));
const POST_ID = "111_800100800100";
const LONG = `New shoes\n\n${"z".repeat(700)}\nCall us`;

beforeEach(() => {
  seed();
  world.calls.length = 0;
  vi.restoreAllMocks();
});

/** The same world, with one address of the platform answering as said. */
function platformSays(pattern: RegExp, body: unknown) {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => (pattern.test(String(input)) && (init?.method ?? "GET") === "GET" ? Response.json(body) : real(input, init)));
}

describe("a text is read whole and never written back cut (R2, R3, R4)", () => {
  it("lists a Facebook post with its full text and line breaks", async () => {
    platformSays(/\/111\/(published_posts|posts|feed)/, { data: [{ id: POST_ID, message: LONG }] });
    const r = await call("list_facebook_posts", { facebook_account: "111" });
    expect(r.text).toContain(JSON.stringify(LONG).slice(1, -1));
  });

  it("gives a customer's voice note whole", async () => {
    const r = await call("read_message_file", { message_id: "message01" });
    expect(JSON.parse(r.text.split("\n")[0]).data.transcript).toBe(LONG);
  });

  it("gives a rule's message whole", async () => {
    stored("ACTIVE")();
    (world.tables.shopRule![0] as { spec: unknown }).spec = { v: 1, name: "R", trigger: { channel: "dm", platforms: ["WHATSAPP"], keywords: { any: ["help"], mode: "contains" }, viaVoice: false, productCard: "keep", types: ["QUESTION"] }, actions: [{ do: "reply", texts: { default: LONG } }], examples: [{ text: "help me", match: true, as: { type: "QUESTION" } }, { text: "bye", match: false }] };
    const r = await call("get_rule", { rule: "rule_000001" });
    expect(r.text).toContain(JSON.stringify(LONG).slice(1, -1));
  });

  it("gives a template body and the bot description whole, and says there are more templates (R2, R12)", async () => {
    const real = globalThis.fetch;
    const about = "Shoes and bags\nOpen every day";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/message_templates")) return Response.json({ data: [{ id: "tpl1", name: "long_one", language: "ar", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: LONG }] }], paging: { next: "https://graph.facebook.com/next" } });
      if (url.includes("/getMyDescription")) return Response.json({ ok: true, result: { description: about } });
      return real(input, init);
    });
    const t = JSON.parse((await call("list_whatsapp_templates", {})).text.split("\n")[0]);
    expect(t.templates[0].text).toBe(LONG);
    expect(t.more_exist).toBe(true);
    expect((await call("get_telegram_profile", {})).text).toContain(JSON.stringify(about).slice(1, -1));
  });

  it("refuses to save a text that ends with the cut mark", async () => {
    platformSays(new RegExp(POST_ID), { id: POST_ID, message: LONG, from: { id: "111" } });
    for (const [name, args] of [
      ["edit_facebook_post", { post: POST_ID, text: "New shoes\u2026" }],
      ["edit_page_comment", { comment: "111_900100", text: "Thank\u2026", facebook_account: "111" }],
      ["set_telegram_profile", { description: "A shoe sh\u2026" }],
      ["set_whatsapp_profile", { description: "A shoe sh\u2026" }],
      ["update_page_info", { about: "Sho\u2026", facebook_account: "111" }],
      ["edit_whatsapp_template", { template_id: "tpl1", header: "none", body: "Order {{1}} is re\u2026", examples: { "1": "7" } }],
      ["edit_telegram_post", { post: "tp1", text: "New wo\u2026" }],
      ["create_rule", { spec: { v: 1, name: "R", trigger: { channel: "dm", platforms: ["WHATSAPP"], keywords: { any: ["a"], mode: "word" } }, actions: [{ do: "reply", texts: { default: "Hel\u2026" } }], examples: [{ text: "a", match: true }, { text: "b", match: false }] } }],
    ] as const) {
      const r = await call(name, args);
      expect(r.text, name).toMatch(/cut short/);
    }
    expect(changes().filter((c) => /POST|create|update/.test(c.to))).toEqual([]);
  });
});

describe("the tool's answer says what happened", () => {
  it("does not claim a link was removed when only hidden characters were (W10)", async () => {
    const r = await call("reply_to_comment", { platform: "FB", comment: "111_900100", text: "Thank\u200B you" });
    expect(r.text).not.toMatch(/were removed/);
    expect(world.calls.find((c) => c.to === "replyToCommentAction")?.with).toEqual(["FB", "111_900100", "Thank you", "111"]);
  });

  it("gives the real reason, not a card that does not exist over MCP", async () => {
    const tool = chat("send_message");
    const card = tool.card.bind(tool);
    vi.spyOn(tool, "card")
      .mockImplementationOnce(card)
      .mockRejectedValueOnce(new ToolRefusal("Messenger did not answer. Try again in a moment."));
    vi.spyOn(tool, "execute").mockResolvedValue({ ok: false, text: NEW.stale.en });
    const r = await call("send_message", { platform: "FB", conversation: "conv-fb", text: "Hello" });
    expect(r.text).toContain("Messenger did not answer");
    expect(r.text).not.toContain("after the card");
  });

  it("says the YouTube part was not tried when Facebook fails (W5)", async () => {
    vi.spyOn(chat("post_now"), "card").mockResolvedValue({ title: "x", lines: [] });
    vi.spyOn(chat("post_now"), "execute").mockResolvedValue({ ok: false, text: "Facebook refused this post." });
    const r = await call("post_now", { platforms: ["facebook", "youtube"], caption: "New", media_id: "clip", youtube_title: "New", youtube_privacy: "public", youtube_made_for_kids: false });
    expect(r.text).toContain("The YouTube upload was not tried.");
    expect(r.text).toContain('platforms ["youtube"] only');
  });

  it("sends the public replies when only the private text has an unsaved link, and names what stayed back", async () => {
    const r = await call("reply_to_comments", { platform: "FB", items: [{ comment: "111_900100", text: "Thanks", from: "Buyer" }, { comment: "111_900101", from: "Other" }], privateText: "Order at https://example.com/menu", facebook_account: "111" });
    const batch = world.calls.find((c) => c.to === "db commentBatch.create")?.with as { items: unknown[] };
    expect(batch.items).toEqual([{ comment: "111_900100", author: "Buyer", publicText: "Thanks" }]);
    expect(r.text).toMatch(/private message was NOT sent/);
    expect(r.text).toContain("example.com/menu");
    expect(r.text).toContain("Other");
  });

  it("still refuses a batch with nothing public to send", async () => {
    const r = await call("reply_to_comments", { platform: "FB", items: [{ comment: "111_900100" }], privateText: "Order at https://example.com/menu", facebook_account: "111" });
    expect(r.isError).toBe(true);
    expect(world.calls.find((c) => c.to === "db commentBatch.create")).toBeUndefined();
  });

  it("does not promise a closing message to an AI app for queued replies (W3)", async () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ comment: `111_9002${i + 10}`, text: "Thanks" }));
    const r = await call("reply_to_comments", { platform: "FB", items, facebook_account: "111" });
    expect(r.text).toMatch(/not reported back to this app/);
    expect(r.text).toContain("list_comments");
  });

  it("says why a private reply was refused (W8)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      /\/messages/.test(String(input)) && init?.method === "POST" ? Response.json({ error: { message: "Error validating access token", code: 190 } }, { status: 400 }) : real(input, init),
    );
    const r = await call("private_reply", { platform: "FB", comment: "111_900100", text: "Hi", facebook_account: "111" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/connection is no longer valid/);
    expect(r.text).not.toMatch(/Try again\./);
  });

  it("says why the file given as a thumbnail is wrong", async () => {
    const r = await call("set_youtube_thumbnail", { video_id: "abcdefghijk", image: "clip" });
    expect(r.text).toContain("is not a picture");
  });
});

// Audit W7 and R2, found by the review: two places the first repair did not reach.
describe("Instagram and a scheduled post", () => {
  it("says why Instagram refused in plain words", async () => {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      init?.method === "POST" && String(input).includes("instagram") ? Response.json({ error: { message: "(#10) Application does not have permission for this action", code: 10, fbtrace_id: "AbCd" } }, { status: 400 }) : real(input, init),
    );
    const r = await call("comment_on_instagram_post", { post: "17900000000000001", text: "Nice", instagram_account: "222" });
    expect(r.isError).toBe(true);
    expect(r.text).not.toMatch(/fbtrace|\{|"code"/);
  });

  it("does not write a shortened caption back over a scheduled post from the app's chat", async () => {
    world.tables.scheduledPost = [{ id: "job_000001", tenantId: "t1", status: "PENDING", runAt: new Date(Date.now() + 86_400_000), input: { caption: LONG, targets: ["FB"] } }];
    const ctx = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: false, deadline: Date.now() + 30_000 } as never;
    const tool = chat("update_scheduled_post");
    await expect(tool.card(ctx, tool.schema.parse({ post: "job_000001", caption: "New shoes\u2026" }))).rejects.toThrow(/cut short/);
  });
});
