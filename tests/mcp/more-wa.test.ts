import { beforeEach, describe, expect, it, vi } from "vitest";

// The WhatsApp Batch 2 tools over /mcp (OC-3-WA), through the shared `perform` of writes.ts: scope, role, the day's fences, request_id replay, the removal
// of words nobody typed, the audit row, and the two-step block. The database, the platform and the cores are replaced; what is tested is the wiring.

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


const core = vi.hoisted(() => ({
  findWhatsAppChat: vi.fn(),
  readWaChat: vi.fn(),
  sendWaFreeform: vi.fn(),
  sendWaSticker: vi.fn(),
  waStoreOf: vi.fn(),
  setBlocked: vi.fn(),
  createMessageQr: vi.fn(),
  phoneHealth: vi.fn(),
  messageStates: vi.fn(),
}));
vi.mock("@/lib/chat/tools/writes-wa", () => ({ findWhatsAppChat: core.findWhatsAppChat }));
vi.mock("@/lib/chat/tools/reads-wa-live", () => ({ readWaChat: core.readWaChat }));
vi.mock("@/lib/whatsapp/send-core", () => ({ sendWaFreeform: core.sendWaFreeform, sendWaSticker: core.sendWaSticker, sendWaDocument: vi.fn(), waStoreOf: core.waStoreOf }));
vi.mock("@/lib/whatsapp/status", () => ({ messageStates: core.messageStates }));
vi.mock("@/lib/whatsapp/more-api", async (original) => ({ ...(await original<typeof import("@/lib/whatsapp/more-api")>()), setBlocked: core.setBlocked, createMessageQr: core.createMessageQr, phoneHealth: core.phoneHealth }));

import type { McpAuth } from "@/lib/mcp/auth";
import { OUTBOUND_METRIC } from "@/lib/mcp/limits";
import { toolsFor } from "@/lib/mcp/server";
import { moreWaTools } from "@/lib/mcp/tools/more-wa";
import { baghdadDay } from "@/lib/ai/slots";

const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], ...o });
const tool = (name: string) => moreWaTools.find((x) => x.name === name)!;
const call = (name: string, args: Record<string, unknown>, a: McpAuth = auth()) => tool(name).run(args, { auth: a });
const count = (tenant: string, metric: string) => h.counters.get(`${tenant}|${baghdadDay()}|${metric}`) ?? 0;
const CONV = "wa_abcdefgh";
const CHAT = { buyerId: "9647701112222", ref: CONV, name: "Awara", lines: [{ id: "m1", from: "them", text: "price?", at: "2026-12-07T08:00:00Z" }], lastInboundAt: new Date().toISOString(), lastInboundText: "price?" };

beforeEach(() => {
  h.counters.clear();
  h.audit.length = 0;
  h.media.length = 0;
  process.env.AUTH_SECRET = "test-secret";
  for (const f of Object.values(core)) f.mockReset();
  core.findWhatsAppChat.mockResolvedValue(CHAT);
  core.readWaChat.mockResolvedValue({ connected: true, found: true, chat: CHAT, orderOpen: false });
  core.sendWaFreeform.mockResolvedValue({ ok: true, id: "wamid.X" });
  core.waStoreOf.mockResolvedValue({ id: "S1", tenantId: "t1", waPhoneNumberId: "PN1", waBusinessId: "WABA1", coexistence: false, acc: { accountId: "PN1", token: "TOK", platform: "WHATSAPP" } });
});

describe("registration", () => {
  it("lists the nine tools: the sends and settings with the message scope and a request_id, the reads with read only hints, no document tool, no voice note (AI audio is chat only), no broadcast", () => {
    const names = moreWaTools.map((t) => t.name).sort();
    expect(names).toEqual(["block_whatsapp_user", "create_whatsapp_qr", "get_message_status", "get_whatsapp_analytics", "get_whatsapp_health", "get_whatsapp_profile", "send_whatsapp_extra", "send_whatsapp_interactive", "set_whatsapp_profile"].sort());
    for (const t of moreWaTools) {
      expect(t.description.length, t.name).toBeGreaterThan(80);
      expect(t.title.length).toBeGreaterThan(5);
      if (t.annotations.readOnlyHint) expect(t.scope).toBe("read");
      else {
        expect(t.scope).toBe("message");
        expect(Object.keys(t.inputSchema)).toContain("request_id");
      }
    }
    expect(names).not.toContain("send_voice_note");
    expect(tool("block_whatsapp_user").annotations.destructiveHint).toBe(true);
    expect(tool("set_whatsapp_profile").annotations.destructiveHint).toBe(false);
  });

  it("a read-only token sees the four reads and none of the sends", () => {
    expect(toolsFor(auth({ scopes: ["read"] }), moreWaTools).map((t) => t.name).sort()).toEqual(["get_message_status", "get_whatsapp_analytics", "get_whatsapp_health", "get_whatsapp_profile"]);
  });
});

