import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { loadBadCod, priorBadCodCount } from "@/lib/orders/bad-cod";
import { loadOrderStats } from "@/lib/orders/page-stats";
import { shopCurrency } from "@/lib/workspace/outside";
import { currentWorkspace, requireWorkspace } from "../data";
import { OrdersClient, type OrderView } from "./orders-client";

export const dynamic = "force-dynamic";

/** The newest orders shown in the list; the by-city card always counts all of them. */
const LIST_LIMIT = 200;
/** Products offered in the new-order picker: far more than any shop lists, but never unbounded. */
const PRODUCT_LIMIT = 500;

export default async function OrdersPage() {
  const ws = await requireWorkspace();
  const lang = await getLang();
  if (!can(ws.role, "engage")) return <p className="gm-note warn">{dict(lang).common.notAllowed}</p>;

  const now = Date.now();
  const [orders, stats, products, badCod] = await Promise.all([
    db.order.findMany({ where: { tenantId: ws.id }, orderBy: { createdAt: "desc" }, take: LIST_LIMIT }),
    // Counted in the database (the last year by city, the last two weeks for the report): nothing is read row by row.
    loadOrderStats(ws.id, lang, now),
    db.product.findMany({ where: { active: true, store: { tenantId: ws.id } }, include: { variants: { orderBy: { position: "asc" } } }, orderBy: { name: "asc" }, take: PRODUCT_LIMIT }),
    // The shop's own bad-COD marks (this workspace only): they feed the quiet warning on a repeat number.
    loadBadCod(ws.id),
  ]);

  const views: OrderView[] = orders.map((o) => ({
    id: o.id,
    customerName: o.customerName,
    phone: o.phone,
    city: o.city,
    address: o.address,
    productId: o.productId,
    productName: o.productName,
    variantLabel: o.variantLabel,
    amountMinor: o.amountMinor,
    currency: o.currency,
    deliveryFeeMinor: o.deliveryFeeMinor,
    cod: o.cod,
    status: o.status,
    source: o.source,
    note: o.note,
    collect: o.collect,
    codOutcome: o.codOutcome,
    priorBadCod: priorBadCodCount(o, badCod.flagged, badCod.storeCount),
  }));

  return (
    <OrdersClient
      orders={views}
      cityCards={stats.cityCards}
      week={stats.week}
      outside={ws.region === "outside"}
      shopMoney={ws.region === "outside" ? await shopCurrency(ws.id) : undefined}
      products={products.map((p) => ({
        id: p.id,
        name: p.name,
        variants: p.variants.map((v) => ({ label: v.label, amountMinor: v.amountMinor, currency: v.currency, inStock: v.inStock })),
      }))}
    />
  );
}
