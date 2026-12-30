import { beforeEach, describe, expect, it, vi } from "vitest";

// The owner's own links, phone numbers and @handles (src/lib/shop/own-links.ts): an AI app may send what the owner saved on /app/links or
// wrote in the shop's texts and rules, whole pieces only and of this workspace only. A private message that would lose a piece is not sent
// and nothing is spent. The database and the chat tools' bodies are replaced; the guard and the write path are the real ones.

interface Shop {
  saved: string[];
  brief?: string;
  defaultDm?: string;
  rules: { status: string; spec: unknown }[];
}

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  audit: [] as { data: { tenantId: string; metadata: Record<string, unknown> } }[],
  media: [] as { id: string; tenantId: string; url: string; pathname: string; kind: string }[],
  links: [] as Record<string, unknown>[],
  shops: {} as Record<string, any>,
  broken: false,
  role: "OWNER" as "OWNER" | "ADMIN" | "MEMBER",
}));

vi.mock("@/lib/db", () => {
  const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  const shop = (tenantId: string): Shop | undefined => h.shops[tenantId];
  const fail = () => {
    if (h.broken) throw new Error("no database");
  };
  return {
    db: {
      usage: {
        upsert: async (a: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; update: { count: { increment: number } } }) => {
          const k = key(a.where.tenantId_month_metric);
          const next = (h.counters.get(k) ?? 0) + a.update.count.increment;
          h.counters.set(k, next);
          return { count: next };
        },
        updateMany: async () => ({ count: 1 }),
        findMany: async () => [],
      },
      mcpLink: { count: async () => 0, create: async ({ data }: { data: Record<string, unknown> }) => void h.links.push(data) },
      mcpMedia: { findFirst: async (a: { where: { id: string; tenantId: string } }) => h.media.find((m) => m.id === a.where.id && m.tenantId === a.where.tenantId) ?? null },
      auditLog: {
        create: async (a: (typeof h.audit)[number]) => void h.audit.push(a),
        findFirst: async (a: { where: { tenantId: string; AND: { metadata: { equals: unknown } }[] } }) => {
          const rid = a.where.AND[0].metadata.equals;
          const row = h.audit.find((x) => x.data.tenantId === a.where.tenantId && x.data.metadata.rid === rid && (x.data.metadata.ok === true || x.data.metadata.reason === "unknown"));
          return row ? { metadata: row.data.metadata } : null;
        },
      },
      tenant: {
        findUnique: async (a: { where: { id: string }; select: Record<string, boolean> }) => {
          if (a.select.ownLinks) {
            fail();
            return { ownLinks: shop(a.where.id)?.saved ?? [] };
          }
          return { whatsappNumber: "07701112233" };
        },
        update: async (a: { where: { id: string }; data: { ownLinks: string[] | { push: string } } }) => {
          const s = shop(a.where.id)!;
          s.saved = Array.isArray(a.data.ownLinks) ? a.data.ownLinks : [...s.saved, a.data.ownLinks.push];
          return { id: a.where.id };
        },
      },
      store: {
        findMany: async (a: { where: { tenantId: string }; select: Record<string, boolean> }) => {
          if (!a.select.aiBrief) return [{ igUsername: "myshop", name: "My Shop" }];
          fail();
          const s = shop(a.where.tenantId);
          return s ? [{ aiBrief: s.brief ?? null, defaultDm: s.defaultDm ?? null }] : [];
        },
      },
      shopRule: {
        findMany: async (a: { where: { tenantId: string; status: { in: string[] } } }) => {
          fail();
          return (shop(a.where.tenantId)?.rules ?? []).filter((r) => a.where.status.in.includes(r.status));
        },
      },
      mcpApiKey: { findUnique: async () => ({ name: "Test key" }) },
      mcpGrant: { findUnique: async () => ({ clientId: "c1" }) },
      mcpClient: { findUnique: async () => ({ name: "Claude" }) },
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => ({ cap: 2, have: { TIKTOK: 1 } }) }));
vi.mock("@/lib/storage", () => ({ head: async () => ({ size: 1000, contentType: "image/jpeg" }), isStorageHost: (host: string) => host === "media.gituas.com" }));
vi.mock("@/lib/upload-rules", () => ({ uploadRuleFor: async () => ({ types: ["image/jpeg"], max: 1_000_000 }) }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: h.role }), loadAccountLists: vi.fn(), loadConnections: vi.fn(), loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn() }));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: vi.fn() }));
vi.mock("@/lib/i18n", async () => {
  const [{ ckb }, { ar }, { en }] = await Promise.all([import("@/lib/i18n/ckb"), import("@/lib/i18n/ar"), import("@/lib/i18n/en")]);
  return { dict: (l: string) => (l === "ar" ? ar : l === "en" ? en : ckb), getLang: async () => "en" };
});
vi.mock("@/lib/chat/tools/writes", async () => {
  const { z } = await import("zod");
  const fake = (name: string, schema: unknown, permission: string, risk: string) => ({
    name,
    description: name,
    schema,
    kinds: ["shop"],
    permission,
    risk,
    textFields: [name === "post_now" || name === "schedule_post" ? "caption" : "text"],
    label: () => name,
    card: vi.fn(async () => ({ title: name, lines: [] })),
    execute: vi.fn(async () => ({ ok: true, text: "Done." })),
  });
  const post = z.object({ caption: z.string().trim().max(2000).default(""), targets: z.array(z.enum(["FB", "IG"])).min(1).max(2), media: z.string().optional() });
  return {
    WRITE_TOOLS: [
      fake("post_now", post, "publish", "public"),
      fake("schedule_post", post.extend({ when: z.string() }), "publish", "public"),
      fake("reply_to_comment", z.object({ platform: z.enum(["FB", "IG"]), comment: z.string().min(1), text: z.string().trim().min(1) }), "engage", "outbound"),
      fake("send_message", z.object({ platform: z.enum(["FB", "IG", "WA"]), conversation: z.string().min(1), text: z.string().trim().min(1) }), "engage", "outbound"),
    ],
  };
});

