import Link from "next/link";

import { openOrdersWithBadCod } from "@/lib/orders/bad-cod";
import { dict, type Lang } from "@/lib/i18n";

/**
 * ML-6: a quiet note on Today when a still-open order comes from a number this same shop marked as refused / not collected before.
 * Advisory only: it never blocks an order. The read has its own fallback, so a failure only hides the note.
 */
export async function TodayBadCod({ tenantId, lang }: { tenantId: string; lang: Lang }) {
  const n = await openOrdersWithBadCod(tenantId).catch(() => 0);
  if (n <= 0) return null;
  const b = dict(lang).orders.badCod;
  return (
    <p className="gm-note warn" style={{ marginBottom: 14 }}>
      {b.today(n)}{" "}
      <Link href="/app/orders" className="gm-link">
        {b.todayCta}
      </Link>
    </p>
  );
}