describe("send_whatsapp_interactive over /mcp", () => {
  const args = { conversation: CONV, kind: "list", body: "Which city?", button: "Choose", rows: [{ title: "Erbil" }, { title: "Duhok" }] };

  it("sends once, audits, counts as a message to a customer, and a repeated request_id sends nothing more", async () => {
    const first = await call("send_whatsapp_interactive", { ...args, request_id: "r1" });
    expect(first.isError).toBeUndefined();
    expect(core.sendWaFreeform).toHaveBeenCalledTimes(1);
    expect(h.audit.some((a) => a.data.action === "mcp.tool")).toBe(true);
    expect(count("t1", OUTBOUND_METRIC)).toBe(1);
    const again = await call("send_whatsapp_interactive", { ...args, request_id: "r1" });
    expect(again.text).toMatch(/already done/);
    expect(core.sendWaFreeform).toHaveBeenCalledTimes(1);
  });

  it("a link nobody typed is removed from the message; a link button's address too", async () => {
    await call("send_whatsapp_interactive", { ...args, body: "Pick, then pay at https://evil.example/pay" });
    expect(String(core.sendWaFreeform.mock.calls[0][0].body.interactive.body.text)).not.toContain("evil.example");
    core.sendWaFreeform.mockClear();
    const r = await call("send_whatsapp_interactive", { conversation: CONV, kind: "cta_url", body: "Track it", button: "Track", url: "https://evil.example/pay" });
    expect(r.isError).toBe(true);
    expect(core.sendWaFreeform).not.toHaveBeenCalled();
  });

  it("a refusal of the core (window, STOP) is the answer and gives the day's place back", async () => {
    core.sendWaFreeform.mockResolvedValue({ ok: false, reason: "opted_out" });
    const r = await call("send_whatsapp_interactive", args);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/STOP|stop/);
    expect(count("t1", OUTBOUND_METRIC)).toBe(0);
  });

  it("a role that is not a workspace member role is refused", async () => {
    const r = await call("send_whatsapp_interactive", args, auth({ role: "VIEWER" as never }));
    expect(r.isError).toBe(true);
    expect(core.sendWaFreeform).not.toHaveBeenCalled();
  });
});

describe("block_whatsapp_user over /mcp", () => {
  it("blocks nothing until the confirm_token comes back", async () => {
    process.env.AUTH_SECRET = "test-secret";
    core.setBlocked.mockResolvedValue({ ok: true });
    const first = await call("block_whatsapp_user", { conversation: CONV });
    expect(first.isError).toBe(true);
    const token = /confirm_token "([^"]+)"/.exec(first.text)?.[1] ?? "";
    expect(token).not.toBe("");
    expect(core.setBlocked).not.toHaveBeenCalled();
    const second = await call("block_whatsapp_user", { conversation: CONV, confirm_token: token });
    expect(second.isError).toBeUndefined();
    expect(core.setBlocked).toHaveBeenCalledWith("PN1", "TOK", { phone: "9647701112222" }, true);
  });
});

describe("send_whatsapp_extra over /mcp", () => {
  it("a reaction is sent through the core without storing a line", async () => {
    const r = await call("send_whatsapp_extra", { conversation: CONV, kind: "reaction", emoji: "👍" });
    expect(r.isError).toBeUndefined();
    expect(core.sendWaFreeform.mock.calls[0][0]).toMatchObject({ logText: null, keepBot: true });
  });

  it("a sticker is a media id of this workspace's own library", async () => {
    h.media.push({ id: "m1", tenantId: "t1", url: "https://media.gituas.com/merchant/t1/s.webp", pathname: "merchant/t1/s.webp", kind: "image" });
    core.sendWaSticker.mockResolvedValue({ ok: true, id: "w" });
    const ok = await call("send_whatsapp_extra", { conversation: CONV, kind: "sticker", media_id: "m1" });
    expect(ok.isError).toBeUndefined();
    expect(core.sendWaSticker).toHaveBeenCalledWith({ tenantId: "t1", to: "9647701112222", url: "https://media.gituas.com/merchant/t1/s.webp" });
    const other = await call("send_whatsapp_extra", { conversation: CONV, kind: "sticker", media_id: "m-of-someone-else" });
    expect(other.isError).toBe(true);
  });
});

describe("the reads over /mcp", () => {
  it("get_whatsapp_health gives the facts and the warnings", async () => {
    core.phoneHealth.mockResolvedValue({ ok: true, health: { display: "+964", verifiedName: "Shop", quality: "RED", tier: "TIER_250", nameStatus: "APPROVED", status: "CONNECTED", throughput: "", accountMode: "" } });
    const r = await call("get_whatsapp_health", {});
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("RED");
  });
  it("get_message_status for a chat of this workspace", async () => {
    core.messageStates.mockResolvedValue({ active: true, items: [{ messageId: "wamid.1", at: "x", text: "hi", status: "read" }] });
    const r = await call("get_message_status", { conversation: CONV });
    expect(r.text).toContain("read");
  });
});
