import { storeLabelMap } from "@/lib/shop/store-labels";
import { invoiceLabel } from "@/lib/billing/invoices";
import { loadOpenPayment } from "@/lib/billing/open-payment";
import { maxPlanOpen, usdIqdRate } from "@/lib/billing/prices";
import { aiPlansOnSale } from "@/lib/billing/catalog";
import { planUnits, topUpUnits } from "@/lib/billing/units";
import { waylConfigured, waylEnv } from "@/lib/billing/wayl";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace, requireWorkspace } from "../data";
import { mayBuyShopPlan } from "@/lib/billing/legacy-shop";
import { mcpUsdFor } from "@/lib/billing/mcp-offer";
import { loadAiBilling } from "@/lib/billing/ai-state";
import { planChatModelLabels, planChatsPerMonth } from "@/lib/billing/plan-models";
import { AI_PLAN_LIMITS, aiPlanOpusUsd, type AiPlan } from "@/lib/shop/plans";
import { TrialNote } from "../trial-note";
import { AiBilling } from "./ai-billing";
import { BillingClient } from "./billing-client";
import { storeChips } from "./chips";
import { OpenPaymentCard } from "./open-payment-card";
import { coversMoreThanAPeriod } from "./pay-note";
import { loadAccounts, loadInvoices, settlePending, settleReturn } from "./load";

export const dynamic = "force-dynamic";

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const ws = await requireWorkspace();
  if (!can(ws.role, "billing")) return <p className="gm-note warn">{dict(await getLang()).common.notAllowed}</p>;

  const sp = await searchParams;
  // Confirm first, so the stores and invoices below already show the payment.
  const result = await settleReturn(ws.id, sp.invoice);
  await settlePending(ws.id, sp.invoice);
  const [stores, invoices, accounts] = await Promise.all([
    db.store.findMany({ where: { tenantId: ws.id }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, fbPageId: true, igUserId: true, igUsername: true, plan: true, planPaidUntil: true } }),
    loadInvoices(ws.id),
    loadAccounts(ws.id),
  ]);

  const labels = await storeLabelMap(ws.id, stores);
  const shopTargets = stores.map((s) => ({
    id: s.id,
    name: labels.get(s.id) ?? (s.name || (s.igUsername ? `@${s.igUsername}` : "—")),
    plan: s.plan,
    paidUntil: s.planPaidUntil ? s.planPaidUntil.toISOString() : null,
    chips: storeChips(s, accounts),
  }));
  // A store already on Max keeps the card, so it can renew while sales of Max are closed.
  const hiddenPlans = maxPlanOpen() || stores.some((s) => s.plan === "MAX") ? [] : ["MAX"];


  // Shop plans are listed only for a workspace that holds one now or has paid for one before (so a lapsed payer can renew).
  const paidShopBefore = await mayBuyShopPlan(ws.id).catch(() => stores.some((s) => s.plan !== "FREE"));
  const [ai, mcpUsd, open] = await Promise.all([loadAiBilling(ws.id), mcpUsdFor(ws.id), loadOpenPayment(ws.id, ws.role)]);
  const plans = aiPlansOnSale().map((d) => d.code as AiPlan).map((code) => ({
    code,
    aiUsd: AI_PLAN_LIMITS[code].aiUsd,
    units: planUnits(AI_PLAN_LIMITS[code].aiUsd),
    opusUsd: aiPlanOpusUsd(code),
    accounts: AI_PLAN_LIMITS[code].accounts,
    mcp: AI_PLAN_LIMITS[code].mcpUnlimited,
    models: planChatModelLabels(code),
    chats: planChatsPerMonth(code),
  }));
  return (
    <div className="gm-stack">
      <TrialNote tenantId={ws.id} lang={await getLang()} />
      {open && <OpenPaymentCard name={invoiceLabel(open.product, open.plan, null, await getLang())} usd={open.usd} url={open.url} />}
      <AiBilling
        view={{
          configured: waylConfigured(),
          env: waylEnv(),
          result,
          aiPlan: ai.aiPlan,
          aiPaidUntil: ai.aiPaidUntil ? ai.aiPaidUntil.toISOString() : null,
          aiCovered: coversMoreThanAPeriod(ai.aiPaidUntil),
          mcpPlan: ai.mcpPlan,
          mcpUsd,
          mcpPaidUntil: ai.mcpPaidUntil ? ai.mcpPaidUntil.toISOString() : null,
          mcpUnlimited: ai.mcpUnlimited,
          mcpFromAiPlan: ai.mcpFromAiPlan,
          mcpUsedThisMonth: ai.mcpUsedThisMonth,
          mcpFreeLimit: ai.mcpFreeLimit,
          mcpRepliesUsedThisMonth: ai.mcpRepliesUsedThisMonth,
          mcpRepliesFreeLimit: ai.mcpRepliesFreeLimit,
          mcpMessagesUsedThisMonth: ai.mcpMessagesUsedThisMonth,
          mcpMessagesFreeLimit: ai.mcpMessagesFreeLimit,
          allowance: ai.allowance,
          leftUnits: ai.allowance ? planUnits(ai.allowance.totalUsd, ai.allowance.usedUsd) : null,
          creditUnits: ai.allowance ? topUpUnits(ai.allowance.creditUsd) : null,
          perDollar: topUpUnits(1),
          plans,
        }}
      />
      {/* Earlier shop plans (only for a payer) and the invoice history of every product. */}
      <BillingClient
        embedded
        product="SHOP"
        configured={waylConfigured()}
        iqdRate={usdIqdRate()}
        env={waylEnv()}
        result={null}
        targets={paidShopBefore ? shopTargets : []}
        invoices={invoices}
        hiddenPlans={hiddenPlans}
      />
    </div>
  );
}
