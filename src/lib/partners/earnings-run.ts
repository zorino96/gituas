// The daily step that freezes what partners earned. A sale whose figures are final (its paid period has ended, and for a sale that reads the
// calendar counters the month it ended in is over, and nothing of it is still being used in a later plan: earnings-calc.ts, "Status") is written once into PartnerEarning, keyed by the invoice id, so a
// later change in the cost rules or in the price lists never rewrites what a partner was shown as final.
// Called from the billing cron, guarded by PARTNERS_ENABLED and never blocking: it never throws, and a failure only means the same sales
// are tried again tomorrow (until then they are still shown, computed live).

import { db } from "@/lib/db";
import { dueToFreeze } from "@/lib/partners/earnings";
import { partnersEnabled } from "@/lib/partners/flag";

/** The most sales one daily run stores; the rest wait for the next run (they are still shown, computed live, until then). */
export const MAX_FREEZE_PER_RUN = 500;

export interface FreezeResult {
  due: number;
  frozen: number;
}

export async function freezePartnerEarnings(now: Date = new Date()): Promise<FreezeResult | null> {
  try {
    if (!partnersEnabled()) return null;
    const all = await dueToFreeze(now);
    if (all.length === 0) return { due: 0, frozen: 0 };
    const due = all.slice(0, MAX_FREEZE_PER_RUN);
    // skipDuplicates + the unique invoiceId: a second run, or two at once, writes each sale once and never overwrites a stored row.
    const done = await db.partnerEarning.createMany({
      skipDuplicates: true,
      data: due.map(({ partnerId, shopNo, sale }) => ({
        partnerId,
        invoiceId: sale.invoiceId,
        shopNo,
        product: sale.product,
        planCode: sale.plan,
        paidAt: sale.paidAt,
        periodEnd: sale.periodEnd,
        revenueIqd: sale.revenueIqd,
        feeIqd: sale.feeIqd,
        costsIqd: sale.costsIqd,
        profitIqd: sale.profitIqd,
        shareIqd: sale.shareIqd,
        parts: sale.parts.map((p) => ({ key: p.key, iqd: p.iqd, basis: p.basis })),
      })),
    });
    return { due: all.length, frozen: done.count };
  } catch {
    return null;
  }
}
