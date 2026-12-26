// The payment a workspace started and did not finish (the card above the plans on /app/billing): the Wayl link still works, so it can
// be finished, or sent to someone who has a card. Nothing is offered that would take money and give nothing (see confirmInvoice).

import { db } from "@/lib/db";
import { mcpUnlimited } from "@/lib/mcp/limits";
import { can, type Role } from "@/lib/workspace/roles";
import { LINK_LIFE_DAYS, LONG_LINKS_SINCE } from "./link-life";
import { usdOfInvoice } from "./prices";

/** Offered only while the link has more than this left to live, so whoever it is sent to still has time to pay. */
const LINK_SPARE_MS = 2 * 3_600_000;
export const OPEN_PAYMENT_MAX_AGE_MS = LINK_LIFE_DAYS * 86_400_000 - LINK_SPARE_MS;

const PRODUCTS = ["AI", "MCP", "CREDITS", "SHOP"] as const;

export interface OpenPayment {
  product: (typeof PRODUCTS)[number];
  plan: string;
  /** The dollar price of what was being bought, or null for a plan that has no listed price. */
  usd: number | null;
  url: string;
}

/** Wayl says this one was paid, with another sum (confirmInvoice in invoices.ts writes it down): money did come, and a person settles it. */
export const paidWrongAmount = (inv: { lastError: string | null }): boolean => !!inv.lastError?.startsWith("amount mismatch");

/**
 * The workspace's newest invoice, when it is still waiting to be paid and paying it still makes sense. The link is handed out only to
 * a role that may pay. Never throws: a lookup that fails means no card.
 */
export async function loadOpenPayment(tenantId: string, role: Role, now = Date.now()): Promise<OpenPayment | null> {
  if (!can(role, "billing")) return null;
  try {
    const inv = await db.invoice.findFirst({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      select: { product: true, plan: true, amountIqd: true, status: true, env: true, url: true, storeId: true, createdAt: true, lastError: true },
    });
    if (!inv || inv.status !== "PENDING" || inv.env !== "live" || !inv.url || inv.createdAt < LONG_LINKS_SINCE || paidWrongAmount(inv)) return null;
    const product = PRODUCTS.find((p) => p === inv.product);
    if (!product || now - inv.createdAt.getTime() >= OPEN_PAYMENT_MAX_AGE_MS) return null;

    const [t, paidSince] = await Promise.all([
      db.tenant.findUnique({ where: { id: tenantId }, select: { unlimited: true, gituasPlan: true, gituasPaidUntil: true, mcpPlan: true, mcpPaidUntil: true } }),
      db.invoice.findFirst({ where: { tenantId, status: "PAID", OR: [{ createdAt: { gt: inv.createdAt } }, { paidAt: { gt: inv.createdAt } }] }, select: { id: true } }),
    ]);
    if (!t || t.unlimited || paidSince) return null;

    // Already running: there is nothing left to finish.
    const live = (d: Date | null | undefined) => !!d && d.getTime() > now;
    if (product === "AI" && live(t.gituasPaidUntil)) return null;
    if (product === "MCP" && (live(t.mcpPaidUntil) || mcpUnlimited(t, now))) return null;
    if (product === "SHOP") {
      // A shop that is gone, or has a test code, would get nothing from this payment.
      const store = inv.storeId ? await db.store.findFirst({ where: { id: inv.storeId, tenantId }, select: { plan: true, planPaidUntil: true } }) : null;
      if (!store || store.plan === "UNLIMITED" || live(store.planPaidUntil)) return null;
    }

    return { product, plan: inv.plan, usd: usdOfInvoice(product, inv.plan, inv.amountIqd), url: inv.url };
  } catch {
    return null;
  }
}
