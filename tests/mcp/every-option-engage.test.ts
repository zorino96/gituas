import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Every option of the MCP write tools that message customers or change what they see, as an AI app calls them: the real MCP tools and
// the real chat tools run; only the database, the account lists, storage, the app's own actions and the platforms' addresses are replaced.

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
    loadConnections: async () => ({ META_FACEBOOK: { connected: true, accountId: scopedAccount("META_FACEBOOK") ?? "111" }, META_INSTAGRAM: { connected: true, accountId: scopedAccount("META_INSTAGRAM") ?? "222" }, TIKTOK: { connected: false }, YOUTUBE: { connected: false } }),
    loadAccountLists: async () => ({ META_FACEBOOK: [{ id: "111", name: "Page" }, { id: "112", name: "Second Page" }], META_INSTAGRAM: [{ id: "222", name: "shop" }, { id: "223", name: "second" }], TIKTOK: [], YOUTUBE: [] }),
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

// --- the table: what an AI app sends, and what must arrive at the last step that is ours ----------------------------------------

type Want = [to: string, body?: unknown][] | RegExp;
type Row = [tool: string, args: Record<string, unknown>, want: Want, more?: { shows?: RegExp; before?: () => void }];

const WA = "wa_message01";
const C = "111_900100";
const POST = "17900000000000001";
const SOON = new Date(Date.now() + 2 * 86_400_000).toISOString();
const PIC = "https://files.example.com/merchant/t1/pic.jpg";
const CLIP = "https://files.example.com/merchant/t1/clip.mp4";
const DOC = "https://files.example.com/merchant/t1/doc.pdf";
const LINK = "https://example.com/menu";
const PHONE = "+9647000000000";
const MENU = [{ type: "postback", title: "Prices", payload: "P" }, { type: "web_url", title: "Site", url: LINK }];
const ASK = [{ question: "Price?", payload: "PRICE" }];
const tg = (method: string) => `POST telegram/${method} as 555`;
const wa = "POST facebook/333/messages as 333";
const templates = "POST facebook/444/message_templates as 333";
const notice = (field: string) => ({ template: "order_update", language: "ar", details: [field] });
const saved = (event: string, field: string) => ({ [event]: { name: "order_update", language: "ar", fields: [field] } });
const DETAILS = ["customer", "order", "product", "price", "total", "address", "city"];
const full = { template: "order_full", language: "ar", details: DETAILS };
const savedFull = { name: "order_full", language: "ar", fields: DETAILS };
const orderIs = (status: string) => () => void (world.tables.order![0].status = status);
const header = (format: string) => ({ components: [{ type: "HEADER", format }, { type: "BODY" }] });

const FB_POST = "111_800100800100";
// The time is stored on the workspace's clock (Baghdad, three hours ahead of UTC).
const later = (post: object): Want => [["schedulePublishAction", [post, new Date(Date.parse(SOON) + 3 * 3_600_000).toISOString().slice(0, 16)]]];
const RULE_A = {
  v: 1,
  name: "Price rule",
  trigger: {
    channel: "comment",
    platforms: ["META_FACEBOOK", "META_INSTAGRAM"],
    keywords: { any: ["price"], none: ["sold"], mode: "word" },
    intents: ["price", "delivery", "size_colour", "address", "hours", "availability"],
    types: ["QUESTION", "NEGOTIATION", "PRAISE", "OTHER"],
    languages: ["ckb", "kmr", "ar", "ku_latn", "en"],
    viaVoice: false,
    productCard: "replace",
  },
  actions: [
    { do: "reply", texts: { default: "Hello", ckb: "Slaw", kmr: "Silav", ar: "Ahlan", ku_latn: "Sllaw", en: "Hi" }, publicLine: "none" },
    { do: "flag_owner", note: "Please check" },
  ],
  limits: { perPersonPerDay: 2, perDay: 20 },
  examples: [
    { text: "price?", match: true, as: { type: "QUESTION", intent: "price", language: "en", confidence: 0.9 } },
    { text: "sold", match: false },
    // Labels an example may assume.
    ...[
      ["ORDER", "delivery", "ckb"],
      ["NEGOTIATION", "size_colour", "kmr"],
      ["PRAISE", "address", "ar"],
      ["COMPLAINT", "hours", "ku_latn"],
      ["ABUSE", "availability", "en"],
      ["SPAM", "none", "en"],
      ["OTHER", "none", "en"],
    ].map(([type, intent, language], i) => ({ text: `sold ${i}`, match: false, as: { type, intent, language } })),
  ],
};
const RULE_B = {
  v: 1,
  name: "Remind me",
  trigger: { channel: "dm", platforms: ["WHATSAPP", "TELEGRAM"], keywords: { any: ["help"], mode: "contains" }, viaVoice: true, productCard: "keep", types: ["QUESTION", "ORDER"] },
  actions: [{ do: "flag_owner" }],
  examples: [{ text: "help me", match: true, as: { type: "ORDER" } }, { text: "bye", match: false }],
};
const RULE_C = {
  v: 1,
  name: "One post",
  trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"], mode: "prefix" }, posts: [{ post: "https://www.facebook.com/111/posts/800100800100", platform: "META_FACEBOOK", id: FB_POST, caption: "A post" }] },
  actions: [{ do: "reply", texts: { default: "Hello" }, publicLine: "standard" }],
  examples: [{ text: "info", match: true }, { text: "bye", match: false }],
};
const created = (spec: object): Want => [["db shopRule.create", { storeId: "s1", spec }]];
const stored = (status: string) => () =>
  void (world.tables.shopRule = [{ id: "rule_000001", tenantId: "t1", storeId: "s1", name: "Price rule", sentence: "", status, version: 1, priority: 100, spec: RULE_B, specHash: "x", createdAt: new Date(), updatedAt: new Date(), store: { name: "Shop A", igUsername: null } }]);

