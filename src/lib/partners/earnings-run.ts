// The daily step that freezes what partners earned. A sale whose paid period has ended is written once into PartnerEarning (keyed by the
// invoice id), so a later change in the cost rules or in the price lists never rewrites what a partner was shown as final.
// Called from the billing cron, guarded by PARTNERS_ENABLED and never blocking: it never throws, and a failure only means the same sales
// are tried again tomorrow (until then they are still shown, computed live).

import { db } from "@/lib/db";
import { dueToFreeze } from "@/lib/partners/earnings";
import { partnersEnabled } from "@/lib/partners/flag";

export interface FreezeResult {
  due: number;
  frozen: number;
}

export async function freezePartnerEarnings(now: Date = new Date()): Promise<FreezeResult | null> {
  try {
    if (!partnersEnabled()) return null;
    const due = await dueToFreeze(now);
    if (due.length === 0) return { due: 0, frozen: 0 };
    // skipDuplicates + the unique invoiceId: a second run, or two at once, writes each sale once and never overwrites a stored row.
    const done = await db.partnerEarning.createMany({
      skipDuplicates: true,
      data: due.map(({ partnerId, shopNo, sale: s }) => ({
        partnerId,
        invoiceId: s.invoiceId,
        shopNo,
        product: s.product,
        planCode: s.plan,
        paidAt: s.paidAt,
        periodEnd: s.periodEnd,
        revenueIqd: s.revenueIqd,
        feeIqd: s.feeIqd,
        costsIqd: s.costsIqd,
        profitIqd: s.profitIqd,
        shareIqd: s.shareIqd,
        parts: s.parts.map((p) => ({ key: p.key, iqd: p.iqd, basis: p.basis })),
      })),
    });
    return { due: due.length, frozen: done.count };
  } catch {
    return null;
  }
}
