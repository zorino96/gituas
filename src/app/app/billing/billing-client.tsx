"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";

import { planFeatures, type PlanFeature } from "@/lib/billing/features";
import { priceLabel, usdLabel } from "@/lib/billing/price-label";
import { DEFAULT_USD_IQD_RATE, formatUsd, planLabel, priceFor, usdPriceFor, type BillingProduct, type InvoiceProduct } from "@/lib/billing/prices";
import { useLang, useT } from "@/lib/i18n/client";
import type { Dict } from "@/lib/i18n";
import { formatMoney, type Lang } from "@/lib/shop/money";
import { kuDate } from "../format";
import type { PlatformChip } from "./chips";
import { startNewsCheckoutAction } from "./actions";

/** What can be bought for each product, in the order the buttons appear. */
const PLANS: Record<BillingProduct, readonly string[]> = {
  SHOP: ["MERCHANT", "PRO", "MAX"],
  NEWS: ["LITE", "MANUAL", "AUTO", "ENTERPRISE"],
  // Studio top-ups are bought on the Studio page.
  STUDIO: [],
};

/** One thing a plan is bought for: a store for the shop, the workspace for the newsroom. */
export interface BillingTarget {
  id: string;
  name: string;
  plan: string;
  /** ISO string, or null when it was never paid. */
  paidUntil: string | null;
  /** Every platform account this plan covers. */
  chips: PlatformChip[];
  /** Whole days left of a newsroom's free trial; null or absent when it is not in one. */
  trialDaysLeft?: number | null;
}

export interface InvoiceRow {
  id: string;
  /** SHOP, NEWS, STUDIO, AI, MCP or CREDITS: AI and MCP use plan codes (PRO, UNLIMITED) that mean something else for a shop. */
  product?: string;
  plan: string;
  amountIqd: number;
  status: "PENDING" | "PAID" | "EXPIRED" | "CANCELLED";
  createdAt: string;
  paidAt: string | null;
  storeId: string | null;
}

/** What an invoice row shows: for Gituas products the dinar charged with the dollar price beside it; the dinar amount alone on the newsroom page and for dinar-only packs. */
function invoiceAmount(inv: InvoiceRow, page: BillingProduct, lang: Lang): string {
  const usd = page === "NEWS" ? null : usdPriceFor((inv.product ?? page) as InvoiceProduct, inv.plan);
  // What was really charged (the dinar of that day's rate) first, the dollar price beside it.
  return usd != null ? `${formatMoney(inv.amountIqd, "IQD", lang)} (${usdLabel(usd, lang)})` : formatMoney(inv.amountIqd, "IQD", lang);
}

export interface BillingProps {
  product: BillingProduct;
  configured: boolean;
  env: "test" | "live";
  /** What Wayl said about the invoice the buyer just came back from, if any. */
  result: "paid" | "paid_test" | "pending" | null;
  targets: BillingTarget[];
  invoices: InvoiceRow[];
  /** Plan codes that are not for sale yet (the Opus plan, until it is switched on). */
  hiddenPlans?: string[];
  /** Dinar per dollar on the server (USD_IQD_RATE): prices are shown in dollars, Wayl charges the dinar. */
  iqdRate?: number;
  /** Rendered under the AI plan screen: no page title, notes or empty-state of its own, only the earlier shop plans. */
  embedded?: boolean;
}

/** One feature row's value in the reader's language: a count, a refresh interval, or one of the fixed phrases. */
function featureValue(t: Dict, feature: PlanFeature): string {
  const f = t.billing.features;
  const v = feature.value;
  if (v === "autoDraft") return f.autoDraft;
  if (v === "autoPublish") return f.autoPublish;
  if (v === "all") return f.all;
  if (v === "promptFocus") return f.promptFocus;
  if (v === "promptFull") return f.promptFull;
  if (v === "opus") return f.opus;
  return feature.key === "refresh" ? f.refresh(v) : t.fmt.num(v);
}

/** An invoice's name: the AI and MCP products reuse plan codes, so they are told apart by the product. */
function invoiceName(inv: InvoiceRow, lang: "ckb" | "ar" | "en"): string {
  if (inv.product === "AI") return `AI · ${planLabel(inv.plan, lang)}`;
  if (inv.product === "MCP") return planLabel(`MCP_${inv.plan}`, lang);
  return planLabel(inv.plan, lang);
}

function StatusBadge({ status }: { status: InvoiceRow["status"] }) {
  const s = useT().billing.status;
  if (status === "PAID") return <span className="gm-badge">{s.PAID}</span>;
  if (status === "PENDING") return <span className="gm-badge warn">{s.PENDING}</span>;
  return <span className="gm-badge ghost">{status === "EXPIRED" ? s.EXPIRED : s.CANCELLED}</span>;
}

