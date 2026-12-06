// A price as the app shows it: the dinar first (that is what a checkout charges), the dollar price beside it.
// "29,250 IQD ($19)" in English, "٢٩٬٢٥٠ د.ع (١٩ $)" in Sorani and Arabic. The dinar is `usdToIqd` at the rate the
// server passes in (USD_IQD_RATE), never worked out again here. Safe to import from client components.

import { formatMoney, type Lang } from "@/lib/shop/money";
import { usdIqdRate, usdToIqd } from "./prices";

/** The dinar amount a dollar price is charged as, in the language's digits: "29,250 IQD". */
export function iqdLabel(usd: number, rate: number = usdIqdRate(), lang: Lang = "en"): string {
  return formatMoney(usdToIqd(usd, rate), "IQD", lang);
}

/** A dollar amount in the language's digits: "$19" or "١٩ $". */
export function usdLabel(usd: number, lang: Lang = "en"): string {
  return formatMoney(Math.round(usd * 100), "USD", lang);
}

/** `iqdLabel` with `usdLabel` in brackets: the price line of a plan, a pack or the confirm page. */
export function priceLabel(usd: number, rate: number = usdIqdRate(), lang: Lang = "en"): string {
  return `${iqdLabel(usd, rate, lang)} (${usdLabel(usd, lang)})`;
}
