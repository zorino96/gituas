import { storeChoices } from "@/lib/shop/store-labels";
import Link from "next/link";

import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { connectGaps } from "@/lib/oauth/gaps";
import { loadBuyerProfile } from "@/lib/orders/audience";
import { playbookEnabled } from "@/lib/shop/playbook/flag";
import { loadPlaybook } from "@/lib/shop/playbook/store";
import { PLAYBOOK_WORDS } from "@/lib/shop/playbook/text";
import { cityFees } from "@/lib/shop/compose";
import { postsOutsidePlan } from "@/lib/shop/gate";
import { loadShopState } from "@/lib/shop/state";
import { currentWorkspace, loadConnections, loadPosts, requireWorkspace } from "../data";
import { TodaySilent } from "../today-silent";
import { TrialNote } from "../trial-note";
import { AutomationClient } from "./automation-client";
import { storeView } from "./store-view";
import type { PostAutoView, PostView } from "./shared";
import { wallClock, zoneOf } from "@/lib/time-zone";
import { shopCurrency } from "@/lib/workspace/outside";

export const dynamic = "force-dynamic";

const iso = (raw: string | undefined) => {
  const t = raw ? new Date(raw) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
};

/** A shop's playbook in the reader's words; empty lists when there is none yet. */
async function playbookView(tenantId: string, storeId: string, zone: string) {
  const row = await loadPlaybook(tenantId, storeId);
  const w = PLAYBOOK_WORDS[await getLang()];
  const data = row?.data;
  return {
    questions: data?.questions.map((c) => w.questions[c]) ?? [],
    styles: data?.styles.map((c) => w.styles[c]) ?? [],
    peakHours: data?.peakHours.map((h) => `${String(h).padStart(2, "0")}:00`) ?? [],
    tips: data?.tips.map((c) => w.tips[c]) ?? [],
    updated: row?.generatedAt ? wallClock(row.generatedAt.getTime(), zone).slice(0, 10) : null,
  };
}

export default async function AutomationPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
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
  // A rules-only shop whose rules are all paused or deleted answers nothing. A count that cannot be read says nothing.
  const rulesIdle = !!store.rulesOnly && (await db.shopRule.count({ where: { storeId: store.id, status: "ACTIVE" } }).catch(() => 1)) === 0;
  // The posts alone (no comment is read), so one call a platform offers the switches for the newest 25.
  const { posts: fetched, errors } = await loadPosts(ws.id, conns, 25, { threads: false });
  // Only this store's posts: a Facebook post id starts with its Page id; Instagram posts belong to the connected account.
  const posts = fetched.filter((p) =>
    p.platform === "FB"
      ? !!store.fbPageId && p.id.startsWith(`${store.fbPageId}_`)
      : !!store.igUserId && conns.META_INSTAGRAM.accountId === store.igUserId,
  );

  const postAutomations: Record<string, PostAutoView> = {};
  for (const a of state.posts) {
    postAutomations[`${a.platform === "META_INSTAGRAM" ? "IG" : "FB"}:${a.externalPostId}`] = {
      enabled: a.enabled,
      productId: a.productId,
      templateId: a.templateId,
      activeUntil: a.activeUntil.toISOString(),
    };
  }
  const recent: PostView[] = posts.map((p) => ({ platform: p.platform, id: p.id, caption: p.caption, thumbUrl: p.thumbUrl ?? null, permalink: p.permalink ?? null, createdAt: iso(p.createdAt) }));
  const outsidePlan = postsOutsidePlan(recent, state.posts, state.usage.postSlots).map((p) => `${p.platform}:${p.id}`);
  const audience = await loadBuyerProfile(ws.id);
  const playbook = playbookEnabled() ? await playbookView(ws.id, store.id, zoneOf(ws)) : undefined;
  // Meta refused this shop's notifications after the tick was made (the tick is one for the whole shop): the line is not ticked.
  const deaf = (await connectGaps(ws.id)).some((g) => g.notSubscribed && (g.accountId === store.fbPageId || g.accountId === store.igUserId));
  // Outside Iraq fees that were never saved start in the shop's own currency.
  const shopMoney = ws.region === "outside" ? await shopCurrency(ws.id) : undefined;

  return (
    <>
      <TrialNote tenantId={ws.id} lang={await getLang()} />
      <TodaySilent tenantId={ws.id} storeId={store.id} lang={await getLang()} connection={false} />
      <AutomationClient
        key={store.id}
        store={storeView(store, ws.region, zoneOf(ws), shopMoney)}
        stores={await storeChoices(ws.id, state.stores, state.store.id)}
        templates={state.templates.map((t) => ({
          id: t.id,
          name: t.name,
          publicSamples: t.publicSamples,
          thanksSamples: t.thanksSamples,
          dmGreeting: t.dmGreeting,
          whatsappAlways: t.whatsappAlways,
        }))}
        products={state.products.map((p) => ({ id: p.id, name: p.name }))}
        postAutomations={postAutomations}
        posts={recent}
        postErrors={errors}
        usage={state.usage}
        audience={audience}
        playbook={playbook}
        rulesIdle={rulesIdle}
        outsidePlan={outsidePlan}
        deaf={deaf}
        metaShop={!!(store.fbPageId || store.igUserId)}
      />
    </>
  );
}