import { cleanOutbound, ownerCorpus, ownPiece } from "@/lib/chat/guard";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import type { McpAuth } from "@/lib/mcp/auth";
import { ownerFacts, writeTools } from "@/lib/mcp/tools/writes";
import { OWN_LINKS_MAX, ownLinkFacts, parseOwnEntry } from "@/lib/shop/own-links";
import { addOwnLinkAction, removeOwnLinkAction } from "@/app/app/links/actions";

const LINK = "https://shop.example.com/order";
const PAGE = `https://gituas.com/app/links?add=${encodeURIComponent(LINK)}`;
const auth = (o: Partial<McpAuth> = {}): McpAuth => ({ kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], ...o });
const call = (name: string, args: Record<string, unknown>, a: McpAuth = auth()) => writeTools.find((x) => x.name === name)!.run(args, { auth: a });
const chat = (name: string) => WRITE_TOOLS.find((x) => x.name === name) as unknown as { card: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn> };
const sent = (name: string) => (chat(name).execute.mock.calls.at(-1)![1] as { text?: string; caption?: string });
const message = (text: string, more: Record<string, unknown> = {}) => ({ platform: "FB", conversation: "cv1", text, ...more });
const rule = (status: string, text: string) => ({ status, spec: { actions: [{ do: "reply", texts: { default: text } }, { do: "flag_owner", note: "https://note.example.com/x" }] } });
/** What the guard leaves of a text for workspace t1. */
const cleaned = async (text: string, tenantId = "t1") => cleanOutbound(text, ownerCorpus(await ownerFacts(tenantId)));

beforeEach(() => {
  h.counters.clear();
  h.audit.length = 0;
  h.media.length = 0;
  h.links.length = 0;
  h.broken = false;
  h.role = "OWNER";
  h.shops = { t1: { saved: [], rules: [] }, t2: { saved: [], rules: [] } };
  process.env.AUTH_SECRET = "test-secret";
  for (const t of WRITE_TOOLS as unknown as { card: ReturnType<typeof vi.fn>; execute: ReturnType<typeof vi.fn> }[]) {
    t.card.mockReset().mockResolvedValue({ title: "x", lines: [] });
    t.execute.mockReset().mockResolvedValue({ ok: true, text: "Done." });
  }
});

