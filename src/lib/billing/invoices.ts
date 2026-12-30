import { randomBytes } from "node:crypto";

import { kuDate } from "@/app/app/format";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import { aiPeriodOf, PERIOD_CARRY, PERIOD_END, PERIOD_TOTAL, periodKey, type PeriodRow } from "@/lib/ai/period";
import { db } from "@/lib/db";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { noteFault } from "@/lib/ops/fault-words";
import { AI_PLAN_LIMITS, isAiPlan } from "@/lib/shop/plans";
import { CHECKOUT_WORDS } from "./checkout-words";
import { mayBuyShopPlan } from "./legacy-shop";
import { LINK_LIFE_DAYS } from "./link-life";
import { mcpUsdFor } from "./mcp-offer";
import { checkoutPrice, formatUsdFixed, mcpPlanOf, planLabel, TOPUP_USD, usdPriceFor, usdToIqd, type InvoiceProduct } from "./prices";
import { closeCreditPaid, refillQuotas } from "./refill";
import { topUpWallet } from "@/lib/studio/wallet";
import { createLink, getLink, invalidateIfPending, PAID_STATUS, waylConfigured, waylEnv } from "./wayl";
import { mcpBlocked, mcpIncludedIn } from "./mcp-included";
import { effectOn, keepsCalendar, newPeriodEnd, runningPeriod, whatPayingDoes } from "./what-paying-does";

const DAY = 86_400_000;
/** Pending invoices older than this are expired by the daily cron. */
export const INVOICE_TTL_MS = LINK_LIFE_DAYS * DAY;
/** A pending invoice of the same workspace, product, plan and price younger than this is handed out again instead of a new link. */
export const INVOICE_REUSE_MS = DAY;
/** New payment links one workspace may make in 24 hours (reused links do not count): generous for people, a wall for a loop. */
export const NEW_INVOICES_PER_DAY = 20;
/**
 * A lapsed AI or MCP plan keeps its name this long, so the AI app can still say "your plan ended on ...". Nothing is given by it:
 * every reader checks the paid-until date.
 */
export const LAPSED_NAME_KEPT_MS = 30 * DAY;
/** The daily sweep re-checks stale invoices in batches of this many, for at most STALE_SWEEP_MS of the cron run. */
const STALE_BATCH = 20;
const STALE_SWEEP_MS = 20_000;

export type CheckoutResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * Create an invoice and its Wayl link. The amount always comes from priceFor(),
 * never from the caller. `origin` is where the buyer returns (gituas.com).
 * `lang` is the buyer's language: it words the refusals and the line Wayl's page shows (Wayl has no language
 * setting we may send). Left out, the refusals are Sorani and the line stays English, as before.
 */
