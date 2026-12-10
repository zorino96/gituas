import { db } from "@/lib/db";
import { cityLabel, type CityLang } from "./cities";
import { UNKNOWN_CITY, UNKNOWN_CITY_AR, UNKNOWN_CITY_EN, type CityRow, type WeekStats } from "./stats";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const LOST = ["CANCELLED", "RETURNED"] as const;

type CityGroup = { city: string | null; _count: { _all: number }; _sum: { amountMinor: number | null } };

/** What ordersByCity gives for the same orders, from rows already grouped by city: same labels, same order. */
export function cityRowsFromGroups(groups: CityGroup[], lang: CityLang): CityRow[] {
  const rows = new Map<string, CityRow>();
  for (const g of groups) {
    const label = cityLabel(g.city, lang) || (lang === "ar" ? UNKNOWN_CITY_AR : lang === "en" ? UNKNOWN_CITY_EN : UNKNOWN_CITY);
    const row = rows.get(label) ?? { city: label, count: 0, totalMinor: 0 };
    row.count += g._count._all;
    row.totalMinor += g._sum.amountMinor ?? 0;
    rows.set(label, row);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || b.totalMinor - a.totalMinor || a.city.localeCompare(b.city));
}

/**
 * The "by city" cards (the last year, one section per currency) and the weekly report, counted in the database:
 * the page no longer reads every order of the year into memory.
 */
export async function loadOrderStats(tenantId: string, lang: CityLang, now: number): Promise<{ cityCards: { currency: string; rows: CityRow[] }[]; week: WeekStats }> {
  const notLost = { notIn: [...LOST] };
  const [byCity, thisWeek, prevOrders] = await Promise.all([
    db.order.groupBy({
      by: ["currency", "city"],
      where: { tenantId, createdAt: { gt: new Date(now - 365 * DAY) }, status: notLost },
      _count: { _all: true },
      _sum: { amountMinor: true },
    }),
    db.order.groupBy({
      by: ["currency", "productName", "status"],
      where: { tenantId, createdAt: { gt: new Date(now - WEEK), lte: new Date(now) } },
      _count: { _all: true },
      _sum: { amountMinor: true },
    }),
    db.order.count({ where: { tenantId, createdAt: { gt: new Date(now - 2 * WEEK), lte: new Date(now - WEEK) }, status: notLost } }),
  ]);

  const currencies = [...new Set(byCity.map((g) => g.currency))].sort();
  const cityCards = currencies.map((currency) => ({ currency, rows: cityRowsFromGroups(byCity.filter((g) => g.currency === currency), lang) })).filter((c) => c.rows.length > 0);

  const week: WeekStats = { orders: 0, prevOrders, totals: {}, topProduct: null, cancelled: 0 };
  const products = new Map<string, number>();
  for (const g of thisWeek) {
    const n = g._count._all;
    if ((LOST as readonly string[]).includes(g.status)) {
      week.cancelled += n;
      continue;
    }
    week.orders += n;
    week.totals[g.currency] = (week.totals[g.currency] ?? 0) + (g._sum.amountMinor ?? 0);
    if (g.productName) products.set(g.productName, (products.get(g.productName) ?? 0) + n);
  }
  week.topProduct = [...products.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { cityCards, week };
}