describe("a private message with an address that is not the owner's", () => {
  const args = message(`Order here: ${LINK}`, { request_id: "r1" });

  it("is not sent, spends nothing, and says what and where to save it", async () => {
    const r = await call("send_message", args);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Nothing was sent: /);
    expect(r.text).toContain(LINK);
    expect(r.text).toContain(PAGE);
    expect(r.text).toMatch(/standing rule may carry links.*owner confirms/);
    expect(chat("send_message").card).not.toHaveBeenCalled();
    expect(chat("send_message").execute).not.toHaveBeenCalled();
    expect(h.counters.size).toBe(0);
    expect(h.audit.at(-1)!.data.metadata).toMatchObject({ ok: false, reason: "refused" });
    expect(JSON.stringify(h.audit)).not.toContain("shop.example.com");
  });

  it("goes out with the exact text once saved, with the same request_id", async () => {
    expect((await call("send_message", args)).isError).toBe(true);
    expect(await addOwnLinkAction("t1", LINK)).toEqual({ ok: true, items: [LINK] });
    const r = await call("send_message", args);
    expect(r.isError).toBeUndefined();
    expect(sent("send_message").text).toBe(`Order here: ${LINK}`);
    expect(chat("send_message").execute).toHaveBeenCalledTimes(1);
    // The same id again is the first answer, and nothing is sent twice.
    expect((await call("send_message", args)).text).toMatch(/already done/);
    expect(chat("send_message").execute).toHaveBeenCalledTimes(1);
  });

  it("does not count another workspace's saved link", async () => {
    h.shops.t2.saved = [LINK];
    expect((await call("send_message", args)).isError).toBe(true);
    expect((await call("send_message", args, auth({ tenantId: "t2" }))).isError).toBeUndefined();
  });

  it("offers no page for what the list cannot hold (an e-mail address)", async () => {
    const r = await call("send_message", message("Write to someone@evil.example.com"));
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain("/app/links");
  });
});

describe("whole pieces only", () => {
  it("keeps the saved address and blocks its look-alikes", async () => {
    h.shops.t1.saved = [LINK];
    for (const same of [LINK, "http://www.shop.example.com/order/", "shop.example.com/order", "SHOP.example.com/order", `(${LINK}).`, `${LINK}\u{1F447}`, `${LINK}${String.fromCharCode(0x200c)}ەکە`]) {
      expect(await cleaned(`See ${same}`), same).toBe(`See ${same}`);
    }
    for (const other of [
      `${LINK}-evil`,
      `${LINK}/evil`,
      `${LINK}?to=evil`,
      "https://shop.example.com/Order",
      "https://shop.example.com",
      "https://shop.example.com.evil.com/order",
      "shop.example.com.evil.com",
      "example.com",
      "https://evil.shop.example.com/order",
      "https://shop.example.com/order@evil.com",
      "https://shop.example.com/order\u{1F447}.evil.com",
      `https://evil.com/?u=${LINK}`,
    ]) {
      expect(await cleaned(`See ${other}`), other).not.toContain("example.com/order");
      expect(await cleaned(`See ${other}`), other).not.toMatch(/evil|example\.com/i);
    }
  });

  it("lets no tail continue the address into another site", async () => {
    h.shops.t1.saved = [LINK];
    const wide = (s: string) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join("");
    const zwnj = String.fromCharCode(0x200c);
    for (const tail of [`\u{1F447}${wide(".evil.com")}`, `\u{1F447}${wide("@evil.com")}`, `${zwnj}${wide(".evil.com/x")}`, "\u{1F447}.эвил.рф", "\u{1F447}\u3002عربي", "\u24C2"]) {
      expect(await cleaned(`See ${LINK}${tail}`), tail).not.toContain("example.com/order");
    }
    // Sentence marks around an emoji are still no part of the address.
    for (const tail of ["\u{1F447}.", ".\u{1F447}", "!\u{1F447}"]) expect(await cleaned(`See ${LINK}${tail}`), tail).toBe(`See ${LINK}${tail}`);
  });

  it("does not let a shorter piece of a saved entry out", async () => {
    h.shops.t1.saved = ["https://t.me/myshopbot", "https://my-shop.com/a", "@myshop_iq", "+964 750 123 4567"];
    expect(await cleaned("t.me/myshop")).toBe("");
    expect(await cleaned("shop.com")).toBe("");
    expect(await cleaned("@myshop_i")).toBe("");
    expect(await cleaned("@myshop_iq2")).toBe("");
    expect(await cleaned("call 0750 123 4567")).toBe("call");
    expect(await cleaned("call +9647501234")).toBe("call");
  });

  it("keeps a saved number however it is spaced, a saved handle, and the digits inside a saved link", async () => {
    h.shops.t1.saved = ["0750 999 8877", "@second.shop", "https://maps.example.com/?q=36.19000,44.01000"];
    const text = "07509998877 or 0750-999-8877, @second.shop. https://maps.example.com/?q=36.19000,44.01000";
    expect(await cleaned(text)).toBe(text);
  });
});