const ROWS: Row[] = [
  // Comments
  ["reply_to_comment", { platform: "FB", comment: C, text: "Thank you", request_id: "r1" }, [["replyToCommentAction", ["FB", C, "Thank you", "111"]]]],
  ["reply_to_comment", { platform: "IG", comment: C, text: "Thank you" }, [["replyToCommentAction", ["IG", C, "Thank you", "222"]]]],
  ["hide_comment", { platform: "FB", comment: C, hidden: true, request_id: "r2" }, [["setCommentHiddenAction", ["FB", C, true, "111"]]]],
  ["hide_comment", { platform: "IG", comment: C, hidden: false }, [["setCommentHiddenAction", ["IG", C, false, "222"]]]],
  ["private_reply", { platform: "FB", comment: C, text: "Hi", facebook_account: "112", request_id: "r3" }, [["POST facebook/112/messages as 112", { recipient: { comment_id: C }, message: { text: "Hi" } }]]],
  ["private_reply", { platform: "IG", comment: C, text: "Hi", instagram_account: "223" }, [["POST instagram/223/messages as 223", { recipient: { comment_id: C }, message: { text: "Hi" } }]]],
  ["like_page_comment", { comment: C, facebook_account: "112", request_id: "r4" }, [[`POST facebook/${C}/likes as 112`]]],
  ["edit_page_comment", { comment: C, text: "Fixed", facebook_account: "112", request_id: "r5" }, [[`POST facebook/${C} as 112`, { message: "Fixed" }]]],
  ["comment_on_instagram_post", { post: POST, text: "Nice", instagram_account: "223", request_id: "r6" }, [[`POST instagram/${POST}/comments as 223`, { message: "Nice" }]]],
  ["set_instagram_comments", { post: POST, enabled: true, instagram_account: "223", request_id: "r7" }, [[`POST instagram/${POST} as 223`, { comment_enabled: "true" }]]],
  ["set_instagram_comments", { post: POST, enabled: false, instagram_account: "223" }, [[`POST instagram/${POST} as 223`, { comment_enabled: "false" }]]],
  ["delete_instagram_comment", { comment: C, instagram_account: "223", request_id: "r8" }, [["deleteCommentAction", ["IG", C, "223"]]], { shows: /how much\?/ }],
  ["reply_to_instagram_mention", { post: POST, text: "Thanks", instagram_account: "223", request_id: "r9" }, [["POST instagram/223/mentions as 223", { media_id: POST, message: "Thanks" }]]],
  ["reply_to_instagram_mention", { comment: POST, text: "Thanks", instagram_account: "223" }, [["POST instagram/223/mentions as 223", { comment_id: POST, message: "Thanks" }]]],
  ["block_page_user", { comment: C, facebook_account: "112", request_id: "r10" }, [["POST facebook/112/blocked as 112", { user: "9000000001" }]], { shows: /Buyer would be blocked/ }],
  ["block_page_user", { conversation: "conv-fb", unblock: true }, [["DELETE facebook/111/blocked?user=9000000002 as 111"]], { shows: /unblocked/ }],
  ["block_page_user", { conversation: "conv-fb", unblock: false }, [["POST facebook/111/blocked as 111", { user: "9000000002" }]], { shows: /would be blocked/ }],
  [
    "reply_to_comments",
    { platform: "FB", items: [{ comment: C, text: "Thanks", from: "Buyer" }], publicText: "Hello", privateText: "Details", like: true, facebook_account: "112", request_id: "r11" },
    [["db commentBatch.create", { platform: "FB", accountId: "112", items: [{ comment: C, author: "Buyer", publicText: "Thanks", privateText: "Details", like: true }] }]],
  ],
  ["reply_to_comments", { platform: "IG", items: [{ comment: C }, { comment: "111_900101", text: "Sure" }], publicText: "Hello", like: false, instagram_account: "223" }, [["db commentBatch.create", { platform: "IG", accountId: "223", items: [{ comment: C, publicText: "Hello" }, { comment: "111_900101", publicText: "Sure" }] }]]],

  // Messages on Messenger, Instagram and WhatsApp
  ["send_message", { platform: "FB", conversation: "conv-fb", text: "Hello", request_id: "m1" }, [["sendMessageAction", ["FB", "9000000002", "Hello", "111"]]]],
  ["send_message", { platform: "IG", conversation: "conv-ig", text: "Hello", quick_replies: [{ title: "Yes", payload: "Y" }, { title: "No" }] }, [["sendMessageAction", ["IG", "9000000003", "Hello", "222", [{ title: "Yes", payload: "Y" }, { title: "No" }]]]]],
  ["send_message", { platform: "WA", conversation: WA, text: "Hello" }, [["sendWhatsAppAction", ["buyer-wa", "Hello"]]]],
  ["send_message", { platform: "WA", conversation: WA, text: "Pick", quick_replies: [{ title: "One" }, { title: "Two", payload: "2" }] }, [["sendWhatsAppButtonsAction", ["buyer-wa", "Pick", [{ title: "One" }, { title: "Two", id: "2" }]]]]],
  // WhatsApp takes three buttons: a fourth must be refused, not left out.
  ["send_message", { platform: "WA", conversation: WA, text: "Pick", quick_replies: [{ title: "One" }, { title: "Two" }, { title: "Three" }, { title: "Four" }] }, /3|three/i],
  [
    "send_message",
    { platform: "FB", conversation: "conv-fb", media_id: "pic", text: "Look" },
    [
      ["POST facebook/111/messages as 111", { message: { attachment: { type: "image", payload: { url: PIC } } } }],
      ["sendMessageAction", ["FB", "9000000002", "Look", "111"]],
    ],
  ],
  ["send_message", { platform: "IG", conversation: "conv-ig", media_url: CLIP }, [["POST instagram/222/messages as 222", { message: { attachment: { type: "video", payload: { url: CLIP } } } }]]],
  ["send_message", { platform: "IG", conversation: "conv-ig", ig_post: POST }, [["POST instagram/222/messages as 222", { message: { attachment: { type: "MEDIA_SHARE", payload: { id: POST } } } }]]],
  ["send_message", { platform: "WA", conversation: WA, media_id: "pic", text: "Look" }, [[wa, { type: "image", image: { link: PIC, caption: "Look" } }]]],
  ["react_to_message", { platform: "FB", conversation: "conv-fb", reaction: "\u{1F44D}", remove: false, facebook_account: "112", request_id: "m2" }, [["POST facebook/112/messages as 112", { sender_action: "react", payload: { message_id: "mid.in", reaction: "\u{1F44D}" } }]]],
  ["react_to_message", { platform: "IG", conversation: "conv-ig", remove: true, instagram_account: "223" }, [["POST instagram/223/messages as 223", { sender_action: "unreact", payload: { message_id: "mid.in" } }]]],
  ["send_typing_or_seen", { platform: "FB", conversation: "conv-fb", action: "seen", facebook_account: "112", request_id: "m3" }, [["POST facebook/112/messages as 112", { sender_action: "mark_seen" }]]],
  ["send_typing_or_seen", { platform: "IG", conversation: "conv-ig", action: "typing_on", instagram_account: "223" }, [["POST instagram/223/messages as 223", { sender_action: "typing_on" }]]],
  ["send_typing_or_seen", { platform: "IG", conversation: "conv-ig", action: "typing_off" }, [["POST instagram/222/messages as 222", { sender_action: "typing_off" }]]],
  ["send_shop_location", { conversation: WA, request_id: "m4" }, [[wa, { type: "location", location: { latitude: "36.190000", longitude: "44.000000", name: "Main street" } }]]],
  ["set_shop_location", { location: "36.19, 44.01", place: "Near the park", request_id: "m5" }, [["db store.update", { shopLat: 36.19, shopLng: 44.01, shopPlace: "Near the park" }]]],

  // WhatsApp
  ["send_whatsapp_template", { conversation: WA, name: "order_update", language: "ar", values: ["7"], request_id: "w1" }, [[wa, { template: { name: "order_update", language: { code: "ar" }, components: [{ type: "body", parameters: [{ type: "text", text: "7" }] }] } }]]],
  [
    "send_whatsapp_interactive",
    { conversation: WA, kind: "list", body: "Choose", button: "Open", rows: [{ title: "Red", description: "Warm", id: "red" }, { title: "Blue", id: "blue" }], header: "Colours", footer: "Shop", request_id: "w2" },
    [[wa, { interactive: { type: "list", header: { type: "text", text: "Colours" }, body: { text: "Choose" }, footer: { text: "Shop" }, action: { button: "Open", sections: [{ rows: [{ id: "red", title: "Red", description: "Warm" }, { id: "blue", title: "Blue" }] }] } } }]],
  ],
  // A link the owner did not write never leaves through an AI app, and the refusal says so; our own site's does.
  ["send_whatsapp_interactive", { conversation: WA, kind: "cta_url", body: "Our menu", button: "Open", url: LINK }, /Nothing was sent: [\s\S]*not saved as the owner's own[\s\S]*\/app\/links\?add=/],
  ["send_whatsapp_interactive", { conversation: WA, kind: "cta_url", body: "Our menu", button: "Open", url: "https://gituas.com/menu" }, [[wa, { interactive: { type: "cta_url", action: { parameters: { display_text: "Open", url: "https://gituas.com/menu" } } } }]]],
  ["send_whatsapp_interactive", { conversation: WA, kind: "location_request", body: "Where are you?" }, [[wa, { interactive: { type: "location_request_message", body: { text: "Where are you?" } } }]]],
  // The same for a number; the workspace's own goes out.
  ["send_whatsapp_extra", { conversation: WA, kind: "contact", contact_name: "Front desk", contact_phone: PHONE }, /Nothing was sent: [\s\S]*not saved as the owner's own[\s\S]*\/app\/links\?add=/],
  ["send_whatsapp_extra", { conversation: WA, kind: "contact", contact_name: "Front desk", contact_phone: PHONE, request_id: "w3" }, [[wa, { type: "contacts", contacts: [{ name: { formatted_name: "Front desk" }, phones: [{ phone: PHONE }] }] }]], { before: () => void (world.tables.tenant![0].whatsappNumber = PHONE) }],
  ["send_whatsapp_extra", { conversation: WA, kind: "sticker", media_id: "sticker" }, [[wa, { type: "sticker", sticker: { link: "https://files.example.com/merchant/t1/sticker.webp" } }]]],
  ["send_whatsapp_extra", { conversation: WA, kind: "reaction", emoji: "\u{1F44D}" }, [[wa, { type: "reaction", reaction: { message_id: "wamid.in1", emoji: "\u{1F44D}" } }]]],
  ["send_whatsapp_extra", { conversation: WA, kind: "reply", text: "Yes" }, [[wa, { type: "text", context: { message_id: "wamid.in1" }, text: { body: "Yes" } }]]],
  ["block_whatsapp_user", { conversation: WA, action: "block", request_id: "w4" }, [["POST facebook/333/block_users as 333", { block_users: [{ user: "buyer-wa" }] }]], { shows: /\bblock/i }],
  ["block_whatsapp_user", { conversation: WA, action: "unblock" }, [["DELETE facebook/333/block_users as 333", { block_users: [{ user: "buyer-wa" }] }]], { shows: /unblock/i }],
  ["create_whatsapp_qr", { message: "Hello shop", format: "SVG", request_id: "w5" }, [["POST facebook/333/message_qrdls as 333", { prefilled_message: "Hello shop", generate_qr_image: "SVG" }]]],
  ["create_whatsapp_qr", { message: "Hello shop", format: "PNG" }, [["POST facebook/333/message_qrdls as 333", { generate_qr_image: "PNG" }]]],
  ["request_whatsapp_phone", { conversation: WA, request_id: "w6" }, [["requestContactInfoAction", ["buyer-wa"]]]],
  ["set_whatsapp_profile", { about: "Shoes", address: "Main street", description: "A shoe shop", vertical: "RETAIL", request_id: "w7" }, [["POST facebook/333/whatsapp_business_profile as 333", { about: "Shoes", address: "Main street", description: "A shoe shop", vertical: "RETAIL" }]]],
  // Refused with the reason: an e-mail address cannot be saved on /app/links, and a website passes only once the owner saved it there.
  ["set_whatsapp_profile", { email: "a@example.com" }, /links, phone numbers/],
  ["set_whatsapp_profile", { websites: [LINK] }, /links, phone numbers/],
  ["set_whatsapp_ice_breakers", { prompts: ["Price?"], commands: [{ name: "price", hint: "Ask the price" }], request_id: "w8" }, [["POST facebook/333/conversational_automation as 333", { prompts: ["Price?"], commands: [{ command_name: "price", command_description: "Ask the price" }] }]]],
  [
    "create_whatsapp_template",
    {
      name: "promo_one",
      language: "en_US",
      category: "MARKETING",
      header: "text",
      header_text: "News {{1}}",
      header_example: "today",
      body: "Hello {{1}}, welcome",
      examples: { "1": "friend" },
      footer: "Reply STOP",
      buttons: [{ type: "quick_reply", text: "Yes" }, { type: "url", text: "Open", value: "https://example.com/a/{{1}}", example: "https://example.com/a/1" }, { type: "phone", text: "Call", value: PHONE }],
      request_id: "t1",
    },
    [
      [
        templates,
        {
          name: "promo_one",
          language: "en_US",
          category: "MARKETING",
          components: [
            { type: "HEADER", format: "TEXT", text: "News {{1}}", example: { header_text: ["today"] } },
            { type: "BODY", text: "Hello {{1}}, welcome", example: { body_text: [["friend"]] } },
            { type: "FOOTER", text: "Reply STOP" },
            { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes" }, { type: "URL", text: "Open", url: "https://example.com/a/{{1}}", example: ["https://example.com/a/1"] }, { type: "PHONE_NUMBER", text: "Call", phone_number: PHONE.slice(1) }] },
          ],
        },
      ],
    ],
  ],
  ["create_whatsapp_template", { name: "promo_two", language: "ar", category: "UTILITY", header: "none", body: "Ready now" }, [[templates, { language: "ar", category: "UTILITY", components: [{ type: "BODY", text: "Ready now" }] }]]],
  ["create_whatsapp_template", { name: "promo_img", language: "en", category: "UTILITY", header: "IMAGE", header_file: "pic", body: "Ready now" }, [[templates, { language: "en", ...header("IMAGE") }]]],
  ["create_whatsapp_template", { name: "promo_vid", language: "tr", category: "UTILITY", header: "VIDEO", header_file: "clip", body: "Ready now" }, [[templates, { language: "tr", ...header("VIDEO") }]]],
  ["create_whatsapp_template", { name: "promo_doc", language: "fa", category: "UTILITY", header: "DOCUMENT", header_file: "doc", body: "Ready now" }, [[templates, { language: "fa", ...header("DOCUMENT") }]]],
  [
    "edit_whatsapp_template",
    { template_id: "tpl1", header: "text", header_text: "News {{1}}", header_example: "today", body: "Order {{1}} is ready", examples: { "1": "7" }, footer: "Thanks", buttons: [{ type: "quick_reply", text: "Ok" }, { type: "url", text: "Open", value: "https://example.com/a/{{1}}", example: "https://example.com/a/1" }, { type: "phone", text: "Call", value: PHONE }], request_id: "t2" },
    [["POST facebook/tpl1 as 333", { components: [{ type: "HEADER", text: "News {{1}}" }, { type: "BODY", text: "Order {{1}} is ready", example: { body_text: [["7"]] } }, { type: "FOOTER", text: "Thanks" }, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Ok" }, { type: "URL", url: "https://example.com/a/{{1}}", example: ["https://example.com/a/1"] }, { type: "PHONE_NUMBER", phone_number: PHONE.slice(1) }] }] }]],
  ],
  ["edit_whatsapp_template", { template_id: "tpl1", header: "IMAGE", header_file: "pic", body: "Ready now" }, [["POST facebook/tpl1 as 333", header("IMAGE")]]],
  ["edit_whatsapp_template", { template_id: "tpl1", header: "VIDEO", header_file: "clip", body: "Ready now" }, [["POST facebook/tpl1 as 333", header("VIDEO")]]],
  ["edit_whatsapp_template", { template_id: "tpl1", header: "DOCUMENT", header_file: "doc", body: "Ready now" }, [["POST facebook/tpl1 as 333", header("DOCUMENT")]]],
  ["edit_whatsapp_template", { template_id: "tpl1", header: "none", body: "Ready now" }, [["POST facebook/tpl1 as 333", { components: [{ type: "BODY", text: "Ready now" }] }]]],
  ["delete_whatsapp_template", { template_id: "tpl1", request_id: "t3" }, [["DELETE facebook/444/message_templates?name=order_update&hsm_id=tpl1 as 333"]], { shows: /order_update/ }],

  // Order notices
  [
    "set_order_notices",
    { enabled: true, confirmed: notice("order"), shipped: notice("customer"), delivered: null, request_id: "n1" },
    [["db store.update", { orderNotices: { enabled: true, events: expect.toSatisfy((e: object) => Object.keys(e).sort().join() === "CONFIRMED,SENT") } }]],
  ],
  ["set_order_notices", { enabled: false, delivered: notice("product") }, [["db store.update", { orderNotices: { enabled: false, events: saved("DELIVERED", "product") } }]]],
  ["set_order_notices", { enabled: true, confirmed: full, shipped: full, delivered: full }, [["db store.update", { orderNotices: { events: { CONFIRMED: savedFull, SENT: savedFull, DELIVERED: savedFull } } }]]],
  ...["price", "total", "address", "city"].map((d): Row => ["set_order_notices", { confirmed: notice(d) }, [["db store.update", { orderNotices: { events: saved("CONFIRMED", d) } }]]]),
  ["send_order_notice", { order_id: "o1", status: "confirmed", request_id: "n2" }, [[wa, { type: "template" }], ["db orderNotice.create", { status: "CONFIRMED" }]]],
  ["send_order_notice", { order_id: "o1", status: "shipped" }, [[wa], ["db orderNotice.create", { status: "SENT" }]], { before: orderIs("SENT") }],
  ["send_order_notice", { order_id: "o1", status: "delivered" }, [[wa], ["db orderNotice.create", { status: "DELIVERED" }]], { before: orderIs("DELIVERED") }],

  // Menus and the Page
  [
    "set_ice_breakers",
    { ice_breakers: [...ASK, { question: "Delivery?" }], instagram_account: "223", request_id: "p1" },
    [["POST instagram/223/messenger_profile as 223", { ice_breakers: [{ call_to_actions: [{ question: "Price?", payload: "PRICE" }, { question: "Delivery?" }] }] }]],
  ],
  ["set_persistent_menu", { persistent_menu: MENU, instagram_account: "223", request_id: "p2" }, [["POST instagram/me/messenger_profile as 223", { persistent_menu: [{ call_to_actions: MENU }] }]]],
  [
    "set_messenger_profile",
    { get_started: { enabled: true, payload: "GO" }, greeting: "Welcome", ice_breakers: ASK, persistent_menu: MENU, facebook_account: "112", request_id: "p3" },
    [["POST facebook/112/messenger_profile as 112", { get_started: { payload: "GO" }, greeting: [{ text: "Welcome" }], ice_breakers: [{ call_to_actions: ASK }], persistent_menu: [{ call_to_actions: MENU }] }]],
  ],
  ["set_messenger_profile", { get_started: { enabled: false }, facebook_account: "111" }, [["DELETE facebook/111/messenger_profile as 111", { fields: ["get_started"] }]]],
  // Two Pages (or two Instagram accounts) and none named: it asks, it never picks one.
  ["set_messenger_profile", { greeting: "Welcome" }, /several Facebook/i],
  ["update_page_info", { about: "Shoes" }, /several Facebook/i],
  ["set_ice_breakers", { ice_breakers: ASK }, /several [\s\S]*Instagram accounts/i],
  ["set_persistent_menu", { persistent_menu: MENU }, /several [\s\S]*Instagram accounts/i],
  [
    "update_page_info",
    { about: "Shoes", description: "A shoe shop", phone: PHONE, website: LINK, emails: ["a@example.com"], hours: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => ({ day, open: "09:00", close: "17:00" })), facebook_account: "112", request_id: "p4" },
    [
      [
        "POST facebook/112 as 112",
        {
          about: "Shoes",
          description: "A shoe shop",
          phone: PHONE,
          website: LINK,
          emails: '["a@example.com"]',
          hours: JSON.stringify(Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].flatMap((d) => [[`${d}_1_open`, "09:00"], [`${d}_1_close`, "17:00"]]))),
        },
      ],
    ],
  ],

  // Links, files and the playbook
  ...["facebook", "instagram", "tiktok", "youtube", "whatsapp"].map((p): Row => ["get_connect_link", { platform: p }, [["db mcpLink.create", { purpose: "connect", payload: { platform: p } }]], { before: () => void (world.tables.oAuthCredential = []) }]),
    ["get_upload_link", { kind: "image" }, [["db mcpLink.create", { purpose: "upload", payload: { kind: "image" } }]]],
  ["get_upload_link", { kind: "video" }, [["db mcpLink.create", { purpose: "upload", payload: { kind: "video" } }]]],
  ["add_file_from_url", { urls: ["https://example.com/a.png"] }, [["db mcpMedia.create", { kind: "image" }]]],
  ["add_chat_files", { files: [{ download_url: "https://example.com/a.png", file_id: "f1" }] }, [["db mcpMedia.create", { kind: "image" }]]],
  ["reset_shop_playbook", { request_id: "k1" }, [["db shopPlaybook.upsert", { storeId: "s1" }]]],

  // Rules
  ["create_rule", { spec: RULE_A, shop: "Shop A", request_id: "u1" }, created(RULE_A), { shows: /Hello/ }],
  ["create_rule", { spec: RULE_B }, created(RULE_B), { shows: /Remind me/ }],
  ["create_rule", { spec: RULE_C }, created({ name: "One post", trigger: { posts: [{ id: FB_POST, platform: "META_FACEBOOK" }] } }), { shows: /800100|A post/ }],
  ["create_rule", { spec: { ...RULE_C, trigger: { ...RULE_C.trigger, platforms: ["META_INSTAGRAM"], posts: [{ post: POST, platform: "META_INSTAGRAM" }] } } }, created({ trigger: { posts: [{ id: POST, platform: "META_INSTAGRAM" }] } }), { shows: /00000000001|A post/ }],
  ["create_rule", { spec: { ...RULE_A, actions: [...RULE_A.actions, { do: "pause_thread" }] } }, /cannot pause a conversation/],
  ["create_rule", { spec: { ...RULE_B, wait: { unansweredMinutes: 30 } } }, /cannot wait for a timer/],
  ["pause_rule", { rule: "rule_000001", request_id: "u2" }, [["db shopRule.updateMany", { status: "PAUSED" }]], { before: stored("ACTIVE") }],
  ["resume_rule", { rule: "rule_000001", request_id: "u3" }, [["db shopRule.updateMany", { status: "ACTIVE" }]], { before: stored("PAUSED"), shows: /Price rule|Remind me/ }],
  ["delete_rule", { rule: "rule_000001", request_id: "u4" }, [["db shopRule.updateMany", { status: "ARCHIVED" }]], { before: stored("ACTIVE"), shows: /Price rule|Remind me/ }],

  // Telegram
  ["send_telegram_message", { chat_id: "700", text: "Hello", quick_replies: ["Yes", "No"], keep_bot: true, request_id: "g1" }, [[tg("sendMessage"), { chat_id: "700", text: "Hello", reply_markup: { inline_keyboard: [[{ text: "Yes" }], [{ text: "No" }]] } }], ["db threadPause.deleteMany", { threadKey: "700" }]]],
  ["send_telegram_message", { chat_id: "700", text: "Hello", keep_bot: false }, [[tg("sendMessage"), { chat_id: "700", text: "Hello" }], ["db threadPause.upsert", { threadKey: "700" }]]],
  ["send_telegram_media", { chat_id: "700", media: "pic", kind: "image", caption: "Look", request_id: "g2" }, [[tg("sendPhoto"), { photo: PIC, caption: "Look" }]]],
  ["send_telegram_media", { chat_id: "700", media: "clip", kind: "video" }, [[tg("sendVideo"), { video: CLIP }]]],
  ["send_telegram_media", { chat_id: "700", media: "doc", kind: "document" }, [[tg("sendDocument"), { document: DOC }]]],
  ["send_telegram_location", { chat_id: "700", latitude: 36.2, longitude: 44.1, title: "Shop", address: "Main street", request_id: "g3" }, [[tg("sendVenue"), { latitude: 36.2, longitude: 44.1, title: "Shop", address: "Main street" }]]],
  ["react_telegram_message", { chat_id: "700", emoji: "\u{1F44D}", message: "m2", request_id: "g4" }, [[tg("setMessageReaction"), { chat_id: "700", message_id: 5, reaction: [{ type: "emoji", emoji: "\u{1F44D}" }] }]]],
  ["send_telegram_typing", { chat_id: "700", request_id: "g5" }, [[tg("sendChatAction"), { action: "typing" }]]],
  ["set_telegram_chat_bot", { chat_id: "700", mode: "on", request_id: "g6" }, [["db threadPause.deleteMany", { threadKey: "700" }]]],
  ["set_telegram_chat_bot", { chat_id: "700", mode: "rest", request_id: "g7" }, [["db threadPause.upsert", { threadKey: "700" }]]],
  ["set_telegram_chat_bot", { chat_id: "700", mode: "off", request_id: "g8" }, [["db threadPause.upsert", { threadKey: "700", until: null }]]],
  ["block_telegram_user", { chat_id: "700", action: "block", request_id: "g9" }, [["db telegramContact.upsert", { chatId: "700", ownerBlocked: true }]], { shows: /\bblock/i }],
  ["block_telegram_user", { chat_id: "700", action: "unblock" }, [["db telegramContact.upsert", { chatId: "700", ownerBlocked: false }]], { shows: /unblock/i }],
  [
    "post_telegram",
    { channels: ["ch1"], text: "News", silent: true, protect: true, pin: true, link_preview: false, split_caption: true, media_id: "pic", request_id: "g10" },
    [["publishForWorkspace", [{ id: "t1" }, { caption: "News", media: { url: PIC }, accounts: { TG: ["ch1"] }, telegram: { silent: true, protect: true, pin: true, linkPreview: false, splitCaption: true } }, expect.anything()]]],
  ],
  [
    "post_telegram",
    { text: "News", silent: false, protect: false, pin: false, link_preview: true, split_caption: false, media_url: PIC },
    [["publishForWorkspace", [{ id: "t1" }, { caption: "News", media: { url: PIC }, telegram: { silent: false, protect: false, pin: false, linkPreview: true, splitCaption: false } }, expect.anything()]]],
  ],
  ["post_telegram", { media_ids: ["pic", "clip"] }, [["publishForWorkspace", [{ id: "t1" }, { mediaList: [{ url: PIC }, { url: CLIP }] }, expect.anything()]]]],
  [
    "schedule_telegram_post",
    { when: SOON, channels: ["ch1"], text: "Later", silent: true, protect: true, pin: true, link_preview: false, split_caption: true, media_id: "pic", request_id: "g11" },
    later({ caption: "Later", media: { url: PIC }, accounts: { TG: ["ch1"] }, telegram: { silent: true, protect: true, pin: true, linkPreview: false, splitCaption: true } }),
  ],
  [
    "schedule_telegram_post",
    { when: SOON, text: "Later", silent: false, protect: false, pin: false, link_preview: true, split_caption: false, media_url: PIC },
    later({ caption: "Later", media: { url: PIC }, telegram: { silent: false, protect: false, pin: false, linkPreview: true, splitCaption: false } }),
  ],
  ["schedule_telegram_post", { when: SOON, media_ids: ["pic", "clip"] }, later({ mediaList: [{ url: PIC }, { url: CLIP }] })],
  ["edit_telegram_post", { post: "tp1", text: "New words", request_id: "g12" }, [[tg("editMessageCaption"), { message_id: 7, caption: "New words" }]], { shows: /New words/ }],
  ["delete_telegram_post", { post: "tp1", request_id: "g13" }, [[tg("deleteMessage"), { message_id: 7 }]], { shows: /deleted/ }],
  ["pin_telegram_post", { post: "tp1", silent: true, request_id: "g14" }, [[tg("pinChatMessage"), { message_id: 7, disable_notification: true }]]],
  ["pin_telegram_post", { post: "tp1", silent: false }, [[tg("pinChatMessage"), { disable_notification: false }]]],
  ["unpin_telegram_post", { post: "tp1", request_id: "g15" }, [[tg("unpinChatMessage"), { message_id: 7 }]]],
  [
    "send_telegram_poll",
    { channel: "ch1", question: "Which?", options: ["Red", "Blue"], anonymous: true, quiz: true, correct_option: 2, explanation: "Because", silent: true, protect: true, request_id: "g16" },
    [[tg("sendPoll"), { question: "Which?", options: [{ text: "Red" }, { text: "Blue" }], is_anonymous: true, type: "quiz", correct_option_id: 1, explanation: "Because", disable_notification: true, protect_content: true }]],
  ],
  ["send_telegram_poll", { channel: "ch1", question: "Which?", options: ["Red", "Blue"], anonymous: false, quiz: false, silent: false, protect: false }, [[tg("sendPoll"), { is_anonymous: false }]]],
  ["set_telegram_profile", { language: "ar", name: "Shop A", short: "Shoes", description: "A shoe shop", request_id: "g17" }, [[tg("setMyName"), { name: "Shop A", language_code: "ar" }], [tg("setMyShortDescription"), { short_description: "Shoes" }], [tg("setMyDescription"), { description: "A shoe shop" }]]],
  ["set_telegram_profile", { language: "en", name: "Shop A" }, [[tg("setMyName"), { language_code: "en" }]]],
  ["set_telegram_profile", { language: "default", name: "Shop A" }, [[tg("setMyName"), { language_code: "" }]]],
  ["fill_telegram_profile_from_shop", { request_id: "g18" }, [[tg("setMyName"), { name: "Shop A" }]]],
  ["set_telegram_commands", { language: "ar", commands: [{ command: "price", description: "Ask the price" }], request_id: "g19" }, [[tg("setMyCommands"), { commands: [{ command: "price", description: "Ask the price" }], language_code: "ar" }]]],
  ["set_telegram_commands", { language: "en", commands: [] }, [[tg("deleteMyCommands"), { language_code: "en" }]]],
  ["set_telegram_commands", { language: "default", commands: [{ command: "price", description: "Ask" }] }, [[tg("setMyCommands"), { language_code: "" }]]],
  ["set_telegram_menu_button", { mode: "commands", request_id: "g20" }, [[tg("setChatMenuButton"), { menu_button: { type: "commands" } }]]],
  ["set_telegram_photo", { media: "pic", remove: false, request_id: "g21" }, [[tg("setMyProfilePhoto")]]],
  ["set_telegram_photo", { remove: true }, [[tg("removeMyProfilePhoto")]]],
  ["set_telegram_welcome", { text: "Welcome", request_id: "g22" }, [["db store.update", { tgWelcome: "Welcome" }]]],
  ["add_telegram_channel", { channel: "@new_channel", request_id: "q50" }, [[tg("getChat"), { chat_id: "@new_channel" }], ["db telegramChat.upsert", { username: "new_channel" }]]],
  ["remove_telegram_channel", { channel: "ch1", request_id: "q44" }, [["db telegramChat.deleteMany", { id: "ch1" }]]],
  ["set_telegram_channel_autopost", { channel: "ch1", on: true, request_id: "q60" }, [["db telegramChat.updateMany", { autopost: true }]]],
  ["set_telegram_channel_autopost", { channel: "ch1", on: false }, [["db telegramChat.updateMany", { autopost: false }]]],
  ["set_telegram_order_notices", { on: true, request_id: "q41" }, [["db store.update", { tgOrderNotices: true }]]],
  ["set_telegram_order_notices", { on: false }, [["db store.update", { tgOrderNotices: false }]]],
  ["repair_telegram_webhook", {request_id: "q29"}, [[tg("setWebhook")]]],
  ["set_telegram_owner_alerts", { needs_you: true, order: true, fault: true, plan: true, request_id: "q85" }, [["db store.update", { tgOwnerAlerts: { needs_you: true, order: true, fault: true, plan: true } }]]],
  ["set_telegram_owner_alerts", { needs_you: false, order: false, fault: false, plan: false }, [["db store.update", { tgOwnerAlerts: { needs_you: false, order: false, fault: false, plan: false } }]]],
  ["set_telegram_owner_alerts", { unlink: true }, [["db store.updateMany", { tgOwnerChatId: null }]]],
  ["get_telegram_owner_link", {}, [["db store.update"]]],
];

// Options that need no row of their own.
const NO_ROW: Record<string, string> = {
  "add_chat_files.files[].mime_type": "the chat app's hint: the type is read from the file's own bytes",
  "add_chat_files.files[].file_name": "the chat app's hint: Gituas names the stored file",
  "create_rule.spec.trigger.posts[].also": "filled by Gituas from the post it finds",
  "create_rule.spec.trigger.posts[].at": "filled by Gituas from the post it finds",
};
// Tools of this group with no rows yet. This list may only shrink.
const NOT_COVERED: string[] = [];
// Another test file has these.
const POSTING = ["post_now", "schedule_post", "post_instagram", "post_facebook_geo", "post_tiktok", "post_youtube", "set_youtube_thumbnail", "edit_facebook_post", "delete_facebook_post"];
// A refusal of our own safety nets: the person cannot do anything about it.
const INTERNAL = /Those arguments do not fit this tool|Something went wrong|was not applied|could not be applied/i;

// Objects must hold at least what the row says; lists must be the same length.
const part = (x: unknown): unknown => {
  if (Array.isArray(x)) return x.map(part);
  if (!x || typeof x !== "object" || "asymmetricMatch" in x) return x;
  return expect.objectContaining(Object.fromEntries(Object.entries(x).map(([k, v]) => [k, part(v)])));
};

/** The same call with one argument changed, one call per argument (request_id is not part of what was approved). */
const changed = (args: Record<string, unknown>): Record<string, unknown>[] =>
  Object.entries(args)
    .filter(([k]) => k !== "request_id")
    .map(([k, v]) => ({ ...args, [k]: typeof v === "boolean" ? !v : typeof v === "number" ? v + 1 : Array.isArray(v) ? [...v, ...v] : `${String(v)}1` }));

async function problemOf([name, args, want, more]: Row): Promise<string | null> {
  seed();
  more?.before?.();
  world.calls.length = 0;
  const tool = all.find((t) => t.name === name)!;
  let res = await tool.run(args, { auth });
  const token = res.text.match(/confirm_token "([^"]+)"/)?.[1] ?? res.text.match(/"confirm_token":"([^"]+)"/)?.[1];
  const label = `${name} ${JSON.stringify(args).slice(0, 120)}`;
  if (token) {
    if (world.calls.length) return `${label}: the first call already changed something (${world.calls[0].to})`;
    if (!more?.shows?.test(res.text)) return `${label}: the first call did not show ${more?.shows}: ${res.text.slice(0, 200)}`;
    // A yes is for exactly what was shown: the token must not do it with anything changed.
    for (const other of changed(args)) {
      await tool.run({ ...other, confirm_token: token }, { auth });
      if (world.calls.length) return `${label}: the token also approved ${JSON.stringify(other).slice(0, 160)}`;
    }
    res = await tool.run({ ...args, confirm_token: token }, { auth });
  }
  const got = `${res.text.slice(0, 160)} | ${world.calls.map((c) => `${c.to} ${JSON.stringify(c.with)}`.slice(0, 200)).join(" ; ")}`;
  if (want instanceof RegExp) return res.isError && want.test(res.text) && !INTERNAL.test(res.text) && !world.calls.length ? null : `${label}: wanted a refusal ${want}, got ${got}`;
  if (res.isError) return `${label}: refused: ${got}`;
  for (const [to, body] of want) {
    try {
      expect(world.calls).toContainEqual(body === undefined ? expect.objectContaining({ to }) : { to, with: part(body) });
    } catch {
      return `${label}: ${to} did not get ${JSON.stringify(body)?.slice(0, 200)}: ${got}`;
    }
  }
  return null;
}

// --- the guard: every tool, option and value of the group has a row -----------------------------------------------------------

type Schema = { properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[]; oneOf?: Schema[]; enum?: unknown[]; const?: unknown; type?: string };

/** Every option a schema offers ("tool.key", "tool.key=value", "tool.list[].key"); with a value, the ones that value uses. */
function options(schema: Schema, path: string, out: Set<string>, value?: unknown, used = false): Set<string> {
  if (used && value === undefined) return out;
  for (const s of [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])]) options(s, path, out, value, used);
  const values = schema.enum ?? (schema.const !== undefined ? [schema.const] : schema.type === "boolean" ? [true, false] : []);
  for (const v of values) if (!used || v === value) out.add(`${path}=${String(v)}`);
  for (const [key, s] of Object.entries(schema.properties ?? {})) {
    const v = (value as Record<string, unknown> | undefined)?.[key];
    if (used && v === undefined) continue;
    out.add(`${path}.${key}`);
    options(s, `${path}.${key}`, out, v, used);
  }
  if (schema.items) {
    if (!used) options(schema.items, `${path}[]`, out);
    else if (Array.isArray(value)) for (const v of value) options(schema.items, `${path}[]`, out, v, true);
  }
  return out;
}

const schemaOf = (name: string) => z.toJSONSchema(z.object(all.find((t) => t.name === name)!.inputSchema), { io: "input", unrepresentable: "any" }) as Schema;
const group = all.filter((t) => t.annotations.readOnlyHint === false && !POSTING.includes(t.name)).map((t) => t.name);

describe("every option of the MCP write tools that reach customers", () => {
  // One test a row: a new fault must not hide behind an old red one.
  it.each(ROWS.map((r, i) => [r[0], i, r] as const))("%s, row %i", { timeout: 30_000 }, async (_name, _i, row) => {
    expect(await problemOf(row)).toBeNull();
  });

  it("has a row for every tool, option and value", () => {
    const missing: string[] = [];
    for (const name of group) {
      if (NOT_COVERED.includes(name)) continue;
      const schema = schemaOf(name);
      const rows = ROWS.filter((r) => r[0] === name);
      if (!rows.length) missing.push(name);
      const used = new Set<string>();
      for (const [, args, , more] of rows) options(schema, name, used, more?.shows ? { ...args, confirm_token: "x" } : args, true);
      for (const o of options(schema, name, new Set())) if (!used.has(o) && !(o in NO_ROW)) missing.push(o);
    }
    expect(missing).toEqual([]);
    for (const name of NOT_COVERED) expect(ROWS.some((r) => r[0] === name), `${name} has rows now: take it off NOT_COVERED`).toBe(false);
  });
});
