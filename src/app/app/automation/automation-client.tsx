"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { planLabel } from "@/lib/billing/prices";
import { BOT_FIX, sideNames } from "@/lib/i18n/bot-fix-words";
import { brokenSides } from "@/lib/shop/broken";
import { useLang, useT } from "@/lib/i18n/client";

import { saveStoreSettingsAction } from "./actions";
import { PlaybookCard, type PlaybookView } from "./playbook-card";
import { PostsSection } from "./posts-section";
import type { BuyerProfile } from "@/lib/orders/stats";
import { CommentsSection, DeliverySection, SmartRepliesSection } from "./settings-sections";
import { repliesHint, SaveMessage, SwitchRow, useSaver, type PostAutoView, type PostView, type StoreSettings, type StoreView, type TemplateView, type Usage } from "./shared";
import { TemplatesSection } from "./templates-section";

export interface AutomationProps {
  store: StoreView;
  stores: { id: string; name: string }[];
  templates: TemplateView[];
  products: { id: string; name: string }[];
  /** Keyed by `${FB|IG}:${externalPostId}`. */
  postAutomations: Record<string, PostAutoView>;
  posts: PostView[];
  postErrors: { platform: "FB" | "IG"; message: string }[];
  usage: Usage;
  audience: BuyerProfile;
  /** Only when the playbook is switched on. */
  playbook?: PlaybookView;
  /** Only the rules answer and none of them is on. */
  rulesIdle?: boolean;
  /** `${FB|IG}:${externalPostId}` of the posts outside the plan's places: never answered. */
  outsidePlan?: string[];
  /** Meta did not switch on this shop's notifications at its last connect. */
  deaf?: boolean;
  /** The shop has a Page or an Instagram account. */
  metaShop?: boolean;
}

function Check({ done, label, hint, action }: { done: boolean; label: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="gm-target">
      <div>
        <p>
          {done ? "✓" : "○"} {label}
        </p>
        {hint && !done && <small>{hint}</small>}
      </div>
      {action}
    </div>
  );
}

