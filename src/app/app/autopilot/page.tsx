import { storeChoices } from "@/lib/shop/store-labels";
import Link from "next/link";

import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import type { AutoDraft } from "@/lib/shop/autopilot";
import { effectiveMode } from "@/lib/shop/autopilot-plan";
import { loadShopState } from "@/lib/shop/state";
import { studioReadyFor } from "@/lib/studio/ready";
import { loadConnections, requireWorkspace } from "../data";
import { storeView } from "../automation/store-view";
import { AutopilotClient } from "./autopilot-client";
import { zoneOf } from "@/lib/time-zone";

export const dynamic = "force-dynamic";

/** Auto posts: the shop autopilot (posts with the products' photos and videos), apart from the replies. */
export default async function AutopilotPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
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
  const { store } = state;
  const draft = store.autoDraft as AutoDraft | null;
  return (
    <AutopilotClient
      key={store.id}
      store={storeView(store, ws.region, zoneOf(ws))}
      stores={await storeChoices(ws.id, state.stores, state.store.id)}
      paid={effectiveMode("PUBLISH", state.usage.plan, state.usage.aiPlan) === "PUBLISH"}
      lastDraft={draft?.media?.url ? { caption: draft.caption, thumb: draft.media.url, at: draft.at } : null}
      studio={studioReadyFor(ws.id)}
    />
  );
}
