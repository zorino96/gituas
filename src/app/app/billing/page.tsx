import { storeLabelMap } from "@/lib/shop/store-labels";
import { maxPlanOpen, usdIqdRate } from "@/lib/billing/prices";
import { unitsFor } from "@/lib/billing/units";
import { waylConfigured, waylEnv } from "@/lib/billing/wayl";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/newsroom/roles";
import { currentWorkspace, requireWorkspace } from "../data";
import { loadAiBilling } from "@/lib/billing/ai-state";
import { creditChatModelLabels, planChatModelLabels, planChatsPerMonth } from "@/lib/billing/plan-models";
import { AI_PLAN_LIMITS, aiPlanOpusUsd, type AiPlan } from "@/lib/shop/plans";
import { TrialNote } from "../trial-note";
import { AiBilling } from "./ai-billing";
import { BillingClient } from "./billing-client";
import { storeChips } from "./chips";
import { loadAccounts, loadInvoices, settleReturn } from "./load";

export const dynamic = "force-dynamic";

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ invoice?: string }> }) {
  const ws = await requireWorkspace();
  if (!can(ws.role, "configure")) return <p className="gm-note warn">{dict(await getLang()).nr.team.roles.notAllowed}</p>;

  const sp = await searchParams;
  // Confirm first, so the stores and invoices below already show the payment.
  const result = await settleReturn(ws.id, sp.invoice);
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

  // The newsroom keeps its own screen (the classic one); everyone else gets the AI plan screen.
  if (ws.kind === "NEWS") {
    return <BillingClient product="SHOP" configured={waylConfigured()} iqdRate={usdIqdRate()} env={waylEnv()} result={result} targets={shopTargets} invoices={invoices} hiddenPlans={hiddenPlans} />;
  }

  // Shop plans are listed only for a workspace that holds one now or has paid for one before (so a lapsed payer can renew).
  const paidShopBefore = stores.some((s) => s.plan !== "FREE") || (await db.invoice.count({ where: { tenantId: ws.id, product: "SHOP", status: "PAID" } }).catch(() => 0)) > 0;
  const ai = await loadAiBilling(ws.id);
  const plans = (["BASIC", "PRO", "MAX"] as const satisfies readonly AiPlan[]).map((code) => ({
    code,
    aiUsd: AI_PLAN_LIMITS[code].aiUsd,
    units: unitsFor(AI_PLAN_LIMITS[code].aiUsd),
    opusUsd: aiPlanOpusUsd(code),
    accounts: AI_PLAN_LIMITS[code].accounts,
    mcp: AI_PLAN_LIMITS[code].mcpUnlimited,
    models: planChatModelLabels(code),
    chats: planChatsPerMonth(code),
  }));
  return (
    <div className="gm-stack">
      <TrialNote tenantId={ws.id} lang={await getLang()} />
      <AiBilling
        view={{
          configured: waylConfigured(),
          env: waylEnv(),
          result,
          aiPlan: ai.aiPlan,
          aiPaidUntil: ai.aiPaidUntil ? ai.aiPaidUntil.toISOString() : null,
          mcpPlan: ai.mcpPlan,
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
          leftUnits: ai.allowance ? unitsFor(Math.max(0, ai.allowance.totalUsd - ai.allowance.usedUsd)) : null,
          creditUnits: ai.allowance ? unitsFor(ai.allowance.creditUsd) : null,
          perDollar: unitsFor(1),
          creditModels: creditChatModelLabels(),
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
