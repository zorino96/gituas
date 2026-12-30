import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ChatGPT's directory plugin (a client that returns to chatgpt.com/connector/oauth/<id>) is shown a strict face: openai-plugin.ts. A connector
// added by its address, Claude and every other app are not. Both faces are driven through the real /mcp route with the real tools; only the
// database, the platform reads and the money meter are replaced.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  grants: [] as Row[],
  clients: [] as Row[],
  rows: {} as Record<string, Record<string, (a: any) => unknown>>,
  connected: false,
  waChat: false,
  charged: 0,
  wrote: [] as string[],
}));

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => {
  // Whatever a test does not set answers empty, so every tool can be called.
  const empty: Record<string, unknown> = { findMany: [], groupBy: [], findFirst: null, findUnique: null, count: 0, upsert: { count: 1 }, update: {}, updateMany: { count: 0 }, deleteMany: { count: 0 }, create: { id: "new1" }, aggregate: { _count: 0, _sum: {} } };
  const model = (name: string) =>
    new Proxy({}, {
      get: (_, method: string) => async (a: Row) => {
        if (/^(create|update|updateMany|upsert|delete|deleteMany)$/.test(method)) h.wrote.push(`${name}.${method}`);
        const set = h.rows[name]?.[method];
        return set ? set(a) : (empty[method] ?? null);
      },
    });
  const db: any = new Proxy({}, { get: (_, p: string) => (p === "then" ? undefined : p === "$transaction" ? async (x: any) => (typeof x === "function" ? x(db) : Promise.all(x)) : p.startsWith("$") ? async () => [] : model(p)) });
  return { db };
});
const account = (on: boolean) => (on ? { connected: true, name: "My Page", accountId: "p1" } : { connected: false });
vi.mock("@/app/app/data", async () => {
  const { chatById } = await import("../inbox-more/by-id");
  const listed = async () => ({
    conversations: [{ id: "c1", platform: "FB", participantId: "x", participantName: "Sara", withinWindow: true, updatedAt: new Date().toISOString(), messages: [{ id: "m_voice", fromUs: false, text: "", createdAt: new Date().toISOString() }] }],
    errors: [],
    unreadable: 0,
  });
  return {
  loadAccountLists: async () => ({ META_FACEBOOK: h.connected ? [{ id: "p1", name: "My Page" }] : [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
  loadConnections: async () => ({ META_FACEBOOK: account(h.connected), META_INSTAGRAM: account(false), TIKTOK: account(false), YOUTUBE: account(false) }),
  loadConversations: listed,
  findChat: chatById(listed),
  loadPosts: async () => [],
  loadInsights: async () => ({ igMetrics: [] }),
  loadYouTube: async () => null,
  };
});
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/ai/render-spend", async (orig) => ({ ...(await orig<object>()), chargeRender: async () => (h.charged++, { ok: false }), refundRender: async () => undefined }));
vi.mock("@/lib/chat/tools/reads-wa-live", async (orig) => ({
  ...(await orig<object>()),
  readWhatsApp: async () => ({ state: "off" }),
  readWhatsAppChat: async () =>
    h.waChat
      ? { state: "ok", orderOpen: false, chat: { ref: "wa_1", buyerId: "9647700000000", name: "Sara", pausedAt: null, lastInboundAt: new Date().toISOString(), lastInboundText: "hi", lines: [{ id: "w1", from: "them", text: "[image] shoe", at: new Date().toISOString(), media: { type: "image", url: "https://files.example/w1.jpg" } }] } }
      : { state: "off" },
}));
vi.mock("@/lib/oauth/account-limit", async (orig) => ({ ...(await orig<object>()), accountUsage: async () => ({ cap: 2, have: {} }) }));

import { POST } from "@/app/mcp/route";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { readVoiceNotes } from "@/lib/chat/voice-read";
import { isOpenAiPlugin } from "@/lib/mcp/client-trust";
import { OPENAI_REFRESH_HINT } from "@/lib/mcp/file-hints";
import { PLUGIN_HINTS, PLUGIN_TOOL_WORDS, pluginText, UPLOAD_BOX_ASIDE, UPLOAD_BOX_SENTENCE } from "@/lib/mcp/openai-plugin";
import { resetRateForTests } from "@/lib/mcp/rate";
import { OWNER_ALERTS_SENTENCE, TELEGRAM_REFRESH_HINT } from "@/lib/mcp/telegram-hints";
import { sha256hex } from "@/lib/mcp/tokens";
import { appData, appWords, CHAT_ONLY, mcpSentence } from "@/lib/mcp/tools/sentences";
import { sanitizeDeep, sanitizeText } from "@/lib/chat/wrap";

const PLUGIN = "plugin";
const CONNECTOR = "connector";
const REDIRECTS: Record<string, string[]> = {
  [PLUGIN]: ["https://chatgpt.com/connector/oauth/abc123"],
  [CONNECTOR]: ["https://chatgpt.com/connector_platform_oauth_redirect"],
  claude: ["https://claude.ai/api/mcp/auth_callback"],
};
const ENV = { MCP_ENABLED: "1", AUTH_SECRET: "test-secret-for-link-signing-only", TELEGRAM_ENABLED: "1", TELEGRAM_OWNER_ALERTS: "1", PLAYBOOK_ENABLED: "1", SHOP_RULES_ENABLED: "1" };

async function rpc(app: string, method: string, params: unknown = {}): Promise<Row> {
  const r = await POST(new Request("https://gituas.com/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer gat_${app}_token` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  expect(r.status).toBe(200);
  const body = await r.json();
  return body.result ?? { rpcError: body.error };
}
const call = (app: string, name: string, args: Row = {}) => rpc(app, "tools/call", { name, arguments: args });
const textOf = (r: Row): string => (r.content ?? []).map((c: Row) => c.text ?? "").join("\n");
const listed = async (app: string): Promise<Map<string, Row>> => new Map((await rpc(app, "tools/list")).tools.map((t: Row) => [t.name, t]));
const INIT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } };

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) (saved[k] = process.env[k]), (process.env[k] = v);
  saved.MCP_TENANTS = process.env.MCP_TENANTS;
  delete process.env.MCP_TENANTS;
  h.connected = false;
  h.waChat = false;
  h.charged = 0;
  h.wrote = [];
  h.clients = Object.entries(REDIRECTS).map(([clientId, redirectUris]) => ({ clientId, redirectUris }));
  h.grants = Object.keys(REDIRECTS).map((app) => ({ id: `g_${app}`, clientId: app, accessHash: sha256hex(`gat_${app}_token`), userId: "u1", tenantId: "t1", scopes: "read post reply message", accessExpiresAt: new Date(Date.now() + 3_600_000), revokedAt: null }));
  h.rows = {
    mcpGrant: { findUnique: ({ where }) => h.grants.find((g) => g.accessHash === where.accessHash) ?? null },
    mcpClient: { findUnique: ({ where }) => h.clients.find((c) => c.clientId === where.clientId) ?? null },
    membership: { findFirst: () => ({ role: "OWNER", tenant: { kind: "MERCHANT" } }) },
    tenant: { findUnique: () => ({ kind: "MERCHANT", whatsappNumber: null, mcpPlan: null, mcpPaidUntil: null, gituasPlan: null, gituasPaidUntil: null }) },
    store: { findMany: () => [{ id: "s1", igUsername: "myshop", name: "My Shop", plan: "FREE" }] },
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] }), { headers: { "content-type": "application/json" } })));
  resetRateForTests();
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  vi.unstubAllGlobals();
});