export function AutomationClient({ store, stores, templates, products, postAutomations, posts, postErrors, usage, audience, playbook, rulesIdle, outsidePlan, deaf, metaShop }: AutomationProps) {
  const router = useRouter();
  const t = useT();
  const lang = useLang();
  const a = t.automation;
  const bot = BOT_FIX[lang];
  const stopped = brokenSides(store.pausedReason);
  const status = useSaver();
  // The last saved settings, for display. A save sends only the fields its own control or section owns.
  const [settings, setSettings] = useState<StoreSettings>(() => ({
    automationEnabled: store.automationEnabled,
    commentRepliesOff: store.commentRepliesOff,
    rulesOnly: store.rulesOnly,
    expiryDays: store.expiryDays,
    stopBefore: store.stopBefore,
    likeComments: store.likeComments,
    autoHideSpam: store.autoHideSpam,
    deliveryFee: store.deliveryFee,
    deliveryCurrency: store.deliveryCurrency,
    chooseCurrency: store.chooseCurrency,
    deliveryTime: store.deliveryTime,
    defaultDm: store.defaultDm,
    cityFees: store.cityFees,
    cityTimes: store.cityTimes,
    autoMode: store.autoMode,
    autoPerDay: store.autoPerDay,
    aiReplies: store.aiReplies,
    aiBrief: store.aiBrief,
    aiNotice: store.aiNotice,
  }));

  async function save(patch: Partial<StoreSettings>) {
    const r = await saveStoreSettingsAction(store.id, patch);
    // Switching the replies on ends "only your rules answer" (actions.ts).
    if (r.ok) setSettings((s) => ({ ...s, ...(patch.automationEnabled ? { rulesOnly: false } : {}), ...patch }));
    return r;
  }

  const on = settings.automationEnabled;
  const commentsOff = settings.commentRepliesOff;
  const defaultTemplate = templates.find((t) => t.id === store.defaultTemplateId) ?? null;

  return (
    <div>
      <h2 className="gm-title kufi">{a.title}</h2>
      <p className="gm-sub">{a.sub}</p>

      {stores.length > 1 && (
        <select className="gm-input" aria-label={a.pageAria} style={{ marginBottom: 12 }} value={store.id} onChange={(e) => router.push(`/app/automation?store=${encodeURIComponent(e.target.value)}`)}>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}

      <div className="gm-cols-2">
        <div>
          <p className="gm-sec">{a.statusSec}</p>
          <div className="gm-card">
            <SwitchRow
              label={a.switchLabel}
              hint={repliesHint(a, settings, !!rulesIdle)}
              checked={on}
              disabled={status.pending}
              onToggle={() => status.run(() => save(on ? { automationEnabled: false } : { automationEnabled: true, commentRepliesOff: false }))}
            />
            {on && (
              <SwitchRow label={a.commentsSwitch} hint={commentsOff ? a.commentsSwitchOff : undefined} checked={!commentsOff} disabled={status.pending} onToggle={() => status.run(() => save({ commentRepliesOff: !commentsOff }))} />
            )}
            {on && settings.rulesOnly && (
              <button type="button" className="gm-btn small quiet" disabled={status.pending} onClick={() => status.run(() => save({ automationEnabled: true, commentRepliesOff: false }))}>
                {a.switchAll}
              </button>
            )}
            {store.pausedReason && (
              <p className="gm-note warn" style={{ marginTop: 8 }}>
                {stopped.length ? `${bot.stoppedTitle(sideNames(lang, stopped))}. ${bot.stoppedBody(sideNames(lang, stopped))}` : a.paused}{" "}
                <Link href="/app/settings" className="gm-link">
                  {bot.reconnect}
                </Link>
              </p>
            )}
            <SaveMessage message={status.message} />
          </div>

          <p className="gm-sec">{a.usageSec}</p>
          <div className="gm-card">
            <div className="gm-target">
              <p>{a.activePosts}</p>
              <span className="gm-ltr">
                {t.fmt.num(usage.activePosts)} / {usage.postSlots == null ? a.allPosts : t.fmt.num(usage.postSlots)}
              </span>
            </div>
            <div className="gm-target">
              <p>{a.sentToday}</p>
              <span className="gm-ltr">
                {t.fmt.num(usage.sentToday)}
                {!usage.byCredit && ` / ${t.fmt.num(usage.cap)}`}
              </span>
            </div>
            <div className="gm-target">
              <p>{a.aiVaried}</p>
              <span className="gm-ltr">
                {t.fmt.num(usage.aiUsed)}
                {!usage.byCredit && ` / ${t.fmt.num(usage.aiLimit)}`}
              </span>
            </div>
            <small className="gm-hint" style={{ display: "block" }}>
              <Link href="/app/billing" className="gm-link">
                {a.plan(planLabel(usage.plan, lang))}
              </Link>
            </small>
          </div>
        </div>
        <div className="gm-section">
          <p className="gm-sec">{a.readySec}</p>
          <div className="gm-card">
            <Check done label={a.pageConnected} />
            <Check done={!!store.webhooksAt && !deaf} label={a.webhooks} hint={metaShop ? bot.webhooksHint : undefined} />
            <Check
              done={products.length > 0}
              label={a.oneProduct}
              action={
                <Link href={`/app/products?store=${encodeURIComponent(store.id)}`} className="gm-link">
                  {a.productsLink}
                </Link>
              }
            />
            <Check done={!!defaultTemplate && defaultTemplate.publicSamples.length > 0} label={a.sampleWritten} hint={a.sampleHint} />
            <Check done={settings.aiReplies} label={bot.smartCheck} hint={bot.smartCheckHint} />
            <p className="gm-hint">{a.igHint}</p>
          </div>
        </div>
      </div>

      {/* Automatic posting has its own screen: /app/autopilot ("Auto posts"). */}
      <SmartRepliesSection settings={settings} save={save} usage={usage} noticeLocked={store.aiNoticeLocked} />
      {playbook && <PlaybookCard storeId={store.id} view={playbook} smartOn={settings.aiReplies} />}
      <TemplatesSection storeId={store.id} templates={templates} defaultTemplateId={store.defaultTemplateId} />
      <div className="gm-cols-2">
        <div className="gm-section">
          <DeliverySection settings={settings} save={save} />
        </div>
        <div className="gm-section">
          <CommentsSection settings={settings} save={save} />
        </div>
      </div>
      <PostsSection
        storeId={store.id}
        posts={posts}
        postErrors={postErrors}
        postAutomations={postAutomations}
        expiryDays={settings.expiryDays}
        products={products}
        templates={templates}
        audience={audience}
        outsidePlan={outsidePlan}
      />
    </div>
  );
}