describe("what the owner already wrote", () => {
  it("counts a link in a confirmed rule's message, not in a deleted rule or a note", async () => {
    h.shops.t1.rules = [rule("PAUSED", `Here: ${LINK}`), rule("ARCHIVED", "https://old.example.com/x")];
    expect((await call("send_message", message(`Here: ${LINK}`))).isError).toBeUndefined();
    expect(sent("send_message").text).toBe(`Here: ${LINK}`);
    expect((await call("send_message", message("https://old.example.com/x"))).isError).toBe(true);
    expect((await call("send_message", message("https://note.example.com/x"))).isError).toBe(true);
  });

  it("counts the links, numbers and handles of the shop's own texts for its automatic replies", async () => {
    h.shops.t1.brief = "Our page is myshop.store/menu and our driver is @fast_driver";
    h.shops.t1.defaultDm = "تەلەفۆن: ٠٧٥٠٥٥٥٤٤٣٣";
    const text = "https://myshop.store/menu @fast_driver 07505554433";
    expect(await cleaned(text)).toBe(text);
    expect(await cleaned(text, "t2")).toBe("");
  });

  it("never throws when nothing can be read: the shop's number still counts and the rest is removed", async () => {
    h.shops.t1.saved = [LINK];
    h.broken = true;
    expect(await ownLinkFacts("t1")).toEqual([]);
    expect(await ownerFacts("t1")).toContain("07701112233");
    expect((await call("send_message", message(LINK))).isError).toBe(true);
  });
});

describe("posts and public replies", () => {
  it("go out without the piece, and the answer names it and the page", async () => {
    const r = await call("post_now", { platforms: ["facebook"], caption: `New shoes ${LINK}` });
    expect(r.isError).toBeUndefined();
    expect(sent("post_now").caption).toBe("New shoes");
    expect(r.text).toMatch(/were removed/);
    expect(r.text).toContain(`so removed: ${LINK}.`);
    expect(r.text).toContain(PAGE);
    expect(JSON.stringify(h.audit)).not.toContain("shop.example.com");
    const reply = await call("reply_to_comment", { platform: "FB", comment: "c1", text: `Yes ${LINK}` });
    expect(sent("reply_to_comment").text).toBe("Yes");
    expect(reply.text).toContain(PAGE);
  });

  it("name what a TikTok link leaves out too", async () => {
    h.media.push({ id: "m1", tenantId: "t1", url: "https://media.gituas.com/a.jpg", pathname: "merchant/t1/mcp/a.jpg", kind: "image" });
    const r = await call("post_now", { platforms: ["tiktok"], caption: `New ${LINK}`, media_id: "m1" });
    expect(r.text).toContain(PAGE);
    h.shops.t1.saved = [LINK];
    const again = await call("post_now", { platforms: ["tiktok"], caption: `New ${LINK}`, media_id: "m1" });
    expect(again.text).not.toContain("/app/links");
    expect((h.links.at(-1)!.payload as { caption: string }).caption).toBe(`New ${LINK}`);
  });
});

describe("the saved list", () => {
  it("takes https links, phone numbers and @handles only", () => {
    expect(parseOwnEntry(" shop.example.com/a ")).toEqual({ kind: "link", value: "https://shop.example.com/a" });
    expect(parseOwnEntry("+964 750 123 4567")).toEqual({ kind: "phone", value: "+964 750 123 4567" });
    expect(parseOwnEntry("@my.shop")).toEqual({ kind: "handle", value: "@my.shop" });
    for (const bad of ["", "hello", "http://shop.example.com", "javascript:alert(1)", "https://a b.com", "https://user@evil.com", "https://shоp.com", "12345", "@a", `https://a.com/${"x".repeat(200)}`, 7]) {
      expect(parseOwnEntry(bad), String(bad)).toBeNull();
    }
  });

  it("is changed by the owner or an admin of that workspace only, and holds 20", async () => {
    h.role = "MEMBER";
    expect(await addOwnLinkAction("t1", LINK)).toEqual({ ok: false, code: "forbidden" });
    h.role = "ADMIN";
    expect(await addOwnLinkAction("t2", LINK)).toEqual({ ok: false, code: "forbidden" });
    h.shops.t1.saved = Array.from({ length: OWN_LINKS_MAX }, (_, i) => `https://a${i}.example.com`);
    expect(await addOwnLinkAction("t1", LINK)).toEqual({ ok: false, code: "full" });
    expect((await removeOwnLinkAction("t1", "https://a0.example.com")).ok).toBe(true);
    expect(await addOwnLinkAction("t1", "not a link")).toEqual({ ok: false, code: "invalid" });
    expect((await addOwnLinkAction("t1", LINK)).ok).toBe(true);
    expect(h.shops.t1.saved).toContain(LINK);
    expect(h.shops.t2.saved).toEqual([]);
  });

  it("leaves a corpus without own pieces as it was", () => {
    expect(ownerCorpus(["My Shop", "07701112233"])).toBe("my shop\n07701112233");
    expect(cleanOutbound(LINK, ownerCorpus([ownPiece("link", LINK)]))).toBe(LINK);
  });
});
