import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { confirmInvoice } from "@/lib/billing/invoices";
import { signatureValid } from "@/lib/billing/wayl";
import { takeDaily } from "@/lib/ai/slots";
import { callerKey } from "@/lib/mcp/http";
import { sha256hex } from "@/lib/mcp/tokens";
import { noteFault } from "@/lib/ops/fault-words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Wayl calls this when a link's status changes. The payload only tells us which
 * invoice to look at: confirmInvoice() asks Wayl's API itself before anything is
 * marked paid, so a forged call can at most trigger a harmless re-check.
 */
// Unsigned calls are still accepted (owner can make the header mandatory once Wayl docs confirm every webhook is signed).
const UNSIGNED_PER_INVOICE_DAY = 50;
const UNSIGNED_PER_IP_DAY = 500;

export async function POST(req: Request) {
  const raw = await req.text();
  let ref: string | null = null;
  try {
    const j = JSON.parse(raw) as { referenceId?: unknown; data?: { referenceId?: unknown } };
    ref = typeof j.referenceId === "string" ? j.referenceId : typeof j.data?.referenceId === "string" ? j.data.referenceId : null;
  } catch {
    /* not JSON */
  }
  if (!ref) return NextResponse.json({ error: "bad payload" }, { status: 400 });
  const inv = await db.invoice.findUnique({ where: { id: ref }, select: { id: true, webhookSecret: true } });
  if (!inv) return NextResponse.json({ ok: true }); // not ours; don't make Wayl retry
  const sig = req.headers.get("x-wayl-signature-256");
  if (sig) {
    if (!signatureValid(raw, sig, inv.webhookSecret)) {
      noteFault("payment", "webhook signature");
      return NextResponse.json({ error: "bad signature" }, { status: 401 });
    }
  } else {
    const [a, b] = await Promise.all([
      takeDaily(`waylinv:${inv.id}`, "wayl_unsigned_inv_day", 1, UNSIGNED_PER_INVOICE_DAY),
      takeDaily(`waylip:${sha256hex(callerKey(req)).slice(0, 24)}`, "wayl_unsigned_ip_day", 1, UNSIGNED_PER_IP_DAY),
    ]);
    if (a < 1 || b < 1) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  const result = await confirmInvoice(inv.id);
  // Wayl could not be asked: answer 503 so Wayl retries the webhook.
  if (result === "error") return NextResponse.json({ error: "wayl unavailable" }, { status: 503 });
  return NextResponse.json({ ok: true, result });
}