describe("who is the plugin", () => {
  it("only chatgpt.com/connector/oauth/ over https, and not a client that also registered the connector address", () => {
    expect(isOpenAiPlugin(REDIRECTS[PLUGIN])).toBe(true);
    expect(isOpenAiPlugin([...REDIRECTS[PLUGIN], "https://platform.openai.com/apps-manage/oauth"])).toBe(true);
    for (const uris of [REDIRECTS[CONNECTOR], [...REDIRECTS[PLUGIN], ...REDIRECTS[CONNECTOR]], ["http://chatgpt.com/connector/oauth/a"], ["https://chatgpt.com.evil.example/connector/oauth/a"], ["https://a.chatgpt.com/connector/oauth/a"], ["https://openai.com/connector/oauth/a"], ["https://chatgpt.com/x/connector/oauth/a"], ["not a url"], []]) {
      expect(isOpenAiPlugin(uris), uris.join(" ")).toBe(false);
    }
  });
});

describe("what the plugin's tool list says", () => {
  it("states every side effect in the hints, and changes no other tool's hints", async () => {
    const [plugin, connector] = [await listed(PLUGIN), await listed(CONNECTOR)];
    expect([...plugin.keys()]).toEqual([...connector.keys()]);
    for (const name of ["read_message_file", "get_tiktok_boost_brief"]) {
      expect(connector.get(name)!.annotations.readOnlyHint, name).toBe(true);
      expect(plugin.get(name)!.annotations.readOnlyHint, name).toBe(false);
    }
    for (const name of ["get_tiktok_boost_brief", "schedule_post", "create_rule", "resume_rule", "pause_rule", "repair_telegram_webhook"]) expect(plugin.get(name)!.annotations.destructiveHint, name).toBe(true);
    for (const [name, t] of connector) expect(plugin.get(name)!.annotations, name).toEqual({ ...t.annotations, ...PLUGIN_HINTS[name], title: plugin.get(name)!.title });
    expect([...connector].filter(([name, t]) => plugin.get(name)!.title !== t.title).map(([name]) => name)).toEqual(["get_coming_soon"]);
  });

  it("every edit of one tool's description still finds its words", async () => {
    const [plugin, connector] = [await listed(PLUGIN), await listed(CONNECTOR)];
    for (const [name, edits] of Object.entries(PLUGIN_TOOL_WORDS)) {
      for (const [from] of edits) {
        const base = connector.get(name)!.description as string;
        expect(typeof from === "string" ? base.includes(from) : from.test(base), `${name}: ${from}`).toBe(true);
      }
      expect(plugin.get(name)!.description, name).not.toBe(connector.get(name)!.description);
    }
    expect(plugin.get("get_upload_link")!.description).not.toMatch(/token|upload API|api\/mcp\/upload/);
    expect(plugin.get("get_upload_link")!.description).toContain("add_chat_files copies it");
    expect(plugin.get("read_message_file")!.description).not.toMatch(/Read only\.$/);
    expect(plugin.get("read_message_file")!.description).toContain("It sends nothing.");
    expect(plugin.get("get_tiktok_boost_brief")!.description).toContain("A new plan is kept in the workspace");
    expect(plugin.get("list_conversations")!.description).not.toContain("media.url");
    expect(plugin.get("list_conversations")!.description).toContain("a voice note not yet heard is marked");
  });

  it("announces nothing: what waits for a platform is not available yet", async () => {
    const [plugin, connector] = [await listed(PLUGIN), await listed(CONNECTOR)];
    expect(JSON.stringify([...connector.values()])).toMatch(/coming soon/);
    expect(JSON.stringify([...plugin.values()])).not.toMatch(/coming[ -]soon/i);
    expect(plugin.get("schedule_post")!.description).toContain("Scheduling TikTok posts is not available in Gituas yet: for tiktok the result is the personal TikTok link");
    const answer = textOf(await call(PLUGIN, "get_coming_soon"));
    expect(answer).toContain("tell them it is not available yet and offer what works now");
    expect(answer).not.toMatch(/coming soon/i);
    expect(textOf(await call(CONNECTOR, "get_coming_soon"))).toMatch(/coming soon to Gituas/);
    expect(pluginText("New dresses are coming soon!")).toBe("New dresses are coming soon!"); // a buyer's or the shop's own words
  });

  it("has no count-limit talk and no 'the owner did not write', in descriptions or arguments", async () => {
    const [plugin, connector] = [await listed(PLUGIN), await listed(CONNECTOR)];
    const having = (map: Map<string, Row>, words: string) => [...map.values()].filter((t) => JSON.stringify(t).includes(words)).map((t) => t.name as string);
    expect(having(connector, "; paid plans have no count limit")).toEqual(expect.arrayContaining(["post_now", "schedule_post", "post_instagram", "post_youtube", "post_facebook_geo"]));
    expect(having(connector, "the owner did not write are removed")).toEqual(
      expect.arrayContaining(["post_now", "reply_to_comment", "send_message", "private_reply", "send_whatsapp_template", "edit_facebook_post", "edit_page_comment", "post_facebook_geo", "post_instagram", "post_youtube", "send_whatsapp_interactive", "send_whatsapp_extra", "reply_to_comments"]),
    );
    expect(JSON.stringify([...plugin.values()])).not.toMatch(/paid plans|no count limit|did not write|owner never/i);
    expect(plugin.get("post_now")!.description).toContain("that do not match the details saved for this shop are removed from the caption.");
    expect(plugin.get("send_whatsapp_interactive")!.inputSchema.properties.url.description).toContain("Links that do not match the details saved for this shop are removed.");
  });

  it("has no upload box: no UI metadata, no UI resource, nothing about a box in the result or the instructions", async () => {
    const plugin = (await listed(PLUGIN)).get("get_upload_link")!;
    expect(Object.keys(plugin._meta)).toEqual(["securitySchemes"]);
    expect((await listed(PLUGIN)).get("add_chat_files")!._meta["openai/fileParams"]).toEqual(["files"]);
    for (const app of [CONNECTOR, "claude"]) expect((await listed(app)).get("get_upload_link")!._meta.ui, app).toEqual({ resourceUri: "ui://gituas/upload-v1.html" });
    expect((await rpc(PLUGIN, "resources/list")).resources).toEqual([]);
    expect((await rpc(CONNECTOR, "resources/list")).resources).toHaveLength(1);

    const r = await call(PLUGIN, "get_upload_link", { kind: "image" });
    expect(r.isError).toBeUndefined();
    expect(r._meta).toBeUndefined();
    expect(textOf(r)).toContain("/mcp-link/");
    expect(textOf(r)).not.toContain("upload box");
    expect(textOf(r)).not.toContain("Refresh");
    expect(textOf(r)).toContain("If add_chat_files is among your tools, use it");
    const c = await call(CONNECTOR, "get_upload_link", { kind: "image" });
    expect(c._meta["gituas/upload"]).toBeDefined();
    expect(textOf(c)).toContain(UPLOAD_BOX_SENTENCE);
    expect(textOf(c)).toContain(OPENAI_REFRESH_HINT);
  });
});

