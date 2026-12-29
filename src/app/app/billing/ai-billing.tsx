"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { mcpFirstMonth, mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { AI_USD, formatUsd, MCP_USD, MCP_YEAR_PLAN, planLabel, TOPUP_USD, usdPriceFor } from "@/lib/billing/prices";
import type { Units } from "@/lib/billing/units";
import { WELCOME_TOKENS } from "@/lib/billing/welcome";
import { useLang, useT } from "@/lib/i18n/client";
import { kuDate } from "../format";

/** Everything the plan screen needs, as plain values (dates are ISO strings). Numbers come from loadAiBilling(). */
export interface AiBillingView {
  configured: boolean;
  env: "test" | "live";
  result: "paid" | "paid_test" | "pending" | null;
  aiPlan: string | null;
  aiPaidUntil: string | null;
  /** The running AI plan is paid for longer than one new period (coversMoreThanAPeriod). */
  aiCovered: boolean;
  mcpPlan: string | null;
  /** What MCP Unlimited costs this workspace (the launch price or the later one). */
  mcpUsd: number;
  mcpPaidUntil: string | null;
  mcpUnlimited: boolean;
  mcpFromAiPlan: boolean;
  mcpUsedThisMonth: number;
  mcpFreeLimit: number;
  mcpRepliesUsedThisMonth: number;
  mcpRepliesFreeLimit: number;
  mcpMessagesUsedThisMonth: number;
  mcpMessagesFreeLimit: number;
  /** USD. Null when the numbers could not be read. perPayment: it came with a payment, not with the calendar month. */
  allowance: { usedUsd: number; totalUsd: number; creditUsd: number; perPayment: boolean } | null;
  /** What each AI plan includes, from AI_PLAN_LIMITS (the Opus part already follows AI_OPUS_ENABLED). */
  plans: { code: string; aiUsd: number; units: Units; opusUsd: number; accounts: number; mcp: boolean; models: string[]; chats: number }[];
  /** What the allowance still has left and the top-up balance buy (rounded down), and what one dollar of top-up credit buys. */
  leftUnits?: Units | null;
  creditUnits?: Units | null;
  perDollar?: Units;
  /** The cheap chat models that top-up credit alone opens (from MODEL_CATALOG). */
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

/** The welcome gift (src/lib/billing/welcome.ts), one small line under the balance it was added to. */
const WELCOME_NOTE: Record<"ckb" | "ar" | "en", (n: string) => string> = {
  ckb: (n) => `دیاری بەخێرهاتن: ${n} تۆکنی AI ی خۆڕایی، یەک جار، دەخرێتە سەر باڵانسەکەت.`,
  ar: (n) => `هدية الترحيب: ${n} رمز ذكاء اصطناعي مجاناً، مرة واحدة، تُضاف إلى رصيدك.`,
  en: (n) => `Welcome gift: ${n} free AI tokens, once, added to your balance.`,
};

export function AiBilling({ view }: { view: AiBillingView }) {
  const tr = useT();
  const b = tr.billing;
  const a = tr.aiPlan;
  const lang = useLang();
  const usd = (n: number) => formatUsd(n);
  // Every price is shown in US dollars only.
  const price$ = (n: number) => formatUsd(n);
  const either = (u: Units) => a.unitsEither(tr.fmt.num(u.replies), tr.fmt.num(u.videos));

  const confirmHref = (product: Product, code: string) => `/app/billing/confirm?product=${product}&plan=${encodeURIComponent(code)}`;
  /** A button-looking link to the confirm page; a plain disabled button when payments are off. */
  const BuyLink = ({ product, code, className, children }: { product: Product; code: string; className: string; children: ReactNode }) =>
    view.configured ? (
      <Link className={className} href={confirmHref(product, code)}>
        {children}
      </Link>
    ) : (
      <button type="button" className={className} disabled>
        {children}
      </button>
    );

  const al = view.allowance;
  const mcpLeft = Math.max(0, view.mcpFreeLimit - view.mcpUsedThisMonth);
  const mcpRepliesLeft = Math.max(0, view.mcpRepliesFreeLimit - view.mcpRepliesUsedThisMonth);
  const mcpMessagesLeft = Math.max(0, view.mcpMessagesFreeLimit - view.mcpMessagesUsedThisMonth);
  const mcpCode = Object.keys(MCP_USD)[0];
  const mcpUsdPrice = mcpCode ? view.mcpUsd : null;
  const mcpLaunch = mcpUsdPrice === MCP_USD.UNLIMITED;
  const mcpName = mcpCode ? planLabel(`MCP_${mcpCode}`, lang) : "";
  const mcpAmount = mcpUsdPrice != null ? price$(mcpUsdPrice) : "";

  return (
    <div>
      <h2 className="gm-title kufi">{b.title}</h2>
      <p className="gm-sub">{a.sub}</p>

      {view.env === "test" && <p className="gm-note warn" style={{ marginBottom: 10 }}>{b.testMode}</p>}
      {!view.configured && <p className="gm-note warn" style={{ marginBottom: 10 }}>{b.notReady}</p>}
      {view.result === "paid" && <p className="gm-ok">{b.result.paid}</p>}
      {view.result === "paid_test" && <p className="gm-note">{b.result.paidTest}</p>}
      {view.result === "pending" && <p className="gm-hint">{b.result.pending}</p>}

      {/* MCP first: an AI app of the person's own is the main way in; every other plan follows, unchanged. */}
      <p className="gm-sec">{a.mcpTitle}</p>
      <div className="gm-card gm-plan gm-plan-mcp">
        <p>
          {view.mcpFromAiPlan
            ? `${a.mcpRow}: ${a.mcpUnlimited} · ${a.mcpIncluded}`
            : view.mcpUnlimited
              ? `${a.mcpRow}: ${a.mcpUnlimited}`
              : a.mcpLeft(tr.fmt.num(mcpLeft), tr.fmt.num(mcpRepliesLeft), tr.fmt.num(mcpMessagesLeft))}
        </p>
        {view.mcpPlan && view.mcpPaidUntil && <small>{b.activeUntil(kuDate(view.mcpPaidUntil, tr))}</small>}
        {!view.mcpUnlimited && <p className="gm-hint">{a.mcpFreeLine(tr.fmt.num(view.mcpFreeLimit), tr.fmt.num(view.mcpRepliesFreeLimit), tr.fmt.num(view.mcpMessagesFreeLimit))}</p>}
        {!view.mcpFromAiPlan && mcpCode && mcpUsdPrice != null && (
          <>
            <p className="gm-plan-price">{mcpLaunch ? mcpFirstMonth(lang, mcpAmount) : b.perMonth(mcpAmount)}</p>
            {mcpLaunch && <p className="gm-hint">{mcpOfferLine(lang, tr.fmt.num)}</p>}
            <BuyLink product="MCP" code={mcpCode} className="gm-btn block">
              {mcpLaunch ? `${mcpName} — ${mcpFirstMonth(lang, mcpAmount)}` : view.mcpPlan ? b.renew(mcpName, mcpAmount) : b.buy(mcpName, mcpAmount)}
            </BuyLink>
            {/* The year (owner 2026-12-16): twelve months for the price of eleven, $110 for everyone; the launch price is monthly only. */}
            <p className="gm-hint" style={{ marginTop: 10 }}>{mcpYearLine(lang, tr.fmt.num)}</p>
            <BuyLink product="MCP" code={MCP_YEAR_PLAN} className="gm-btn block">
              {`${planLabel(`MCP_${MCP_YEAR_PLAN}`, lang)} — ${price$(MCP_USD[MCP_YEAR_PLAN])}`}
            </BuyLink>
          </>
        )}
      </div>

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
                {al.perPayment ? a.usedPaidRow : a.usedRow}: <b>{usd(al.usedUsd)} / {usd(al.totalUsd)}</b>
              </p>
            )}
            {al.perPayment && al.totalUsd > 0 && <p className="gm-hint">{a.usedPaidNote}</p>}
            {view.leftUnits && al.totalUsd > 0 && (view.leftUnits.replies > 0 || view.leftUnits.videos > 0) && <p className="gm-hint">{(al.perPayment ? a.leftPaidUnits : a.leftUnits)(either(view.leftUnits))}</p>}
            <p className="gm-hint">
              {a.creditRow}: <b>{a.creditsLeft(usd(al.creditUsd))}</b>
              {view.creditUnits && al.creditUsd > 0 ? ` · ${either(view.creditUnits)}` : ""}
            </p>
            <p className="gm-hint">{WELCOME_NOTE[lang](tr.fmt.num(WELCOME_TOKENS))}</p>
            <p className="gm-hint">{a.usageNote}</p>
          </div>
        )}
      </div>

      <div className="gm-grid lg" style={{ marginTop: 12 }}>
        {view.plans.map((p) => {
          const price = Object.hasOwn(AI_USD, p.code) ? usdPriceFor("AI", p.code) : null;
          if (price == null) return null;
          const name = planLabel(p.code, lang);
          const amount = price$(price);
          const current = view.aiPlan === p.code;
          const renewing = current && !!view.aiPaidUntil;
          return (
            <div key={p.code} className={current ? "gm-card gm-plan current" : "gm-card gm-plan"}>
              <div className="gm-plan-head">
                <p className="gm-plan-name kufi">{name}</p>
                {current && <span className="gm-badge">{b.current}</span>}
              </div>
              <p className="gm-plan-price">{b.perMonth(amount)}</p>
              <ul className="gm-feats">
                <Feature>{a.allowanceUnits(either(p.units))}</Feature>
                <Feature>{a.allowanceNote(usd(p.aiUsd))}</Feature>
                {p.opusUsd > 0 && <Feature>{a.opusPart(usd(p.opusUsd))}</Feature>}
                {p.models.length > 0 && <Feature>{a.chatModels(p.models.join(a.listSep))}</Feature>}
                <Feature>{a.chatsPerMonth(tr.fmt.num(p.chats))}</Feature>
                <Feature>{a.accountsEach(tr.fmt.num(p.accounts))}</Feature>
                {p.mcp && (
                  <Feature>
                    {a.mcpRow}: {a.mcpUnlimited}
                  </Feature>
                )}
              </ul>
              {renewing && view.aiCovered && view.aiPaidUntil ? (
                <button type="button" className="gm-btn block" disabled>
                  {b.activeUntil(kuDate(view.aiPaidUntil, tr))}
                </button>
              ) : (
                <BuyLink product="AI" code={p.code} className="gm-btn block">
                  {renewing ? b.renew(name, amount) : b.buy(name, amount)}
                </BuyLink>
              )}
            </div>
          );
        })}
      </div>

      <p className="gm-sec">{a.topUp}</p>
      <div className="gm-card">
        <p className="gm-hint">{a.topUpHint}</p>
        {view.perDollar && <p className="gm-hint">{a.perDollar(either(view.perDollar))}</p>}
        <p className="gm-hint">{a.usageNote}</p>
        <div className="gm-chips" style={{ marginTop: 8 }}>
          {Object.keys(TOPUP_USD).map((code) => (
            <BuyLink key={code} product="CREDITS" code={code} className="gm-btn">
              {a.topUp} · {price$(TOPUP_USD[code])}
            </BuyLink>
          ))}
        </div>
      </div>
    </div>
  );
}
