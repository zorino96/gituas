"use client";

import { Check } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";

import { AI_USD, DEFAULT_USD_IQD_RATE, MCP_USD, planLabel, priceFor, TOPUP_USD, usdPriceFor } from "@/lib/billing/prices";
import { useLang, useT } from "@/lib/i18n/client";
import { formatMoney } from "@/lib/shop/money";
import { kuDate } from "../format";
import { startAiCheckoutAction } from "./actions";

/** Everything the plan screen needs, as plain values (dates are ISO strings). Numbers come from loadAiBilling(). */
export interface AiBillingView {
  configured: boolean;
  env: "test" | "live";
  result: "paid" | "paid_test" | "pending" | null;
  iqdRate?: number;
  aiPlan: string | null;
  aiPaidUntil: string | null;
  mcpPlan: string | null;
  mcpPaidUntil: string | null;
  mcpUnlimited: boolean;
  mcpFromAiPlan: boolean;
  mcpUsedThisMonth: number;
  mcpFreeLimit: number;
  /** USD. Null when the numbers could not be read. */
  allowance: { usedUsd: number; totalUsd: number; creditUsd: number } | null;
  /** What each AI plan includes, from AI_PLAN_LIMITS (the Opus part already follows AI_OPUS_ENABLED). */
  plans: { code: string; aiUsd: number; opusUsd: number; accounts: number; mcp: boolean }[];
}

type Product = "AI" | "MCP" | "CREDITS";

function Feature({ children }: { children: ReactNode }) {
  return (
    <li>
      <Check size={16} strokeWidth={2.4} aria-hidden="true" />
      <span>{children}</span>
    </li>
  );
}

