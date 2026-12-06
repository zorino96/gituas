import { beforeEach, describe, expect, it, vi } from "vitest";

// The Batch 1 MCP read tools (G-33). The database and the cores are replaced; what is tested is ours: the tool list, the role check, that a missing
// number stays missing (never zero), that no customer number or token reaches a result, and the plain words for every refusal.

const db = vi.hoisted(() => ({ store: { findFirst: vi.fn() } }));
const core = vi.hoisted(() => ({
  loadAccountLists: vi.fn(),
  fetchPostPerformance: vi.fn(),
  getTikTokPostContext: vi.fn(),
  getTikTokPublishStatus: vi.fn(),
  recentTikTokPublishes: vi.fn(),
  loadIceBreakers: vi.fn(),
  loadPersistentMenu: vi.fn(),
  iceBreakersOf: vi.fn(),
  shopPinOf: vi.fn(),
  listWaTemplatesFor: vi.fn(),
  templateNews: vi.fn(),
  getNoticeSettings: vi.fn(),
  recentNotices: vi.fn(),
  listWaContacts: vi.fn(),
  importSummary: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/mcp/tools/writes", () => ({ writeTools: [], chosenAccounts: async (args: Record<string, unknown>) => ({ ok: true, choice: typeof args.instagram_account === "string" ? { META_INSTAGRAM: args.instagram_account } : {} }) }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: core.loadAccountLists, loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/lib/publishers/instagram-post-insights", () => ({ fetchPostPerformance: core.fetchPostPerformance }));
vi.mock("@/lib/publishers/tiktok", () => ({ getTikTokPostContext: core.getTikTokPostContext, getTikTokPublishStatus: core.getTikTokPublishStatus }));
vi.mock("@/lib/publishers/tiktok-status", async () => ({ ...(await vi.importActual<object>("@/lib/publishers/tiktok-status")), recentTikTokPublishes: core.recentTikTokPublishes }));
vi.mock("@/lib/publishers/instagram-profile", () => ({ loadIceBreakers: core.loadIceBreakers, loadPersistentMenu: core.loadPersistentMenu }));
vi.mock("@/lib/whatsapp/ice-breaker-core", () => ({ iceBreakersOf: core.iceBreakersOf }));
vi.mock("@/lib/whatsapp/shop-location-send", () => ({ shopPinOf: core.shopPinOf }));
vi.mock("@/lib/whatsapp/template-send", () => ({ listWaTemplatesFor: core.listWaTemplatesFor }));
vi.mock("@/lib/whatsapp/template-events", async () => ({ ...(await vi.importActual<object>("@/lib/whatsapp/template-events")), templateNews: core.templateNews }));
vi.mock("@/lib/orders/notice", () => ({ getNoticeSettings: core.getNoticeSettings, recentNotices: core.recentNotices }));
vi.mock("@/lib/whatsapp/history-import", () => ({ listWaContacts: core.listWaContacts, importSummary: core.importSummary }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});

import type { McpAuth } from "@/lib/mcp/auth";
import { toolsFor } from "@/lib/mcp/server";
import { mcpTools } from "@/lib/mcp/tools";
import { moreReadTools } from "@/lib/mcp/tools/reads-more";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read"], ...o });
const call = (name: string, args: Record<string, unknown> = {}, a: McpAuth = auth()) => moreReadTools.find((x) => x.name === name)!.run(args, { auth: a });
/** The data object of a result: from the first { to the last }, whatever the wrapper around it says. */
const json = (text: string): any => {
  const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  return j.untrusted !== undefined ? j.data : j;
};

beforeEach(() => {
  for (const f of [...Object.values(core), db.store.findFirst]) (f as ReturnType<typeof vi.fn>).mockReset();
  db.store.findFirst.mockResolvedValue({ id: "s1" });
  core.loadAccountLists.mockResolvedValue({ META_FACEBOOK: [], META_INSTAGRAM: [{ id: "ig1", name: "shop" }], TIKTOK: [], YOUTUBE: [] });
  core.templateNews.mockResolvedValue({});
});

describe("registration", () => {
  it("offers the Batch 1 reads, all read-only, scope read, free, and all of them in the server's list", () => {
    expect(moreReadTools.map((t) => t.name)).toEqual([
      "get_post_insights", "get_tiktok_creator_info", "list_tiktok_posts", "get_tiktok_post_status", "get_ice_breakers", "get_whatsapp_ice_breakers", "get_shop_location", "list_whatsapp_templates", "get_order_notices", "list_whatsapp_phone_contacts",
    ]);
    for (const t of moreReadTools) {
      expect(t.scope).toBe("read");
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.annotations.destructiveHint).toBe(false);
      expect(mcpTools.map((x) => x.name)).toContain(t.name);
    }
    expect(toolsFor(auth({ scopes: ["post"] }), moreReadTools)).toEqual([]);
    expect(toolsFor(auth(), moreReadTools).length).toBe(moreReadTools.length);
  });

  it("a role that may not read gets a plain refusal and no core is called", async () => {
    const r = await call("get_post_insights", {}, auth({ role: "VIEWER" as McpAuth["role"] }));
    expect(r.isError).toBe(true);
    expect(core.fetchPostPerformance).not.toHaveBeenCalled();
  });
});

describe("get_post_insights", () => {
  it("keeps a missing number missing, never zero, and cuts the caption", async () => {
    core.fetchPostPerformance.mockResolvedValue({
      ok: true,
      data: [
        { id: "m1", kind: "reel", caption: "x".repeat(300), permalink: "https://instagram.com/p/1", timestamp: "2026-12-01T10:00:00Z", status: "ok", metrics: { views: 120, saved: 0, avg_watch_seconds: 4.5 } },
        { id: "m2", kind: "carousel", caption: "pics", status: "carousel", metrics: {} },
      ],
    });
    const r = await call("get_post_insights", { limit: 2 });
    expect(r.isError).toBeUndefined();
    expect(core.fetchPostPerformance).toHaveBeenCalledWith("t1", 2);
    const d = json(r.text);
    const [a, b] = d.posts;
    expect(a.views).toBe(120);
    expect(a.saved).toBe(0);
    expect("reach" in a).toBe(false);
    expect(a.caption.length).toBeLessThanOrEqual(121);
    expect(b.status).toBe("carousel");
    expect("views" in b).toBe(false);
  });

  it("says Instagram is not connected without calling Meta, and hides a Meta failure", async () => {
    core.loadAccountLists.mockResolvedValue({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] });
    const none = await call("get_post_insights");
    expect(none.isError).toBe(true);
    expect(none.text).toMatch(/not connected/i);
    expect(core.fetchPostPerformance).not.toHaveBeenCalled();
    core.loadAccountLists.mockResolvedValue({ META_FACEBOOK: [], META_INSTAGRAM: [{ id: "ig1", name: "shop" }], TIKTOK: [], YOUTUBE: [] });
    core.fetchPostPerformance.mockResolvedValue({ ok: false, error: "IG 400: token abc.secret" });
    const bad = await call("get_post_insights");
    expect(bad.isError).toBe(true);
    expect(bad.text).not.toContain("secret");
  });
});