export async function startCheckout(i: {
  tenantId: string;
  product: InvoiceProduct;
  plan: string;
  storeId: string | null;
  origin: string;
  returnPath: string;
  lang?: Lang;
}): Promise<CheckoutResult> {
  const w = CHECKOUT_WORDS[i.lang ?? "ckb"];
  if (!waylConfigured()) return { ok: false, error: w.notReady };
  let currentPlan: string | undefined;
  if (i.product === "SHOP") {
    const store = i.storeId ? await db.store.findFirst({ where: { id: i.storeId, tenantId: i.tenantId }, select: { id: true, plan: true } }) : null;
    if (!store) return { ok: false, error: w.noStore };
    // A shop with a test code has no limits: nothing to buy, and a payment must never replace that plan.
    if (store.plan === "UNLIMITED") return { ok: false, error: w.unlimitedShop };
    if (!(await mayBuyShopPlan(i.tenantId))) return { ok: false, error: w.badPlan };
    currentPlan = store.plan;
  }
  const listed = usdPriceFor(i.product, i.plan);
  // MCP Unlimited: the launch price for the first 100 paying workspaces, the later price after them.
  const usd = i.product === "MCP" && listed != null ? await mcpUsdFor(i.tenantId, i.plan) : listed;
  const amount = i.product === "MCP" ? (usd == null ? null : usdToIqd(usd)) : checkoutPrice(i.product, i.plan, currentPlan);
  if (!amount) return { ok: false, error: w.badPlan };
  // Before any money moves: a month bought on top of a plan that already reaches further would add no day.
  if (i.product === "AI" || i.product === "SHOP") {
    const does = await whatPayingDoes({ tenantId: i.tenantId, product: i.product, plan: i.plan, storeId: i.storeId });
    if (does?.kind === "covered" && does.currentUntil) return { ok: false, error: w.covered.replace("{date}", kuDate(does.currentUntil.toISOString(), dict(i.lang ?? "ckb"))) };
  }
  if (i.product === "MCP") {
    const has = await mcpIncludedIn(i.tenantId);
    if (has && mcpBlocked(has)) return { ok: false, error: ENTRY_WORDS[i.lang ?? "ckb"].mcpIncluded(planLabel(has.plan, i.lang ?? "ckb"), kuDate(has.until.toISOString(), dict(i.lang ?? "ckb"))) };
  }
  {
    const storeId = i.product === "SHOP" ? i.storeId : null;
    const since = new Date(Date.now() - INVOICE_REUSE_MS);
    // The same purchase asked for again (a double click, a second tab, a loop): the link already made is still payable, so hand it out again.
    const open = await db.invoice.findFirst({
      where: { tenantId: i.tenantId, product: i.product, plan: i.plan, storeId, amountIqd: amount, env: waylEnv(), status: "PENDING", url: { not: null }, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      select: { url: true },
    });
    if (open?.url) return { ok: true, url: open.url };
    const made = await db.invoice.count({ where: { tenantId: i.tenantId, createdAt: { gte: new Date(Date.now() - DAY) } } });
    if (made >= NEW_INVOICES_PER_DAY) return { ok: false, error: w.tooMany };
  }
  const secret = randomBytes(24).toString("hex");
  const inv = await db.invoice.create({
    data: { tenantId: i.tenantId, storeId: i.product === "SHOP" ? i.storeId : null, product: i.product, plan: i.plan, amountIqd: amount, env: waylEnv(), webhookSecret: secret },
    select: { id: true },
  });
  const r = await createLink({
    referenceId: inv.id,
    total: amount,
    // Plans are priced in dollars: the line shows the dollar price only (the dinar is worked out for the charge, never shown).
    label: invoiceLabel(i.product, i.plan, usd, i.lang ?? "en"),
    webhookUrl: `${SHOP_ORIGIN}/api/billing/wayl`,
    webhookSecret: secret,
    redirectionUrl: `${i.origin}${i.returnPath}?invoice=${inv.id}`,
    // Gituas products show the dollar price on Wayl's page; Studio stays in dinar.
    showUsd: i.product === "AI" || i.product === "MCP" || i.product === "CREDITS" || i.product === "SHOP",
  });
  if (!r.ok) {
    await db.invoice.update({ where: { id: inv.id }, data: { status: "CANCELLED", lastError: r.error } });
    console.error("[billing] Wayl link failed:", r.error);
    // Wayl may have made the link even though the answer failed: stop it from being paid (best effort).
    await invalidateIfPending(inv.id).catch(() => false);
    return { ok: false, error: w.linkFailed };
  }
  await db.invoice.update({ where: { id: inv.id }, data: { waylLinkId: r.link.id, url: r.link.url } });
  return { ok: true, url: r.link.url! };
}

/** The line Wayl shows. The new products have their own names: a plan code like PRO or UNLIMITED means something else there. */
export function invoiceLabel(product: InvoiceProduct, plan: string, usd: number | null, lang: Lang = "en"): string {
  const price = usd != null ? ` — ${formatUsdFixed(usd)}` : "";
  if (product === "AI") return `Gituas AI ${planLabel(plan, lang)}${price}`;
  if (product === "MCP") return `Gituas MCP ${planLabel(`MCP_${plan}`, lang).replace(/^MCP /, "")}${price}`;
  if (product === "CREDITS") return `Gituas AI ${CHECKOUT_WORDS[lang].credit}${price}`;
  return `Gituas ${planLabel(plan, lang)}${price}`;
}

/** Tenants allowed to get a real plan from a test-mode payment (comma-separated ids in WAYL_TEST_TENANTS); empty by default. */
function testTenants(): string[] {
  return (process.env.WAYL_TEST_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Ask Wayl whether the invoice is paid; if so, mark it PAID once and apply the plan.
 * Safe to call from the webhook and the return page at the same time. An EXPIRED invoice can
 * still settle, so a late payment is never lost. "error" means Wayl could not be reached: retry.
 * A test-mode payment is recorded but only grants a plan to tenants in WAYL_TEST_TENANTS ("paid_test").
 */
export async function confirmInvoice(invoiceId: string): Promise<"paid" | "paid_test" | "pending" | "missing" | "error"> {
  const inv = await db.invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) return "missing";
  if (inv.status === "PAID") return "paid";
  if (inv.status === "CANCELLED" && !inv.paidAt) return paidAfterCancel(inv);
  if (inv.status !== "PENDING" && inv.status !== "EXPIRED") return "missing";
  const link = await getLink(inv.id);
  if (!link) {
    noteFault("payment", "check unreachable", inv.tenantId);
    return "error";
  }
  if (link.status !== PAID_STATUS) return "pending";
  if (link.total == null || link.total !== inv.amountIqd) {
    await db.invoice.update({ where: { id: inv.id }, data: { lastError: `amount mismatch: ${link.total}` } });
    if (!inv.lastError?.startsWith("amount mismatch")) noteFault("payment", "amount mismatch", inv.tenantId);
    return "pending";
  }
  const applyPlan = inv.env === "live" || testTenants().includes(inv.tenantId);
  const now = new Date();
  // Read outside the transaction (a failed read inside would abort it): a shop renewal also refills a running AI period.
  const aiPeriod = inv.product === "SHOP" ? await aiPeriodOf(inv.tenantId, now) : null;
  // Money taken and the plan not given: told after the transaction has been kept.
  let notApplied = false;
  await db.$transaction(async (tx) => {
    const claimed = await tx.invoice.updateMany({ where: { id: inv.id, status: { in: ["PENDING", "EXPIRED"] } }, data: { status: "PAID", paidAt: now } });
    if (claimed.count !== 1) return;
    let applied = false;
    // True when this payment arrived while the plan it renews was still running: its quotas are then refilled (refill.ts).
    let early = false;
    // True when a plan change kept the paid days of the plan it replaces (then usage goes on counting: no refill on top of the credit).
    let carried = false;
    // True for an AI payment of a workspace whose allowance stays with the calendar month: its dollars are refilled too.
    let calendar = false;
    if (applyPlan) {
      // One lock order for every payment of a workspace, its own row first: a shop payment and an AI payment confirmed at the same
      // moment both touch the workspace's counters, and could otherwise wait for each other until the database stops one of them.
      await tx.$queryRaw`SELECT 1 FROM "Tenant" WHERE "id" = ${inv.tenantId} FOR UPDATE`;
      if (inv.product === "SHOP" && inv.storeId) {
        // Lock the row so two payments at the same moment both count.
        await tx.$queryRaw`SELECT 1 FROM "Store" WHERE "id" = ${inv.storeId} FOR UPDATE`;
        const s = await tx.store.findUnique({ where: { id: inv.storeId }, select: { plan: true, planPaidUntil: true } });
        // A shop that got a test code after this invoice was made keeps its plan: the payment is recorded and left for a refund
        // (applied stays false, so the audit row below says it was not applied).
        if (s && s.plan !== "UNLIMITED") {
          // Owner 2026-12-07: an early renewal of the same plan refills it and starts a fresh period from today (left days are not carried), so each payment buys one share.
          const does = await effectOn(tx, { tenantId: inv.tenantId, product: "SHOP", plan: inv.plan, storeId: inv.storeId, current: { plan: s.plan, paidUntil: s.planPaidUntil }, exceptId: inv.id }, now);
          early = does.running;
          carried = does.carried;
          await tx.store.update({
            where: { id: inv.storeId },
            data: { plan: inv.plan as "MERCHANT" | "PRO" | "MAX", planPaidUntil: does.until },
          });
          if (!does.running) await freeShopShare(tx, inv.tenantId, now);
          applied = true;
        }
      } else if (inv.product === "STUDIO") {
        // A prepaid Studio top-up: the paid dinars go onto the shop's balance, once (the claim above).
        await topUpWallet(tx, inv.tenantId, inv.amountIqd, inv.id);
        applied = true;
      } else if (inv.product === "AI" || inv.product === "MCP") {
        // The workspace-level AI or MCP plan: its own columns, never a store plan.
        const ai = inv.product === "AI";
        const t = await tx.tenant.findUnique({ where: { id: inv.tenantId }, select: { gituasPlan: true, gituasPaidUntil: true, gituasPeriodStart: true, gituasPeriodEnd: true, mcpPlan: true, mcpPaidUntil: true } });
        if (t) {
          const current = ai ? { plan: t.gituasPlan, paidUntil: t.gituasPaidUntil } : { plan: t.mcpPlan, paidUntil: t.mcpPaidUntil };
          // What happens to the running plan and its days: what-paying-does.ts.
          const does = await effectOn(tx, { tenantId: inv.tenantId, product: ai ? "AI" : "MCP", plan: inv.plan, storeId: null, current, exceptId: inv.id }, now);
          early = does.running;
          carried = does.carried;
          if (ai) {
            // Each payment opens a period with a whole allowance. Where the days of the old one go on (converted, or left standing),
            // what was unused of its allowance goes on too; a fresh period of the same plan carries nothing, as its days are not carried.
            // With an older shop plan held too there is no period: the calendar month goes on counting (what-paying-does.ts).
            calendar = await keepsCalendar(tx, inv.tenantId, now);
            const carry = !calendar && (does.kind === "change" || does.kind === "covered") ? await unusedAllowance(tx, inv.tenantId, t, now) : 0;
            // Its start names its rows (periodKey), so it is always later than the one it replaces, also when two payments are confirmed in the same instant.
            const start = new Date(Math.max(now.getTime(), (t.gituasPeriodStart?.getTime() ?? 0) + 1));
            const end = calendar ? does.until : newPeriodEnd(t, does.until, now);
            const period = calendar ? { gituasPeriodStart: null, gituasPeriodEnd: null } : { gituasPeriodStart: start, gituasPeriodEnd: end };
            await tx.tenant.update({ where: { id: inv.tenantId }, data: { gituasPlan: inv.plan, gituasPaidUntil: does.until, ...period } });
            // The payment's own rows: when its time ends, its counter (there from the start, so that a payment nobody has used yet is not
            // taken for one that is counted by the month) and what it took along.
            const rows: [metric: string, count: number][] = [[PERIOD_END, Math.ceil(end.getTime() / 60_000)]];
            if (!calendar) rows.push([PERIOD_TOTAL, 0]);
            if (carry > 0) rows.push([PERIOD_CARRY, carry]);
            for (const [metric, count] of rows) {
              const row = { tenantId: inv.tenantId, month: periodKey(start), metric };
              await tx.usage.upsert({ where: { tenantId_month_metric: row }, create: { ...row, count }, update: { count: { increment: metric === PERIOD_CARRY ? count : 0 } } });
            }
          } else {
            await tx.tenant.update({ where: { id: inv.tenantId }, data: { mcpPlan: mcpPlanOf(inv.plan), mcpPaidUntil: does.until } });
          }
          applied = true;
        }
      } else if (inv.product === "CREDITS") {
        // A top-up pack: the USD paid is the USD added to the balance, once (the claim above). It never expires.
        const usd = Object.hasOwn(TOPUP_USD, inv.plan) ? TOPUP_USD[inv.plan] : 0;
        if (usd > 0) {
          const n = await tx.$executeRaw`UPDATE "Tenant" SET "aiCreditUsd" = COALESCE("aiCreditUsd", 0) + ${usd}::double precision WHERE "id" = ${inv.tenantId}`;
          applied = n > 0;
        }
      }
    }
    // An early renewal gives the plan's quotas back (the claim above makes this once per payment; a replayed webhook never gets here).
    const refilled = applied && early && !carried && (inv.product === "SHOP" || inv.product === "AI" || inv.product === "MCP")
      ? (await refillQuotas(tx, { product: inv.product, plan: inv.plan, tenantId: inv.tenantId, storeId: inv.storeId, now, calendar, period: aiPeriod?.key })).refilled
      : false;
    if (applied && (inv.product === "SHOP" || inv.product === "AI")) await closeCreditPaid(tx, inv.tenantId, now);
    notApplied = applyPlan && !applied;
    await tx.auditLog.create({
      data: {
        tenantId: inv.tenantId,
        actor: "SYSTEM",
        action: applyPlan && !applied ? "billing.paid_not_applied" : "billing.paid",
        // Money arrived but its store is gone: someone has to apply or refund it by hand.
        reasoning: `Paid ${inv.amountIqd} IQD for ${inv.product} ${inv.plan}.${applyPlan && !applied ? " The plan could not be applied (its store no longer exists, or the product is no longer sold): apply it or refund by hand." : ""}`,
        metadata: { invoiceId: inv.id, env: inv.env, applied, refilled, carried },
      },
    });
  });
  if (notApplied) noteFault("payment", "paid not applied", inv.tenantId);
  return applyPlan ? "paid" : "paid_test";
}

/**
 * Daily: lapsed shop plans drop back, stale pending invoices are re-checked with Wayl (a paid one
 * settles), and only a still-unpaid one is invalidated at Wayl and expired. If Wayl cannot be
 * reached the invoice is left alone and retried tomorrow.
 */
export async function expireOverdue(now = new Date()): Promise<{ stores: number; invoices: number; aiPlans: number; mcpPlans: number }> {

  const stores = await db.store.updateMany({ where: { planPaidUntil: { lt: now }, NOT: { plan: "FREE" } }, data: { plan: "FREE" } });
  // A lapsed AI or MCP plan is Free at once (by its date); its name is cleared a while later (LAPSED_NAME_KEPT_MS). Store plans and the top-up balance are not touched.
  // A failure (for example the columns are not in the database yet) must not stop the rest of the day's work.
  const old = new Date(now.getTime() - LAPSED_NAME_KEPT_MS);
  const aiPlans = await db.tenant.updateMany({ where: { gituasPaidUntil: { lt: old }, NOT: { gituasPlan: null } }, data: { gituasPlan: null } }).catch(() => ({ count: 0 }));
  const mcpPlans = await db.tenant.updateMany({ where: { mcpPaidUntil: { lt: old }, NOT: { mcpPlan: null } }, data: { mcpPlan: null } }).catch(() => ({ count: 0 }));
  let invoices = 0;
  const deadline = Date.now() + STALE_SWEEP_MS;
  // In id order after the last one looked at, so an invoice Wayl could not answer for is not fetched again in the same run.
  let after = "";
  while (Date.now() < deadline) {
    const stale = await db.invoice.findMany({
      where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - INVOICE_TTL_MS) }, id: { gt: after } },
      orderBy: { id: "asc" },
      select: { id: true },
      take: STALE_BATCH,
    });
    if (!stale.length) break;
    after = stale[stale.length - 1].id;
    invoices += await expireStale(stale.map((r) => r.id));
    if (stale.length < STALE_BATCH) break;
  }
  return { stores: stores.count, invoices, aiPlans: aiPlans.count, mcpPlans: mcpPlans.count };
}