export function AiBilling({ view }: { view: AiBillingView }) {
  const tr = useT();
  const b = tr.billing;
  const a = tr.aiPlan;
  const lang = useLang();
  const rate = view.iqdRate ?? DEFAULT_USD_IQD_RATE;
  const [pending, start] = useTransition();
  // Stays true after a successful checkout so the buttons stay off while the browser leaves for Wayl.
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const busy = pending || leaving;
  const usd = (n: number) => formatMoney(Math.round(n * 100), "USD", lang);
  const rateText = new Intl.NumberFormat(lang === "en" ? "en-US" : "ar-IQ", { numberingSystem: lang === "en" ? "latn" : "arab" }).format(rate);
  const iqdNote = (product: Product, code: string) => {
    const iqd = priceFor(product, code, rate);
    return iqd == null ? null : b.paidInIqd(formatMoney(iqd, "IQD", lang), rateText);
  };

  function buy(product: Product, code: string) {
    setError(null);
    start(async () => {
      const r = await startAiCheckoutAction(product, code);
      if (r.ok) {
        setLeaving(true);
        window.location.href = r.url;
      } else {
        setError({ key: `${product}:${code}`, text: r.error });
      }
    });
  }

  const al = view.allowance;
  const mcpLeft = Math.max(0, view.mcpFreeLimit - view.mcpUsedThisMonth);
  const mcpCode = Object.keys(MCP_USD)[0];
  const mcpUsdPrice = mcpCode ? usdPriceFor("MCP", mcpCode) : null;
  const mcpName = mcpCode ? planLabel(`MCP_${mcpCode}`, lang) : "";
  const mcpAmount = mcpUsdPrice != null ? formatMoney(mcpUsdPrice * 100, "USD", lang) : "";
  const mcpNote = mcpCode ? iqdNote("MCP", mcpCode) : null;

  return (
    <div>
      <h2 className="gm-title kufi">{b.title}</h2>
      <p className="gm-sub">{a.sub}</p>

      {view.env === "test" && <p className="gm-note warn" style={{ marginBottom: 10 }}>{b.testMode}</p>}
      {!view.configured && <p className="gm-note warn" style={{ marginBottom: 10 }}>{b.notReady}</p>}
      {view.result === "paid" && <p className="gm-ok">{b.result.paid}</p>}
      {view.result === "paid_test" && <p className="gm-note">{b.result.paidTest}</p>}
      {view.result === "pending" && <p className="gm-hint">{b.result.pending}</p>}

      <p className="gm-sec">{a.title}</p>
      <div className="gm-card">
        <div className="gm-target">
          <div>
            <p>{b.plan(planLabel(view.aiPlan ?? "FREE", lang))}</p>
            {view.aiPlan && view.aiPaidUntil ? <small>{b.activeUntil(kuDate(view.aiPaidUntil, tr))}</small> : <small>{a.free}</small>}
          </div>
        </div>
        {al && (
          <div className="gm-stack" style={{ marginTop: 8 }}>
            {al.totalUsd > 0 && (
              <p className="gm-hint">
                {a.usedRow}: <b>{usd(al.usedUsd)} / {usd(al.totalUsd)}</b>
              </p>
            )}
            <p className="gm-hint">
              {a.creditRow}: <b>{a.creditsLeft(usd(al.creditUsd))}</b>
            </p>
          </div>
        )}
      </div>

      <div className="gm-grid lg" style={{ marginTop: 12 }}>
        {view.plans.map((p) => {
          const price = Object.hasOwn(AI_USD, p.code) ? usdPriceFor("AI", p.code) : null;
          if (price == null) return null;
          const name = planLabel(p.code, lang);
          const amount = formatMoney(price * 100, "USD", lang);
          const current = view.aiPlan === p.code;
          const renewing = current && !!view.aiPaidUntil;
          const note = iqdNote("AI", p.code);
          return (
            <div key={p.code} className={current ? "gm-card gm-plan current" : "gm-card gm-plan"}>
              <div className="gm-plan-head">
                <p className="gm-plan-name kufi">{name}</p>
                {current && <span className="gm-badge">{b.current}</span>}
              </div>
              <p className="gm-plan-price">{b.perMonth(amount)}</p>
              {note && <p className="gm-hint">{note}</p>}
              <ul className="gm-feats">
                <Feature>{a.allowance(usd(p.aiUsd))}</Feature>
                {p.opusUsd > 0 && <Feature>{a.opusPart(usd(p.opusUsd))}</Feature>}
                <Feature>{a.accountsEach(tr.fmt.num(p.accounts))}</Feature>
                {p.mcp && (
                  <Feature>
                    {a.mcpRow}: {a.mcpUnlimited}
                  </Feature>
                )}
              </ul>
              <button type="button" className="gm-btn block" disabled={!view.configured || busy} onClick={() => buy("AI", p.code)}>
                {renewing ? b.renew(name, amount) : b.buy(name, amount)}
              </button>
              {error?.key === `AI:${p.code}` && <p className="gm-err">{error.text}</p>}
            </div>
          );
        })}
      </div>

      <p className="gm-sec">{a.topUp}</p>
      <div className="gm-card">
        <p className="gm-hint">{a.topUpHint}</p>
        <div className="gm-chips" style={{ marginTop: 8 }}>
          {Object.keys(TOPUP_USD).map((code) => (
            <button key={code} type="button" className="gm-btn" disabled={!view.configured || busy} onClick={() => buy("CREDITS", code)}>
              {a.topUp} · {formatMoney(TOPUP_USD[code] * 100, "USD", lang)}
            </button>
          ))}
        </div>
        {error?.key.startsWith("CREDITS:") && <p className="gm-err">{error.text}</p>}
      </div>

      <p className="gm-sec">{a.mcpTitle}</p>
      <div className="gm-card gm-plan">
        <p>
          {view.mcpFromAiPlan
            ? `${a.mcpRow}: ${a.mcpUnlimited} · ${a.mcpIncluded}`
            : view.mcpUnlimited
              ? `${a.mcpRow}: ${a.mcpUnlimited}`
              : a.mcpLeft(mcpLeft)}
        </p>
        {view.mcpPlan && view.mcpPaidUntil && <small>{b.activeUntil(kuDate(view.mcpPaidUntil, tr))}</small>}
        {!view.mcpUnlimited && <p className="gm-hint">{a.mcpFreeLine(tr.fmt.num(view.mcpFreeLimit))}</p>}
        {!view.mcpFromAiPlan && mcpCode && mcpUsdPrice != null && (
          <>
            <p className="gm-plan-price">{b.perMonth(mcpAmount)}</p>
            {mcpNote && <p className="gm-hint">{mcpNote}</p>}
            <button type="button" className="gm-btn block" disabled={!view.configured || busy} onClick={() => buy("MCP", mcpCode)}>
              {view.mcpPlan ? b.renew(mcpName, mcpAmount) : b.buy(mcpName, mcpAmount)}
            </button>
            {error?.key === `MCP:${mcpCode}` && <p className="gm-err">{error.text}</p>}
          </>
        )}
      </div>
    </div>
  );
}
