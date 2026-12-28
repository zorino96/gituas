import { storeChoices } from "@/lib/shop/store-labels";
import Link from "next/link";

import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { loadShopState } from "@/lib/shop/state";
import { shopCurrency } from "@/lib/workspace/outside";
import { currentWorkspace, loadConnections, requireWorkspace } from "../data";
import { ProductsClient } from "./products-client";

export const dynamic = "force-dynamic";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const ws = await requireWorkspace();
  const t = dict(await getLang());
  if (!can(ws.role, "configure")) return <p className="gm-note warn">{t.common.notAllowed}</p>;

  const sp = await searchParams;
  const conns = await loadConnections(ws.id);
  const connectedIds = [conns.META_FACEBOOK.accountId, conns.META_INSTAGRAM.accountId].filter((id): id is string => !!id);
  const state = await loadShopState(ws.id, sp.store, connectedIds);
  if (!state.store) {
    return (
      <div className="gm-empty">
        <b className="kufi">{t.automation.noPageTitle}</b>
        {t.automation.noPageBody}{" "}
        <Link href="/app/settings" className="gm-link">
          {t.automation.settingsLink}
        </Link>
      </div>
    );
  }

  return (
    <ProductsClient
      key={state.store.id}
      workspaceId={ws.id}
      storeId={state.store.id}
      outside={ws.region === "outside"}
      shopMoney={ws.region === "outside" ? await shopCurrency(ws.id) : undefined}
      stores={await storeChoices(ws.id, state.stores, state.store.id)}
      products={state.products.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description ?? "",
        photos: p.photos,
        variants: p.variants.map((v) => ({ label: v.label, amountMinor: v.amountMinor, currency: v.currency, inStock: v.inStock })),
      }))}
    />
  );
}