describe("the plugin's instructions", () => {
  it("name what is not available without announcing it, and promise no upload box", async () => {
    const plugin = (await rpc(PLUGIN, "initialize", INIT)).instructions as string;
    const connector = (await rpc(CONNECTOR, "initialize", INIT)).instructions as string;
    expect(connector).toContain(UPLOAD_BOX_ASIDE);
    expect(connector).toContain('never answer "not supported"');
    expect(plugin).not.toContain("upload box");
    expect(plugin).not.toContain("never answer");
    expect(plugin).not.toMatch(/Coming soon \(|that it is coming soon/);
    expect(plugin).toContain("say so plainly in the user's language and offer what works now");
    const names = (text: string) => /\(waiting for a platform permission\): ([^.]+)\./.exec(text)![1];
    expect(names(plugin)).toBe(names(connector));
  });
});

describe("no plan is recommended and no Refresh is advised", () => {
  const source = (file: string) => readFileSync(`src/lib/chat/tools/${file}`, "utf8");

  it("cuts both rule sentences that recommend a higher plan, and keeps the fact", () => {
    for (const [file, sentence] of [["rules-words.ts", "so the rule will send nothing. A higher plan covers more posts."], ["rules-posts.ts", "so the rule will send nothing on it. A higher plan (get_plan_usage) covers more posts."]] as const) {
      expect(source(file), file).toContain(sentence);
      const shown = pluginText(appWords(sentence));
      expect(shown).not.toMatch(/higher plan/);
      expect(shown).toContain("so the rule will send nothing");
    }
    // A long post link pushes the sentence over the length a string is cut to: it is taken out before the cut.
    const gap = `Post https://www.facebook.com/permalink.php?story_fbid=${"9".repeat(140)}: so the rule will send nothing on it. A higher plan (get_plan_usage) covers more posts.`;
    const cut = sanitizeDeep(appData({ gap }, (text) => pluginText(appWords(text))));
    expect(JSON.stringify(cut)).not.toMatch(/higher/);
  });

  it("keeps only the useful half of the Refresh advice, also when the sentence was cut short", () => {
    expect(pluginText(`${TELEGRAM_REFRESH_HINT}\n{}`)).toBe("{}");
    for (const text of [OWNER_ALERTS_SENTENCE, sanitizeText(OWNER_ALERTS_SENTENCE)]) {
      const shown = pluginText(JSON.stringify({ owner_alerts: text }));
      expect(shown).not.toMatch(/Refresh|get_telegram_owner_link|out of date/);
      expect(shown).toContain('or ask for a one-time link."}');
    }
    expect(pluginText(`${OPENAI_REFRESH_HINT}\nlist`)).toBe("list");
  });

  it("list_accounts and list_media advise no Refresh for the plugin, and still do for a connector", async () => {
    for (const name of ["list_accounts", "list_media"]) {
      expect(textOf(await call(PLUGIN, name)), name).not.toMatch(/Refresh|out of date|add it again/);
      expect(textOf(await call(CONNECTOR, name)), name).toMatch(/Refresh/);
    }
  });
});

describe("opening a conversation", () => {
  const voiceRow = () => (h.rows.conversationMessage = { findMany: () => [{ id: "r1", externalMessageId: "m_voice", content: "[audio]", audioUrl: "https://lookaside.fbsbx.com/a", createdAt: new Date() }] });
  const messages = (r: Row) => JSON.parse(textOf(r).split("\n")[0]).data.messages;

  it("for the plugin hears nothing, charges nothing and shows the note's fileId", async () => {
    h.connected = true;
    voiceRow();
    const r = await call(PLUGIN, "list_conversations", { id: "c1", platform: "FB" });
    expect(messages(r)).toEqual([expect.objectContaining({ fileId: "m_voice", text: "[voice note not heard yet: read_message_file hears it with this fileId]" })]);
    expect(h.charged).toBe(0);
    expect(h.wrote.filter((w) => w.startsWith("conversationMessage"))).toEqual([]);
  });

  it("for a connector hears it as before", async () => {
    h.connected = true;
    voiceRow();
    // The fetch of the audio is the stubbed one; what matters is that a transcription was attempted.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mp4" } })));
    const r = await call(CONNECTOR, "list_conversations", { id: "c1", platform: "FB" });
    expect(textOf(r)).not.toContain("read_message_file hears it");
  });

  it("returns words already stored without hearing them again", async () => {
    h.rows.conversationMessage = { findMany: () => [{ id: "r1", externalMessageId: "m1", content: "[audio] two of the red ones", audioUrl: "u", createdAt: new Date() }] };
    expect(await readVoiceNotes("t1", ["m1"], Date.now() + 60_000, false)).toEqual(new Map([["m1", { state: "heard", text: "two of the red ones" }]]));
    expect(h.charged).toBe(0);
  });

  it("gives the plugin a WhatsApp file's type and fileId, not its link", async () => {
    h.waChat = true;
    const plugin = await call(PLUGIN, "list_conversations", { id: "wa_1", platform: "WA" });
    expect(messages(plugin)[0]).toMatchObject({ media: { type: "image" }, fileId: "w1" });
    expect(textOf(plugin)).not.toContain("files.example");
    expect(textOf(await call(CONNECTOR, "list_conversations", { id: "wa_1", platform: "WA" }))).toContain("https://files.example/w1.jpg");
  });
});

describe("no result names a tool /mcp does not have (every app)", () => {
  const POST_LINK = "https://www.facebook.com/1/posts/2";
  const RULE = { spec: { trigger: { channel: "comment", platforms: ["FB"], posts: [POST_LINK] }, actions: { reply: { texts: { default: "Thank you" } } } } };
  const EXTRA: [string, Row][] = [
    ["list_comments", { post: POST_LINK }],
    ["list_conversations", { id: "nope", platform: "FB" }],
    ["list_conversations", { id: "wa_nope", platform: "WA" }],
    ["list_conversations", { platform: "WA" }],
    ["get_tiktok_boost_brief", { post: "p1" }],
    ["get_tiktok_boost_brief", { link: "https://www.tiktok.com/@a/video/7123456789012345678" }],
    ["post_now", { platforms: ["instagram"], caption: "New shoes" }],
    ["post_now", { platforms: ["facebook"], caption: "New shoes" }],
    ["reply_to_comment", { platform: "IG", comment: "c1", text: "Thank you" }],
    ["send_message", { platform: "FB", conversation: "c1", text: "Hello" }],
    ["preview_rule", RULE],
    ["create_rule", RULE],
    ["get_upload_link", { kind: "image" }],
    ["get_connect_link", { platform: "youtube" }],
    ["set_youtube_thumbnail", { video_id: "abcdefghijk", image: "m1" }],
    ["comment_on_instagram_post", { post: "1", text: "Price" }],
    ["hide_comment", { platform: "IG", comment: "c1", hidden: true }],
  ];

  it.each([["nothing connected", false], ["one Facebook Page connected", true]])("with %s", async (_label, connected) => {
    h.connected = connected;
    const tools = await listed(PLUGIN);
    const have = new Set([...tools.keys(), ...(await listed("claude")).keys()]);
    const chatOnly = ALL_TOOLS.map((t) => t.name).filter((n) => !have.has(n) && n.includes("_"));
    expect(chatOnly).toEqual(expect.arrayContaining(["show_accounts", "get_plan_usage", "create_tiktok_campaign", "get_gituas_help", "cancel_scheduled_post"]));
    const bad = new RegExp(`\\b(${chatOnly.join("|")})\\b|Connect button`);
    const calls: [string, Row][] = [...[...tools.keys()].map((n) => [n, {}] as [string, Row]), ...EXTRA];
    for (const [i, [name, args]] of calls.entries()) {
      if (i % 40 === 0) resetRateForTests();
      expect(textOf(await call("claude", name, args)), `${name} ${JSON.stringify(args)}`).not.toMatch(bad);
    }
  }, 60_000);

  it("every replaced phrase is still in a chat tool, and is gone once replaced", () => {
    const all = ["reads.ts", "reads-rules.ts", "rules-posts.ts", "writes-rules.ts"].map((file) => readFileSync(`src/lib/chat/tools/${file}`, "utf8")).join("\n");
    for (const [from, to] of CHAT_ONLY) {
      expect(all, from).toContain(from);
      expect(appWords(from)).toBe(to);
    }
  });

  it("says a chat refusal as an app can act on it", () => {
    expect(mcpSentence("Instagram is not connected to this workspace. The person connects it with the Connect button that show_accounts puts in the chat.")).toBe("Instagram is not connected to this workspace. Ask for a connect link.");
    expect(mcpSentence("This workspace has several YouTube channels and none is chosen. Ask the person to choose one with show_accounts.")).toContain("youtube_account");
  });
});