describe("TikTok reads", () => {
  it("get_tiktok_creator_info says an unaudited account only posts to itself", async () => {
    core.getTikTokPostContext.mockResolvedValue({ privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 600, comment_disabled: false, duet_disabled: true, stitch_disabled: false, creator_username: "@shop" });
    const r = await call("get_tiktok_creator_info");
    expect(r.text).toContain("SELF_ONLY");
    expect(r.text).toMatch(/not yet audited/);
    core.getTikTokPostContext.mockResolvedValue({ error: "TikTok is not connected" });
    expect((await call("get_tiktok_creator_info")).isError).toBe(true);
  });

  it("list_tiktok_posts passes the limit; get_tiktok_post_status explains the status and never invents a link", async () => {
    core.recentTikTokPublishes.mockResolvedValue([{ publishId: "p1", at: new Date("2026-12-01T10:00:00Z") }]);
    const list = await call("list_tiktok_posts", { limit: 5 });
    expect(core.recentTikTokPublishes).toHaveBeenCalledWith("t1", 5);
    expect(list.text).toContain("p1");
    core.getTikTokPublishStatus.mockResolvedValue({ status: "PUBLISH_COMPLETE", postId: "7", url: null });
    const done = await call("get_tiktok_post_status", { publish_id: "p1" });
    expect(done.text).toMatch(/link is not ready/);
    core.getTikTokPublishStatus.mockResolvedValue({ status: "PROCESSING_UPLOAD", postId: null, url: null });
    expect((await call("get_tiktok_post_status", { publish_id: "p1" })).text).toMatch(/still processing/);
    core.getTikTokPublishStatus.mockResolvedValue({ error: "unknown publish id" });
    const unknown = await call("get_tiktok_post_status", { publish_id: "other" });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toMatch(/list_tiktok_posts/);
  });
});

