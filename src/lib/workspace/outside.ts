// What differs for a shop opened outside Iraq (Tenant.region "outside", src/lib/i18n/ip-place.ts). Every other value, and any
// read that fails, means the Iraqi behaviour.

import { db } from "@/lib/db";
import { isLang, type Lang } from "@/lib/i18n/lang";
import { cityFees, type CardStore } from "@/lib/shop/compose";

export async function isOutsideShop(tenantId: string): Promise<boolean> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { region: true } });
    return t?.region === "outside";
  } catch {
    return false;
  }
}

/** The language the owner uses in the app (TenantUiLang), for text made where there is no request. */
export async function ownerUiLang(tenantId: string, fallback: Lang = "ckb"): Promise<Lang> {
  try {
    const row = await db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } });
    return isLang(row?.lang) ? row.lang : fallback;
  } catch {
    return fallback;
  }
}

type StoredFees = Partial<Pick<CardStore, "deliveryFeeMinor" | "deliveryCurrency" | "deliveryCityFees">>;

/**
 * The currency delivery fees are saved in. Iraq: dinar. Outside: the one the owner picked, else dollars. A stored amount that
 * this save does not write again keeps its own currency (there is one currency for all of a store's fees), so it is never
 * read as something else.
 */
export function feeCurrency(outside: boolean, stored: StoredFees, sent: { fee?: boolean; cities?: boolean; currency?: string }): "IQD" | "USD" {
  if (!outside) return "IQD";
  const kept = (!sent.fee && stored.deliveryFeeMinor != null) || (!sent.cities && Object.keys(cityFees(stored as CardStore)).length > 0);
  if (kept) return stored.deliveryCurrency === "USD" ? "USD" : "IQD";
  return sent.currency === "IQD" ? "IQD" : "USD";
}
