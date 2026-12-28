import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit D3 and D5 from the chat: a price added outside Iraq is in dollars, and a WhatsApp number needs its country code.

const db = vi.hoisted(() => ({ tenant: { findUnique: vi.fn() }, productVariant: { findFirst: vi.fn(async (): Promise<{ currency: string } | null> => null) }, product: { findFirst: vi.fn() }, store: { findMany: vi.fn(async () => [{ id: "s1", name: "S" }]) } }));
const save = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ ok: true })));
vi.mock("@/lib/db", () => ({ db }));
// What the shared runner reads before it saves (add_product runs through it, as on the classic screen).
vi.mock("@/app/app/data", () => ({ loadConnections: vi.fn(async () => ({ META_FACEBOOK: {}, META_INSTAGRAM: {} })) }));
vi.mock("@/lib/shop/tenant-plans", () => ({ limitsOf: vi.fn(async () => ({ videos: { PRO: 0 } })) }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/app/app/automation/actions", () => ({ saveProductAction: save, saveStoreSettingsAction: vi.fn(), archiveProductAction: vi.fn() }));
vi.mock("@/lib/chat/tools/writes-common", async (original) => ({
  ...(await original<object>()),
  shopFor: async () => ({ productId: "p1", productName: "Dress", shopName: "S", shopCount: 1, store: { id: "s1" }, conns: undefined }),
}));

import { NEW_WRITE_TOOLS } from "@/lib/chat/tools/writes-new";
import { SHOP_WRITE_TOOLS } from "@/lib/chat/tools/writes-shop";
import type { ToolCtx, WriteTool } from "@/lib/chat/types";

const ctx: ToolCtx = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 60_000 };
const tool = (list: readonly WriteTool[], name: string) => list.find((t) => t.name === name)! as unknown as { card: (c: ToolCtx, a: object) => Promise<{ lines: { label: string; value: string }[] }>; execute: (c: ToolCtx, a: object) => Promise<{ ok: boolean }> };
const region = (r: string | null) => db.tenant.findUnique.mockResolvedValue({ region: r });
const product = (variants: object[]) => db.product.findFirst.mockResolvedValue({ id: "p1", name: "Dress", description: null, photos: [], variants });
const savedPrice = () => (save.mock.calls.at(-1)![2] as { variants: { price: string; currency: string }[] }).variants[0];

beforeEach(() => vi.clearAllMocks());

describe("the first price of a product", () => {
  it("is in dollars outside Iraq and in dinar in Iraq", async () => {
    product([]);
    region("outside");
    await tool(NEW_WRITE_TOOLS, "update_product").execute(ctx, { product: "Dress", price: "25" });
    expect(savedPrice()).toMatchObject({ price: "25", currency: "USD" });
    region("iraq");
    await tool(NEW_WRITE_TOOLS, "update_product").execute(ctx, { product: "Dress", price: "25000" });
    expect(savedPrice()).toMatchObject({ currency: "IQD" });
  });

  it("changes a dollar price outside Iraq, and leaves a stored dinar price in dinar", async () => {
    region("outside");
    product([{ label: "", amountMinor: 2500, currency: "USD", inStock: true }]);
    const card = await tool(NEW_WRITE_TOOLS, "update_product").card(ctx, { product: "Dress", price: "30" });
    expect(card.lines.map((l) => l.value).join(" ")).toContain("$30");
    product([{ label: "", amountMinor: 25, currency: "IQD", inStock: true }]);
    await tool(NEW_WRITE_TOOLS, "update_product").execute(ctx, { product: "Dress", price: "30" });
    expect(savedPrice()).toMatchObject({ currency: "IQD" });
  });
});

describe("add_product", () => {
  it("saves dollars outside Iraq and says so on the card", async () => {
    region("outside");
    const args = { name: "Mug", description: "", price: "12.50", inStock: true, photos: [] };
    const card = await tool(SHOP_WRITE_TOOLS, "add_product").card(ctx, args);
    expect(card.lines.map((l) => l.label)).toContain("Price (USD)");
    await tool(SHOP_WRITE_TOOLS, "add_product").execute(ctx, args);
    expect(savedPrice()).toEqual({ label: "", price: "12.50", currency: "USD", inStock: true });
  });
});

describe("a shop outside Iraq that sells in euros", () => {
  const args = { name: "Mug", description: "", price: "12,50", inStock: true, photos: [] };

  it("adds the next product in euros, and the card says so", async () => {
    region("outside");
    db.productVariant.findFirst.mockResolvedValue({ currency: "EUR" });
    const card = await tool(SHOP_WRITE_TOOLS, "add_product").card(ctx, args);
    expect(card.lines.map((l) => l.label)).toContain("Price (EUR)");
    await tool(SHOP_WRITE_TOOLS, "add_product").execute(ctx, args);
    expect(savedPrice()).toEqual({ label: "", price: "12,50", currency: "EUR", inStock: true });
    db.productVariant.findFirst.mockResolvedValue(null);
  });

  it("reads a comma as cents when it changes a price", async () => {
    region("outside");
    product([{ label: "", amountMinor: 1000, currency: "EUR", inStock: true }]);
    const card = await tool(NEW_WRITE_TOOLS, "update_product").card(ctx, { product: "Dress", price: "12,50" });
    expect(card.lines.map((l) => l.value).join(" ")).toContain("€12.50");
  });
});

describe("set_whatsapp_number", () => {
  it("refuses a local number outside Iraq only", async () => {
    region("outside");
    await expect(tool(SHOP_WRITE_TOOLS, "set_whatsapp_number").card(ctx, { number: "07911 123456" })).rejects.toThrow(/country code/);
    region("iraq");
    await expect(tool(SHOP_WRITE_TOOLS, "set_whatsapp_number").card(ctx, { number: "0770 123 4567" })).resolves.toBeTruthy();
  });
});
