import { confirmInvoice, INVOICE_TTL_MS } from "@/lib/billing/invoices";
import { db } from "@/lib/db";
import { loadConnections } from "../data";
import type { InvoiceRow } from "./billing-client";
import type { WorkspaceAccounts } from "./chips";

/**
 * The buyer comes back from Wayl with ?invoice=<id>. Ask Wayl about it, but only when the
 * invoice belongs to this workspace, so one workspace cannot poke another's invoices.
 */
export async function settleReturn(tenantId: string, invoiceId: unknown): Promise<"paid" | "paid_test" | "pending" | null> {
  if (typeof invoiceId !== "string" || !invoiceId) return null;
  const own = await db.invoice.findFirst({ where: { id: invoiceId, tenantId }, select: { id: true } });
  if (!own) return null;
  // Wayl or the database failing must not take the whole billing page down with it.
  const r = await confirmInvoice(own.id).catch(() => "error" as const);
  if (r === "missing") return null;
  return r === "error" ? "pending" : r; // Wayl unreachable reads like pending: the buyer refreshes.
}

/** How long the billing page waits for Wayl about unsettled invoices; a slower check finishes by itself. */
const PENDING_WAIT_MS = 4_000;

/**
 * A buyer whose webhook was missed and who did not come back by the return link: opening the billing page asks Wayl about this
 * workspace's own newest unsettled invoices (at most 3, not older than the daily sweep's age). confirmInvoice applies a
 * payment once only. Never throws.
 */
export async function settlePending(tenantId: string, returned?: unknown): Promise<void> {
  try {
    const rows = await db.invoice.findMany({
      where: { tenantId, status: "PENDING", url: { not: null }, createdAt: { gte: new Date(Date.now() - INVOICE_TTL_MS) } },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { id: true },
    });
    // The invoice of the return link was asked about already (settleReturn).
    const checks = Promise.all(rows.filter((r) => r.id !== returned).map((r) => confirmInvoice(r.id).catch(() => undefined)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([checks, new Promise((done) => (timer = setTimeout(done, PENDING_WAIT_MS)))]);
    clearTimeout(timer);
  } catch {
    /* the page still shows; the webhook and the daily run settle it */
  }
}

/** The workspace's last 10 invoices, newest first. */
export async function loadInvoices(tenantId: string): Promise<InvoiceRow[]> {
  const rows = await db.invoice.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, product: true, plan: true, amountIqd: true, status: true, createdAt: true, paidAt: true, storeId: true },
  });
  return rows.map((r) => ({
    id: r.id,
    product: r.product,
    plan: r.plan,
    amountIqd: r.amountIqd,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    paidAt: r.paidAt ? r.paidAt.toISOString() : null,
    storeId: r.storeId,
  }));
}

/** Every platform account the workspace has connected, as the billing page shows them. */
export async function loadAccounts(tenantId: string): Promise<WorkspaceAccounts> {
  const conns = await loadConnections(tenantId);
  return { fb: conns.META_FACEBOOK, ig: conns.META_INSTAGRAM, tt: conns.TIKTOK, yt: conns.YOUTUBE };
}