/** Settles the paid ones of these stale invoices and expires (and invalidates at Wayl) the still-unpaid ones. How many expired. */
async function expireStale(ids: string[]): Promise<number> {
  let invoices = 0;
  for (const id of ids) {
    // One invoice that cannot be settled (a plan the database does not know yet) must not stop the day's other work.
    const r = await confirmInvoice(id).catch((e: unknown) => {
      console.error("[billing] invoice check failed:", e instanceof Error ? e.message.slice(0, 160) : "unknown error");
      return "error" as const;
    });
    if (r !== "pending") continue; // paid (settled), or Wayl unreachable (retry tomorrow)
    await invalidateIfPending(id);
    const expired = await db.invoice.updateMany({ where: { id, status: "PENDING" }, data: { status: "EXPIRED" } });
    invoices += expired.count;
  }
  return invoices;
}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/** The running period's own allowance (the AI plan's with what it carried, never a shop plan's share) and what was spent in it, in whole micro-dollars. */
async function periodMoney(tx: Tx, tenantId: string, row: PeriodRow, now: Date): Promise<{ key: string; allowance: number; spent: number } | null> {
  const period = runningPeriod(row, now);
  if (!period || !isAiPlan(row.gituasPlan)) return null;
  const rows = await tx.usage.findMany({ where: { tenantId, month: period.key, metric: { in: [PERIOD_TOTAL, PERIOD_CARRY] } }, select: { metric: true, count: true } });
  const by = new Map(rows.map((r) => [r.metric, r.count]));
  const allowance = Math.round(AI_PLAN_LIMITS[row.gituasPlan].aiUsd * 1e6) + (by.get(PERIOD_CARRY) ?? 0);
  return { key: period.key, allowance, spent: by.get(PERIOD_TOTAL) ?? 0 };
}

