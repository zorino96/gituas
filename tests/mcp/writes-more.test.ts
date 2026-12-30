import { beforeEach, describe, expect, it, vi } from "vitest";

// The Batch 1 MCP write tools (G-33) over the app's own cores. The database, storage and the chat tools' bodies (card and execute) are
// replaced; what is tested is ours: scopes, the day's fences and their give-back, request_id idempotency, the removal of links and
// phone numbers nobody typed, media resolution (own workspace only), the audit row of every call, and what is never offered.

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  audit: [] as { data: { tenantId: string; actor: string; action: string; metadata: Record<string, unknown> } }[],
  media: [] as { id: string; tenantId: string; url: string; pathname: string; kind: string }[],
  stored: { size: 1_000_000, contentType: "image/jpeg" } as { size: number; contentType: string },
  actorSeen: [] as unknown[],
  links: [] as Record<string, any>[],
  order: null as { customerName: string; productName: string; status: string } | null,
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
      order: { findFirst: async () => h.order },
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

// The cores of the Batch 1 features are replaced; what is tested is ours: the tool list, the scopes, the fences, request_id replay, the removal of words
// nobody typed, the two-step delete, the merge that never clears what was left out, and the refusals that stay inside the cores.
const core = vi.hoisted(() => ({
  sendPrivateReply: vi.fn(),
  whatsappTemplateCard: vi.fn(),
  whatsappTemplateSend: vi.fn(),
  whatsappLocationCard: vi.fn(),
  whatsappLocationSend: vi.fn(),
  whatsappMediaCard: vi.fn(),
  whatsappMediaSend: vi.fn(),
  previewWaTemplate: vi.fn(),
  listWaTemplatesFor: vi.fn(),
  deleteWaTemplate: vi.fn(),
  createRichTemplate: vi.fn(),
  iceBreakersOf: vi.fn(),
  saveWaIceBreakers: vi.fn(),
  getNoticeSettings: vi.fn(),
  saveNoticeSettings: vi.fn(),
  sendOrderNotice: vi.fn(),
  saveIgIceBreakers: vi.fn(),
  setShopPin: vi.fn(),
  shopPinOf: vi.fn(),
  findWhatsAppChat: vi.fn(),
  requestContactInfoAction: vi.fn(),
}));
vi.mock("@/app/app/whatsapp/actions", () => ({ requestContactInfoAction: core.requestContactInfoAction }));
vi.mock("@/lib/publishers/private-reply-send", () => ({ sendPrivateReply: core.sendPrivateReply }));
vi.mock("@/lib/chat/tools/writes-wa", () => ({
  whatsappTemplateCard: core.whatsappTemplateCard,
  whatsappTemplateSend: core.whatsappTemplateSend,
  whatsappLocationCard: core.whatsappLocationCard,
  whatsappLocationSend: core.whatsappLocationSend,
  whatsappMediaCard: core.whatsappMediaCard,
  whatsappMediaSend: core.whatsappMediaSend,
  findWhatsAppChat: core.findWhatsAppChat,
}));
vi.mock("@/lib/whatsapp/template-send", () => ({ previewWaTemplate: core.previewWaTemplate, listWaTemplatesFor: core.listWaTemplatesFor }));
vi.mock("@/lib/whatsapp/template-manage", () => ({ deleteWaTemplate: core.deleteWaTemplate, createRichTemplate: core.createRichTemplate, editRichTemplate: vi.fn() }));
vi.mock("@/lib/whatsapp/ice-breaker-core", () => ({ iceBreakersOf: core.iceBreakersOf, saveIceBreakers: core.saveWaIceBreakers }));
vi.mock("@/lib/orders/notice", () => ({ getNoticeSettings: core.getNoticeSettings, saveNoticeSettings: core.saveNoticeSettings, sendOrderNotice: core.sendOrderNotice }));
vi.mock("@/lib/publishers/instagram-profile", () => ({ saveIceBreakers: core.saveIgIceBreakers, savePersistentMenu: vi.fn() }));
vi.mock("@/lib/whatsapp/shop-location-send", () => ({ setShopPin: core.setShopPin, shopPinOf: core.shopPinOf }));