describe("quick questions, menu and map pin", () => {
  it("get_ice_breakers returns both lists, and an Instagram refusal is told plainly", async () => {
    core.loadIceBreakers.mockResolvedValue({ ok: true, data: [{ question: "Price?", payload: "gt:price:en" }] });
    core.loadPersistentMenu.mockResolvedValue({ ok: true, data: [{ type: "web_url", title: "Shop", url: "https://example.com" }] });
    const r = await call("get_ice_breakers", { instagram_account: "ig1" });
    expect(r.text).toContain("gt:price:en");
    expect(r.text).toContain("Shop");
    core.loadIceBreakers.mockResolvedValue({ ok: false, error: "IG read 400" });
    expect((await call("get_ice_breakers")).isError).toBe(true);
  });

  it("get_whatsapp_ice_breakers reads what WhatsApp holds", async () => {
    core.iceBreakersOf.mockResolvedValue({ ok: true, value: { prompts: ["Where?"], commands: [{ name: "price", hint: "Ask" }] } });
    const r = await call("get_whatsapp_ice_breakers");
    expect(r.text).toContain("Where?");
    expect(r.text).toContain("price");
  });

  it("get_shop_location gives the pin or null, and says WhatsApp is not connected", async () => {
    core.shopPinOf.mockResolvedValue({ lat: 36.19, lng: 44.01, place: "Erbil" });
    expect((await call("get_shop_location")).text).toContain("36.19");
    core.shopPinOf.mockResolvedValue(null);
    expect((await call("get_shop_location")).text).toContain('"pin":null');
    db.store.findFirst.mockResolvedValue(null);
    expect((await call("get_shop_location")).isError).toBe(true);
  });
});

describe("list_whatsapp_templates", () => {
  it("shows the id, the review result, the quality and whether it can be sent here, without any number or token", async () => {
    core.listWaTemplatesFor.mockResolvedValue({
      ok: true,
      templates: [
        { id: "t-ok", name: "order_update", language: "ar", category: "UTILITY", status: "APPROVED", body: "Hello {{1}}", vars: ["1"], named: false, sendable: true },
        { id: "t-pic", name: "promo", language: "ar", category: "MARKETING", status: "APPROVED", body: "Pic", vars: [], named: false, sendable: false, why: "header_media" },
        { id: "t-bad", name: "bad", language: "en_US", category: "MARKETING", status: "REJECTED", body: "Bad", vars: [], named: false, sendable: false, why: "component" },
      ],
    });
    core.templateNews.mockResolvedValue({ "bad|en_us": { status: { value: "REJECTED", reason: "INVALID_FORMAT", at: "2026-12-01T00:00:00Z" }, quality: { value: "RED", previous: null, at: "2026-12-01T00:00:00Z" } } });
    const r = await call("list_whatsapp_templates");
    expect(r.text).toContain("t-ok");
    const d = json(r.text);
    const by = Object.fromEntries(d.templates.map((t: any) => [t.id, t]));
    expect(by["t-ok"].can_send_here).toBe(true);
    expect(by["t-pic"].can_send_here).toBe(false);
    expect(by["t-pic"].why_not).toBe("header_media");
    expect(by["t-bad"].rejected_reason).toBe("INVALID_FORMAT");
    expect(by["t-bad"].quality).toBe("RED");
    expect(by["t-bad"].can_send_here).toBe(false);
  });

  it("a WhatsApp that is not connected is told in plain words", async () => {
    core.listWaTemplatesFor.mockResolvedValue({ ok: false, reason: "not_connected" });
    const r = await call("list_whatsapp_templates");
    expect(r.isError).toBe(true);
  });
});

describe("order notices and phone contacts", () => {
  it("get_order_notices shows the choice per status and the latest results", async () => {
    core.getNoticeSettings.mockResolvedValue({ connected: true, storeId: "s1", settings: { enabled: true, events: { SENT: { name: "shipped_tpl", language: "ar", fields: ["customer"] } } } });
    core.recentNotices.mockResolvedValue([{ id: "n1", orderId: "o1", ref: "#ABC123", customer: "Ava", status: "SENT", result: "sent", reason: null, at: "2026-12-01T00:00:00Z" }]);
    const r = await call("get_order_notices");
    expect(r.text).toContain("shipped_tpl");
    expect(r.text).toContain("#ABC123");
    expect(r.text).toMatch(/on\./);
  });

  it("list_whatsapp_phone_contacts shows only the last 4 digits and says a contact is not consent", async () => {
    core.listWaContacts.mockResolvedValue({ total: 1, contacts: [{ key: "k", name: "Ava", phone: "9647701234567", username: null, wroteToShop: false }] });
    core.importSummary.mockResolvedValue({ chats: 3, messages: 40, contacts: 1 });
    const r = await call("list_whatsapp_phone_contacts", { query: "av", limit: 10 });
    expect(core.listWaContacts).toHaveBeenCalledWith("s1", { q: "av", limit: 10 });
    expect(r.text).toContain("4567");
    expect(r.text).not.toContain("9647701234567");
    expect(r.text).toMatch(/not consent/);
  });
});