/** What is left unused of that allowance: never below zero, never more than it. */
async function unusedAllowance(tx: Tx, tenantId: string, row: PeriodRow, now: Date): Promise<number> {
  const m = await periodMoney(tx, tenantId, row, now);
  return m ? Math.max(0, Math.min(m.allowance, m.allowance - m.spent)) : 0;
}

/**
 * An older shop plan that comes back inside a running AI period brings its own share of AI. What was spent past the AI plan's own
 * allowance came out of an earlier shop share, so it no longer counts, or the share just paid for would already read as used.
 */
async function freeShopShare(tx: Tx, tenantId: string, now: Date): Promise<void> {
  const row = await tx.tenant.findUnique({ where: { id: tenantId }, select: { gituasPlan: true, gituasPaidUntil: true, gituasPeriodStart: true, gituasPeriodEnd: true } });
  const m = row && (await periodMoney(tx, tenantId, row, now));
  const over = m ? m.spent - m.allowance : 0;
  if (m && over > 0) await tx.usage.updateMany({ where: { tenantId, month: m.key, metric: PERIOD_TOTAL, count: { gte: over } }, data: { count: { decrement: over } } });
}

/**
 * Wayl took money for an invoice we had cancelled (a test code came in, or the link answer failed). The plan is not applied:
 * the payment is recorded once (paidAt on the cancelled row) with an audit row, so the owner can refund it or apply it by hand.
 */
async function paidAfterCancel(inv: { id: string; tenantId: string; product: string; plan: string; amountIqd: number; env: string }): Promise<"missing" | "error"> {
  const link = await getLink(inv.id);
  if (!link) return "error";
  if (link.status !== PAID_STATUS) return "missing";
  const now = new Date();
  let recorded = false;
  await db.$transaction(async (tx) => {
    const claimed = await tx.invoice.updateMany({ where: { id: inv.id, status: "CANCELLED", paidAt: null }, data: { paidAt: now, lastError: "paid after it was cancelled: not applied" } });
    if (claimed.count !== 1) return;
    await tx.auditLog.create({
      data: {
        tenantId: inv.tenantId,
        actor: "SYSTEM",
        action: "billing.paid_not_applied",
        reasoning: `Paid ${link.total ?? "?"} IQD for ${inv.product} ${inv.plan} on an invoice that was already cancelled. The plan was not applied: apply it or refund by hand.`,
        metadata: { invoiceId: inv.id, env: inv.env, applied: false, cancelled: true, amountIqd: inv.amountIqd, paidIqd: link.total },
      },
    });
    recorded = true;
  });
  if (recorded) noteFault("payment", "paid after cancel", inv.tenantId);
  return "missing";
}
