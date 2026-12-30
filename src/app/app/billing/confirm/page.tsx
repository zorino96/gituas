import { Lock } from "lucide-react";
import Link from "next/link";

import { checkoutPrice, maxPlanOpen, formatUsdFixed, MCP_YEAR_PLAN, planLabel, TOPUP_USD, usdPriceFor, usdToIqd } from "@/lib/billing/prices";
import { mcpUsdFor } from "@/lib/billing/mcp-offer";
import { mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import { planUnits, topUpUnits } from "@/lib/billing/units";
import { waylConfigured } from "@/lib/billing/wayl";
import { mayBuyShopPlan } from "@/lib/billing/legacy-shop";
import { mcpIncludedIn } from "@/lib/billing/mcp-included";
import { whatPayingDoes } from "@/lib/billing/what-paying-does";
import { kuDate } from "@/app/app/format";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { planChatModelLabels, planChatsPerMonth } from "@/lib/billing/plan-models";
import { AI_PLAN_LIMITS, aiPlanOpusUsd, type AiPlan } from "@/lib/shop/plans";
import { confirmNext, resolvePayWorkspace } from "@/lib/billing/pay-link";
import { listWorkspaces, requireWorkspace } from "../../data";
import { payNote } from "../pay-note";
import { ConfirmButton } from "./confirm-button";

export const dynamic = "force-dynamic";

const PRODUCTS = ["AI", "MCP", "CREDITS", "SHOP"] as const;
type Product = (typeof PRODUCTS)[number];

/** Product, plan and store come from the query only as keys: the price, the name and the facts are rebuilt here from server constants. */
export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ product?: string; plan?: string; store?: string; ws?: string }> }) {
  const sp = await searchParams;
  // A signed-out visitor signs in and comes back to this same page (the sign-in is the shop's, /app).
  const current = await requireWorkspace(confirmNext(sp));
  const lang = await getLang();
  // A pay link may name the workspace it pays for (ws); it is used only when this person is a member who may pay there, otherwise the
  // page says "invalid" (it never quietly pays for the current workspace instead, and says the same for every reason).
  const named = sp.product === "SHOP" ? current : sp.ws === undefined || sp.ws === current.id ? current : resolvePayWorkspace(await listWorkspaces(), current, sp.ws);
  const ws = named ?? current;
  const tr = dict(lang);
  const b = tr.billing;
  const c = b.confirm;
  const a = tr.aiPlan;

  const back = (
    <p style={{ marginTop: 12 }}>
      <Link href="/app/billing" className="gm-link">{c.back}</Link>
    </p>
  );
  const bad = (
    <div className="gm-pay">
      <p className="gm-note warn">{c.invalid}</p>
      {back}
    </div>
  );

  if (!named) return bad;
  if (!can(ws.role, "billing")) return <p className="gm-note warn">{tr.common.notAllowed}</p>;

  const product = PRODUCTS.find((p) => p === sp.product);
  const plan = typeof sp.plan === "string" ? sp.plan : "";
  // The roles and plan rules match the checkout actions.
  if (!product) return bad;
  const listed = usdPriceFor(product, plan);
  if (listed == null) return bad;
  const usd = product === "MCP" ? await mcpUsdFor(ws.id, plan) : listed;

  let storeId: string | null = null;
  let storePlan: string | undefined;
  if (product === "SHOP") {
    const store = typeof sp.store === "string" && sp.store ? await db.store.findFirst({ where: { id: sp.store, tenantId: ws.id }, select: { id: true, plan: true } }).catch(() => null) : null;
    if (!store || store.plan === "UNLIMITED" || !(await mayBuyShopPlan(ws.id).catch(() => false))) return bad;
    if (plan === "MAX" && !maxPlanOpen() && store.plan !== "MAX") return bad;
    storeId = store.id;
    storePlan = store.plan;
  }

  // What this payment does to what already runs, said before the money moves. A top-up runs for no period.
  const preview = product === "CREDITS" ? null : await whatPayingDoes({ tenantId: ws.id, product, plan, storeId });
  const note = product !== "CREDITS" && preview ? payNote(preview, product, plan, tr, lang) : null;
  // A running PRO or MAX plan already holds MCP Unlimited: said before the money, and (unless it is about to end) nothing to pay with.
  const has = product === "MCP" ? await mcpIncludedIn(ws.id) : null;
  const hasNote = has ? ENTRY_WORDS[lang].mcpIncluded(planLabel(has.plan, lang), kuDate(has.until.toISOString(), tr)) : null;
  // Paid for longer than a new period: a payment now would only shorten it, so there is nothing to pay with.
  const covered = preview?.kind === "covered" || (!!has && !has.endsSoon);
  // The dinar the card is charged, worked out exactly as startCheckout does it.
  const iqd = product === "MCP" ? usdToIqd(usd) : checkoutPrice(product, plan, storePlan);

  const isPlan = product !== "CREDITS";
  const name = product === "MCP" ? planLabel(`MCP_${plan}`, lang) : product === "CREDITS" ? `${a.topUp} · ${formatUsdFixed(TOPUP_USD[plan])}` : planLabel(plan, lang);
  const facts: string[] = [];
  if (product === "AI" && Object.hasOwn(AI_PLAN_LIMITS, plan)) {
    const lim = AI_PLAN_LIMITS[plan as AiPlan];
    const units = planUnits(lim.aiUsd);
    facts.push(
      a.allowanceUnits(a.unitsEither(tr.fmt.num(units.replies), tr.fmt.num(units.videos))),
      a.allowanceNote(formatUsdFixed(lim.aiUsd).replace(".00", "")),
      a.chatsPerMonth(tr.fmt.num(planChatsPerMonth(plan as AiPlan))),
      a.accountsEach(tr.fmt.num(lim.accounts)),
    );
    const models = planChatModelLabels(plan as AiPlan);
    if (models.length > 0) facts.push(a.chatModels(models.join(a.listSep)));
    if (aiPlanOpusUsd(plan as AiPlan) > 0) facts.push(a.opusPart(formatUsdFixed(aiPlanOpusUsd(plan as AiPlan)).replace(".00", "")));
  } else if (product === "MCP") facts.push(c.mcpFact, ...(plan !== MCP_YEAR_PLAN && usd === listed ? [mcpOfferLine(lang)] : []));
  else if (product === "CREDITS") {
    const units = topUpUnits(usd);
    facts.push(a.unitsEither(tr.fmt.num(units.replies), tr.fmt.num(units.videos)), a.topUpHint);
    facts.push(a.usageNote);
  }
  else facts.push(b.coversAll);

  return (
    <div className="gm-pay">
      <p className="gm-pay-head">
        <Lock size={15} strokeWidth={2.4} aria-hidden="true" />
        <span className="kufi">Gituas</span>
        <span className="gm-pay-secure">· {c.secure}</span>
      </p>
      <div className="gm-card">
        <p className="gm-plan-name kufi">{name}</p>
        <p className="gm-hint" style={{ marginTop: 2 }}>{product === "MCP" && plan === MCP_YEAR_PLAN ? mcpYearLine(lang, tr.fmt.num) : isPlan ? c.monthly : c.oneTime}</p>
        <p className="gm-pay-price gm-ltr" dir="ltr">{formatUsdFixed(usd)}</p>
        {!covered && iqd != null && <p className="gm-hint">{c.dinar(tr.fmt.num(iqd), formatUsdFixed(usd))}</p>}
        <p className="gm-hint">{c.payNote}</p>
        <ul className="gm-feats" style={{ marginTop: 14 }}>
          {facts.map((f) => (
            <li key={f}>
              <span>{f}</span>
            </li>
          ))}
        </ul>
        {hasNote && <p className="gm-note warn" style={{ marginTop: 12 }}>{hasNote}</p>}
        {note && !(has && !has.endsSoon) && <p className="gm-note" style={{ marginTop: 12 }}>{note}</p>}
        {!covered && (
          <>
            <ConfirmButton product={product as Product} plan={plan} storeId={storeId} tenantId={ws.id} disabled={!waylConfigured()} label={c.cont} notReady={b.notReady} />
            <p className="gm-hint gm-pay-note">{c.methods}</p>
            <p className="gm-hint gm-pay-note">{c.goesToWayl}</p>
          </>
        )}
      </div>
      {back}
    </div>
  );
}
