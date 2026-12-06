// Whether the workspace's WhatsApp business account has a payment method (G-32). The WhatsApp screen and the MCP tool both call this.
// Nothing is stored in our database: Meta keeps the answer, read when asked.

import { db } from "@/lib/db";
import { accountFor } from "@/lib/shop/meta-client";
import { paymentFunding } from "@/lib/whatsapp/cloud";

export type PaymentStatus = { ok: true; missing: boolean | null } | { ok: false; reason: "not_connected" | "failed"; error?: string };

/** missing: true when WhatsApp reports no payment method, false when it reports one, null when the answer does not say. */
export async function paymentStatusOf(tenantId: string): Promise<PaymentStatus> {
  const store = await db.store.findFirst({
    where: { tenantId, waPhoneNumberId: { not: null } },
    select: { tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true },
  });
  if (!store?.waBusinessId) return { ok: false, reason: "not_connected" };
  const acc = await accountFor(store, "WHATSAPP");
  if (!acc) return { ok: false, reason: "not_connected" };
  const r = await paymentFunding(store.waBusinessId, acc.token);
  return r.ok ? { ok: true, missing: r.missing } : { ok: false, reason: "failed", error: r.error };
}