import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import type { McpAuth } from "@/lib/mcp/auth";
import { ACTIONS_METRIC, MCP_MONTH_METRIC, OUTBOUND_METRIC } from "@/lib/mcp/limits";
import { toolsFor } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { moreWriteTools } from "@/lib/mcp/tools/writes-more";
import { baghdadDay } from "@/lib/ai/slots";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], ...o });
const tool = (name: string) => moreWriteTools.find((x) => x.name === name)!;
const call = (name: string, args: Record<string, unknown>, a: McpAuth = auth()) => tool(name).run(args, { auth: a });
const count = (tenant: string, metric: string) => h.counters.get(`${tenant}|${baghdadDay()}|${metric}`) ?? 0;
const CONV = "WA:wa-chat-1";

beforeEach(() => {
  h.counters.clear();
  h.audit.length = 0;
  h.media.length = 0;
  h.links.length = 0;
  h.order = null;
  h.usage = { cap: 2, have: { TIKTOK: 1 } };
  process.env.AUTH_SECRET = "test-secret";
  for (const f of Object.values(core)) f.mockReset();
  for (const t of WRITE_TOOLS as unknown as { card: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn> }[]) {
    t.card.mockReset().mockResolvedValue({ title: "x", lines: [] });
    t.execute.mockReset().mockResolvedValue({ ok: true, text: "Done." });
  }
  core.whatsappTemplateCard.mockResolvedValue({ title: "Template", lines: [] });
  core.whatsappTemplateSend.mockResolvedValue({ ok: true, text: "Sent." });
  core.previewWaTemplate.mockResolvedValue({ ok: true, rendered: "Hello Ava" });
});

describe("registration", () => {
  it("offers the Batch 1 writes with the message scope, never read-only, with a request_id, and no broadcast or bulk tool", () => {
    const names = moreWriteTools.map((t) => t.name).sort();
    expect(names).toEqual(
      ["create_whatsapp_template", "delete_whatsapp_template", "edit_whatsapp_template", "private_reply", "request_whatsapp_phone", "send_order_notice", "send_shop_location", "send_whatsapp_template", "set_ice_breakers", "set_order_notices", "set_persistent_menu", "set_shop_location", "set_whatsapp_ice_breakers"].sort(),
    );
    for (const t of moreWriteTools) {
      expect(t.scope).toBe("message");
      expect(t.annotations.readOnlyHint).toBe(false);
      expect(Object.keys(t.inputSchema)).toContain("request_id");
      expect(t.description.length).toBeGreaterThan(80);
    }
    expect(mcpTools.map((t) => t.name).filter((n) => /broadcast|bulk|mass|send_to_all/.test(n))).toEqual([]);
    expect(tool("delete_whatsapp_template").annotations.destructiveHint).toBe(true);
    expect(tool("set_ice_breakers").annotations.destructiveHint).toBe(true);
  });

  it("a read-only token sees none of them, a message token sees all", () => {
    expect(toolsFor(auth({ scopes: ["read"] }), moreWriteTools)).toEqual([]);
    expect(toolsFor(auth({ scopes: ["message"] }), moreWriteTools).length).toBe(moreWriteTools.length);
  });
});

