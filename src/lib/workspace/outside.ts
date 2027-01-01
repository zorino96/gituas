// What differs for a shop opened outside Iraq (Tenant.region "outside", src/lib/i18n/ip-place.ts). Every other value, and any
// read that fails, means the Iraqi behaviour.

import { db } from "@/lib/db";
import { isLang, type Lang } from "@/lib/i18n/lang";
import { cityFees, type CardStore } from "@/lib/shop/compose";
import { SHOP_CURRENCIES, type ShopCurrency } from "@/lib/shop/money";

export async function isOutsideShop(tenantId: string): Promise<boolean> {
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { region: true } });
    return t?.region === "outside";
  } catch {
    return false;
  }
}

/**
 * The language the owner uses in the app (TenantUiLang), for text made where there is no request. Nothing is stored for someone who came
 * through an AI app and never opened the app: then English abroad and Sorani in Iraq, as their screens would be.
 */
export async function ownerUiLang(tenantId: string, otherwise?: Lang): Promise<Lang> {
  const fallback = otherwise ?? ((await isOutsideShop(tenantId)) ? "en" : "ckb");
  try {
    const row = await db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } });
    return isLang(row?.lang) ? row.lang : fallback;
  } catch {
    return fallback;
  }
}

export const isShopCurrency = (c: unknown): c is ShopCurrency => (SHOP_CURRENCIES as readonly unknown[]).includes(c);

/** The money of a time zone, for a shop that has priced nothing yet. A small map of where sellers are; anywhere else, dollars. */
const ZONE_MONEY: [ShopCurrency, RegExp][] = [
  ["GBP", /^Europe\/(London|Belfast|Guernsey|Isle_of_Man|Jersey)$/],
  ["EUR", /^(Europe\/(Amsterdam|Andorra|Athens|Berlin|Bratislava|Brussels|Dublin|Helsinki|Lisbon|Ljubljana|Luxembourg|Madrid|Malta|Mariehamn|Monaco|Paris|Podgorica|Riga|Rome|San_Marino|Sofia|Tallinn|Vatican|Vienna|Vilnius|Zagreb)|Asia\/(Nicosia|Famagusta)|Atlantic\/(Azores|Canary|Madeira)|Africa\/Ceuta)$/],
  ["SEK", /^Europe\/Stockholm$/],
  ["NOK", /^(Europe\/Oslo|Arctic\/Longyearbyen)$/],
  ["DKK", /^Europe\/Copenhagen$/],
  ["CHF", /^Europe\/(Zurich|Vaduz)$/],
  ["PLN", /^Europe\/Warsaw$/],
  ["TRY", /^(Europe|Asia)\/Istanbul$/],
  ["CAD", /^America\/(Toronto|Montreal|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Swift_Current|Moncton|Glace_Bay|Goose_Bay|Iqaluit|Whitehorse|Dawson|Dawson_Creek|Fort_Nelson|Yellowknife|Rankin_Inlet|Resolute|Cambridge_Bay|Inuvik|Atikokan|Blanc-Sablon|Creston)$/],
  ["MXN", /^America\/(Mexico_City|Cancun|Merida|Monterrey|Matamoros|Chihuahua|Ciudad_Juarez|Ojinaga|Mazatlan|Bahia_Banderas|Hermosillo|Tijuana)$/],
  ["BRL", /^America\/(Sao_Paulo|Araguaina|Bahia|Belem|Boa_Vista|Campo_Grande|Cuiaba|Eirunepe|Fortaleza|Maceio|Manaus|Noronha|Porto_Velho|Recife|Rio_Branco|Santarem)$/],
  ["COP", /^America\/Bogota$/],
  ["ARS", /^America\/(Argentina\/.+|Buenos_Aires|Cordoba|Mendoza|Catamarca|Jujuy)$/],
  ["CLP", /^(America\/(Santiago|Punta_Arenas|Coyhaique)|Pacific\/Easter)$/],
  ["PEN", /^America\/Lima$/],
  ["AUD", /^Australia\//],
];

export function guessCurrency(timeZone: string | null | undefined): ShopCurrency {
  return ZONE_MONEY.find(([, zones]) => zones.test(timeZone ?? ""))?.[0] ?? "USD";
}

/**
 * The currency a price given with no currency is in. Iraq: dinar. Outside: the one of the newest product, else the one of the
 * shop's time zone, else dollars.
 */
export async function shopCurrency(tenantId: string): Promise<ShopCurrency> {
  let zone: string | null | undefined;
  try {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { region: true, timeZone: true } });
    if (t?.region !== "outside") return "IQD";
    zone = t.timeZone;
  } catch {
    return "IQD";
  }
  try {
    const v = await db.productVariant.findFirst({
      where: { product: { active: true, store: { tenantId } } },
      orderBy: [{ product: { createdAt: "desc" } }, { position: "asc" }],
      select: { currency: true },
    });
    if (isShopCurrency(v?.currency)) return v.currency;
  } catch {
    // no product could be read: the time zone still says
  }
  return guessCurrency(zone);
}

type StoredFees = Partial<Pick<CardStore, "deliveryFeeMinor" | "deliveryCurrency" | "deliveryCityFees">>;

/**
 * The currency delivery fees are saved in. Iraq: dinar. Outside: the one the owner picked, else the one the stored fees are in,
 * else `fallback` (the shop's own, shopCurrency). A stored amount that this save does not write again keeps its own currency
 * (there is one currency for all of a store's fees), so it is never read as something else.
 */
export function feeCurrency(outside: boolean, stored: StoredFees, sent: { fee?: boolean; cities?: boolean; currency?: string }, fallback: ShopCurrency = "USD"): ShopCurrency {
  if (!outside) return "IQD";
  const cities = Object.values(cityFees(stored as CardStore));
  const kept = (!sent.fee && stored.deliveryFeeMinor != null) || (!sent.cities && cities.length > 0);
  const own = isShopCurrency(stored.deliveryCurrency) ? stored.deliveryCurrency : "IQD";
  if (kept) return own;
  if (isShopCurrency(sent.currency)) return sent.currency;
  // Free delivery (0) is in no currency; a real amount is.
  return (stored.deliveryFeeMinor ?? 0) > 0 || cities.some((v) => v > 0) ? own : fallback;
}