export function BillingClient({ product, configured, env, result, targets, invoices, hiddenPlans = [], iqdRate = DEFAULT_USD_IQD_RATE, embedded = false }: BillingProps) {
  const tr = useT();
  const b = tr.billing;
  const lang = useLang();
  const [pending, start] = useTransition();
  // Stays true after a successful checkout so the buttons stay off while the browser leaves for Wayl.
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<{ targetId: string; text: string } | null>(null);
  const busy = pending || leaving;

  function buy(target: BillingTarget, plan: string) {
    setError(null);
    start(async () => {
      const r = await startNewsCheckoutAction(plan);
      if (r.ok) {
        setLeaving(true);
        window.location.href = r.url;
      } else {
        setError({ targetId: target.id, text: r.error });
      }
    });
  }

  const storeName = (id: string | null) => (id ? targets.find((t) => t.id === id)?.name : undefined);

  return (
    <div>
      {embedded ? (
        targets.length > 0 && <p className="gm-sec">{tr.aiPlan.legacyTitle}</p>
      ) : (
        <>
        <h2 className="gm-title kufi">{b.title}</h2>
        <p className="gm-sub">{b.sub}</p>

        {env === "test" && <p className="gm-note warn" style={{ marginBottom: 10 }}>{b.testMode}</p>}
        {!configured && <p className="gm-note warn" style={{ marginBottom: 10 }}>{b.notReady}</p>}

        {result === "paid" && <p className="gm-ok">{b.result.paid}</p>}
        {result === "paid_test" && <p className="gm-note">{b.result.paidTest}</p>}
        {result === "pending" && <p className="gm-hint">{b.result.pending}</p>}

        {targets.length === 0 && <p className="gm-note">{b.noPage}</p>}
        </>
      )}

      <div className="gm-stack" style={{ marginTop: embedded ? 0 : 12 }}>
        {targets.map((t) => (
          <div key={t.id} className="gm-stack">
            <div className="gm-card">
              <div className="gm-target">
                <div>
                  <p>{t.name}</p>
                  <small>{b.plan(planLabel(t.plan, lang))}</small>
                  {t.paidUntil && <small>{b.activeUntil(kuDate(t.paidUntil, tr))}</small>}
                </div>
              </div>
              {t.chips.length > 0 && (
                <div className="gm-chips" style={{ marginTop: 8 }}>
                  {t.chips.map((c) => (
                    <span key={c.platform} className="gm-chip" style={{ cursor: "default" }}>
                      {tr.platform[c.platform]} · {c.name}
                    </span>
                  ))}
                </div>
              )}
              <p className="gm-hint">{b.coversAll}</p>
              {product === "NEWS" && t.trialDaysLeft != null && <p className="gm-hint">{b.trialLeft(t.trialDaysLeft)}</p>}
            </div>

            <div className="gm-grid lg">
              {PLANS[product].map((plan) => {
                const usd = usdPriceFor(product, plan);
                const iqd = priceFor(product, plan, iqdRate);
                if (usd == null || iqd == null || hiddenPlans.includes(plan) || t.plan === "UNLIMITED") return null;
                const name = planLabel(plan, lang);
                // The newsroom keeps its dollar price and its own dinar line; the shop shows the dinar first.
                const amount = product === "NEWS" ? formatUsd(usd) : priceLabel(usd, iqdRate, lang);
                const current = t.plan === plan;
                const renewing = current && !!t.paidUntil;
                return (
                  <div key={plan} className={current ? "gm-card gm-plan current" : "gm-card gm-plan"}>
                    <div className="gm-plan-head">
                      <p className="gm-plan-name kufi">{name}</p>
                      {current && <span className="gm-badge">{b.current}</span>}
                    </div>
                    <p className="gm-plan-price">{b.perMonth(amount)}</p>
                    {product === "NEWS" && <p className="gm-hint">{b.paidInIqd(formatMoney(iqd, "IQD", lang), new Intl.NumberFormat(lang === "en" ? "en-US" : "ar-IQ", { numberingSystem: lang === "en" ? "latn" : "arab" }).format(iqdRate))}</p>}
                    <ul className="gm-feats">
                      {planFeatures(product, plan).map((f) => (
                        <li key={f.key}>
                          <Check size={16} strokeWidth={2.4} aria-hidden="true" />
                          <span>
                            {b.features.label[f.key]}: <b>{featureValue(tr, f)}</b>
                          </span>
                        </li>
                      ))}
                    </ul>
                    {product === "SHOP" ? (
                      configured && !busy ? (
                        <Link className="gm-btn block" href={`/app/billing/confirm?product=SHOP&plan=${encodeURIComponent(plan)}&store=${encodeURIComponent(t.id)}`}>
                          {renewing ? b.renew(name, amount) : b.buy(name, amount)}
                        </Link>
                      ) : (
                        <button type="button" className="gm-btn block" disabled>
                          {renewing ? b.renew(name, amount) : b.buy(name, amount)}
                        </button>
                      )
                    ) : (
                      <button type="button" className="gm-btn block" disabled={!configured || busy} onClick={() => buy(t, plan)}>
                        {renewing ? b.renew(name, amount) : b.buy(name, amount)}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {error?.targetId === t.id && <p className="gm-err">{error.text}</p>}
          </div>
        ))}
      </div>

      {invoices.length > 0 && (
        <>
          <p className="gm-sec">{b.historySec}</p>
          <div className="gm-card">
            {invoices.map((inv) => {
              const store = targets.length > 1 ? storeName(inv.storeId) : undefined;
              return (
                <div key={inv.id} className="gm-target">
                  <div>
                    <p>{invoiceName(inv, lang)}</p>
                    <small>
                      {kuDate(inv.createdAt, tr)}
                      {store ? ` · ${store}` : ""}
                    </small>
                  </div>
                  <div style={{ textAlign: "end" }}>
                    <p>{invoiceAmount(inv, product, lang)}</p>
                    <StatusBadge status={inv.status} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