describe("private_reply", () => {
  it("sends once, writes the comment inbox's audit line, and replays the same request_id without sending again", async () => {
    core.sendPrivateReply.mockResolvedValue({ ok: true });
    const args = { platform: "IG", comment: "c1", text: "Thank you, check your DMs", request_id: "r1" };
    const first = await call("private_reply", args);
    expect(first.isError).toBeUndefined();
    expect(core.sendPrivateReply).toHaveBeenCalledTimes(1);
    expect(h.audit.some((a) => a.data.action === "app.comment_private_reply")).toBe(true);
    expect(h.audit.some((a) => a.data.action === "mcp.tool")).toBe(true);
    const again = await call("private_reply", args);
    expect(again.text).toContain("Private message sent.");
    expect(again.text).toMatch(/already done/);
    expect(core.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("says the Meta rule in plain words and gives the slot back when Meta refuses a second private reply", async () => {
    core.sendPrivateReply.mockResolvedValue({ ok: false, reason: "duplicate" });
    const r = await call("private_reply", { platform: "FB", comment: "c2", text: "Hello" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/already|once|one/i);
    expect(count("t1", OUTBOUND_METRIC)).toBe(0);
  });

  it("does not send a message that holds a link nobody typed", async () => {
    core.sendPrivateReply.mockResolvedValue({ ok: true });
    const r = await call("private_reply", { platform: "FB", comment: "c3", text: "Buy at https://evil.example/x now" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Nothing was sent: https://evil.example/x is not saved");
    expect(core.sendPrivateReply).not.toHaveBeenCalled();
  });
});

describe("WhatsApp templates", () => {
  it("send_whatsapp_template refuses a value with an unsaved link, goes through the core's checks, and a refusal (STOP or window) is the answer", async () => {
    const cut = await call("send_whatsapp_template", { conversation: CONV, name: "order_update", language: "en_US", values: ["Ava", "see https://evil.example/pay"] });
    expect(cut.isError).toBe(true);
    expect(core.whatsappTemplateSend).not.toHaveBeenCalled();
    await call("send_whatsapp_template", { conversation: CONV, name: "order_update", language: "en_US", values: ["Ava", "today"] });
    const given = core.whatsappTemplateSend.mock.calls[0][1];
    expect(given.params[0]).toBe("Ava");
    expect(given.params[1]).toBe("today");
    core.whatsappTemplateSend.mockResolvedValue({ ok: false, text: "This customer asked to stop. Nothing was sent." });
    const r = await call("send_whatsapp_template", { conversation: CONV, name: "order_update", language: "en_US" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("asked to stop");
  });

  it("delete_whatsapp_template deletes nothing until the confirm_token comes back", async () => {
    core.listWaTemplatesFor.mockResolvedValue({ ok: true, templates: [{ id: "tpl1", name: "promo", language: "ar", status: "APPROVED" }] });
    core.deleteWaTemplate.mockResolvedValue({ ok: true, name: "promo" });
    const first = await call("delete_whatsapp_template", { template_id: "tpl1" });
    expect(first.isError).toBe(true);
    expect(first.text).toMatch(/confirm/i);
    expect(core.deleteWaTemplate).not.toHaveBeenCalled();
    const legacy = await call("delete_whatsapp_template", { template_id: "tpl1", confirm: true });
    expect(legacy.isError).toBe(true);
    expect(core.deleteWaTemplate).not.toHaveBeenCalled();
    const token = /confirm_token "([^"]+)"/.exec(first.text)?.[1] ?? "";
    expect(token).not.toBe("");
    const second = await call("delete_whatsapp_template", { template_id: "tpl1", confirm_token: token });
    expect(second.isError).toBeUndefined();
    expect(core.deleteWaTemplate).toHaveBeenCalledWith({ tenantId: "t1", templateId: "tpl1" });
  });

  it("create_whatsapp_template submits for review, sends nothing, and refuses a media id of another workspace", async () => {
    core.createRichTemplate.mockResolvedValue({ ok: true, id: "tpl9", status: "PENDING" });
    const ok = await call("create_whatsapp_template", { name: "hello_ava", language: "en_US", category: "UTILITY", body: "Hello {{1}}", examples: { "1": "Ava" } });
    expect(ok.isError).toBeUndefined();
    expect(ok.text).toMatch(/review/i);
    expect(core.createRichTemplate.mock.calls[0][0]).toMatchObject({ tenantId: "t1", category: "UTILITY" });
    const bad = await call("create_whatsapp_template", { name: "hello_pic", language: "en_US", category: "UTILITY", header: "IMAGE", header_file: "someone-elses-media", body: "Hello" });
    expect(bad.isError).toBe(true);
    expect(core.createRichTemplate).toHaveBeenCalledTimes(1);
  });
});

describe("settings", () => {
  it("set_whatsapp_ice_breakers keeps the part that was left out", async () => {
    core.iceBreakersOf.mockResolvedValue({ ok: true, value: { prompts: ["Where are you?"], commands: [{ name: "price", hint: "Ask the price" }] } });
    core.saveWaIceBreakers.mockImplementation(async (_t: string, v: { prompts: string[]; commands: unknown[] }) => ({ ok: true, value: v }));
    await call("set_whatsapp_ice_breakers", { prompts: ["Delivery?"] });
    expect(core.saveWaIceBreakers).toHaveBeenCalledWith("t1", { prompts: ["Delivery?"], commands: [{ name: "price", hint: "Ask the price" }] });
    await call("set_whatsapp_ice_breakers", { commands: [] });
    expect(core.saveWaIceBreakers).toHaveBeenLastCalledWith("t1", { prompts: ["Where are you?"], commands: [] });
  });

  it("set_order_notices maps shipped to SENT, keeps what was not mentioned, and asks for at least one change", async () => {
    core.getNoticeSettings.mockResolvedValue({ connected: true, storeId: "s1", settings: { enabled: false, events: { CONFIRMED: { name: "conf", language: "ar", fields: ["order"] } } } });
    core.saveNoticeSettings.mockImplementation(async (_t: string, raw: { enabled: boolean }) => ({ ok: true, settings: raw }));
    await call("set_order_notices", { enabled: true, shipped: { template: "shipped_tpl", language: "ar", details: ["customer", "order"] } });
    const saved = core.saveNoticeSettings.mock.calls[0][1];
    expect(saved.enabled).toBe(true);
    expect(saved.events.SENT).toEqual({ name: "shipped_tpl", language: "ar", fields: ["customer", "order"] });
    expect(saved.events.CONFIRMED.name).toBe("conf");
    const none = await call("set_order_notices", {});
    expect(none.isError).toBe(true);
  });

  it("a setting counts in the 1000 changes a day, never in the replies and messages, and never uses the free monthly allowance", async () => {
    core.setShopPin.mockResolvedValue({ ok: true });
    core.shopPinOf.mockResolvedValue({ lat: 36.19, lng: 44.01, place: null });
    const r = await call("set_shop_location", { location: "36.19, 44.01" });
    expect(r.isError).toBeUndefined();
    expect(count("t1", ACTIONS_METRIC)).toBe(1);
    expect(count("t1", OUTBOUND_METRIC)).toBe(0);
    expect([...h.counters.keys()].some((k) => k.includes(MCP_MONTH_METRIC))).toBe(false);
  });

  it("a short maps link is told in plain words", async () => {
    core.setShopPin.mockResolvedValue({ ok: false, reason: "bad_pin" });
    const r = await call("set_shop_location", { location: "https://maps.app.goo.gl/abc" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/coordinates/i);
  });
});

describe("sends to one customer", () => {
  it("send_order_notice refuses an order that is not in this workspace, and sends the manual notice for one that is", async () => {
    const none = await call("send_order_notice", { order_id: "o1" });
    expect(none.isError).toBe(true);
    expect(core.sendOrderNotice).not.toHaveBeenCalled();
    h.order = { customerName: "Ava", productName: "Shoes", status: "CONFIRMED" };
    core.sendOrderNotice.mockResolvedValue({ ok: false, reason: "opted_out" });
    const stop = await call("send_order_notice", { order_id: "o1", status: "shipped" });
    expect(stop.isError).toBe(true);
    expect(core.sendOrderNotice).toHaveBeenCalledWith({ tenantId: "t1", orderId: "o1", status: "SENT", mode: "manual" });
    expect(count("t1", OUTBOUND_METRIC)).toBe(0);
    core.sendOrderNotice.mockResolvedValue({ ok: true, status: "SENT", id: "m1" });
    const ok = await call("send_order_notice", { order_id: "o1" });
    expect(ok.isError).toBeUndefined();
    expect(count("t1", OUTBOUND_METRIC)).toBe(1);
  });

  it("send_shop_location hands the 24-hour window to the core", async () => {
    core.whatsappLocationCard.mockResolvedValue({ title: "Location", lines: [] });
    core.whatsappLocationSend.mockResolvedValue({ ok: false, text: "The 24-hour window is closed." });
    const r = await call("send_shop_location", { conversation: CONV });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/24-hour/);
  });

  it("request_whatsapp_phone finds the chat on the server and asks through the app's own action", async () => {
    core.findWhatsAppChat.mockResolvedValue({ buyerId: "964770000", name: "Ava" });
    core.requestContactInfoAction.mockResolvedValue({ ok: true });
    const r = await call("request_whatsapp_phone", { conversation: CONV });
    expect(r.isError).toBeUndefined();
    expect(core.requestContactInfoAction).toHaveBeenCalledWith("964770000");
    expect(r.text).not.toContain("964770000");
    core.requestContactInfoAction.mockResolvedValue({ ok: false, error: "The 24-hour window is closed." });
    expect((await call("request_whatsapp_phone", { conversation: CONV })).isError).toBe(true);
  });
});
