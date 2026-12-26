// A payment that was started and not finished: someone pressed pay, Wayl's link was made and no money came. One e-mail, half an
// hour later, with that same link, and a short note to the platform owner so a person can help. Run every minute by the scheduled
// cron. The RenewalReminder row (kind PAY_LEFT) is the "told once" ledger: it is written before the mail, so two servers never
// both send it, and a mail that failed is not tried again.

import { kuDateTime } from "@/app/app/format";
import { db } from "@/lib/db";
import { dict, isLang, type Lang } from "@/lib/i18n";
import { emailEnabled, halfPaidEmail, ownerNoteEmail, sendEmail } from "@/lib/mailer";
import { isPlatformOwnerEmail } from "@/lib/partners/owner";
import { AI_PLAN_LIMITS, isAiPlan } from "@/lib/shop/plans";
import { HALF_PAID_OWNER_WORDS, HALF_PAID_WORDS } from "./half-paid-words";
import { confirmInvoice, INVOICE_TTL_MS, invoiceLabel } from "./invoices";
import { LONG_LINKS_SINCE } from "./link-life";
import { paidWrongAmount } from "./open-payment";
import { formatUsd, planLabel, usdOfInvoice, type InvoiceProduct } from "./prices";
import { waylConfigured, waylEnv } from "./wayl";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Younger than this the buyer may still be paying; older than that the moment has passed. */
const WAIT_MS = 30 * MINUTE;
const OLDEST_MS = DAY;
/** A workspace gets one such mail in this long. */
const QUIET_MS = 7 * DAY;
const CANDIDATES = 20;
const MAX_BUYERS = 5;
/** Other open invoices of the same workspace that Wayl is asked about too. */
const OTHERS = 3;
const BUDGET_MS = 8_000;
/** An invoice Wayl did not call unpaid (or could not answer for) is left this long. */
const ASK_AGAIN_MS = 10 * MINUTE;
const REMEMBERED = 500;
/** The buyer's mail asks for an answer, so it goes where one is read. */
const REPLY_TO = "hello@gituas.com";
const KIND = "PAY_LEFT";
const LRM = String.fromCodePoint(0x200e);

export interface HalfPaidRun {
  /** Unfinished payments looked at. */
  checked: number;
  /** Buyer e-mails that went out, and that did not. */
  sent: number;
  failed: number;
  /** Switched off (PAY_FOLLOWUP=0, no e-mail, or no live Wayl): nothing was read. */
  disabled?: boolean;
}

/** Invoice id → until when Wayl is not asked about it again. */
const askLater = new Map<string, number>();

function leaveForNow(invoiceId: string, now: number): void {
  askLater.delete(invoiceId);
  askLater.set(invoiceId, now + ASK_AGAIN_MS);
  if (askLater.size > REMEMBERED) askLater.delete(askLater.keys().next().value!);
}

/** Unfinished payments a mail can be about, newest first; none whose link died early. Only the columns needed: never the webhook secret. */
function candidatesAt(now: Date) {
  return db.invoice.findMany({
    where: {
      status: "PENDING",
      env: "live",
      product: { in: ["AI", "MCP", "CREDITS", "SHOP"] },
      url: { not: null },
      createdAt: { gte: new Date(Math.max(now.getTime() - OLDEST_MS, LONG_LINKS_SINCE.getTime())), lte: new Date(now.getTime() - WAIT_MS) },
      tenant: { kind: "MERCHANT", unlimited: false },
    },
    orderBy: { createdAt: "desc" },
    take: CANDIDATES,
    select: {
      id: true,
      tenantId: true,
      product: true,
      plan: true,
      amountIqd: true,
      url: true,
      createdAt: true,
      lastError: true,
      store: { select: { plan: true, planPaidUntil: true } },
      tenant: { select: { name: true, gituasPlan: true, gituasPaidUntil: true, mcpPlan: true, mcpPaidUntil: true, owner: { select: { email: true } } } },
    },
  });
}

type Candidate = Awaited<ReturnType<typeof candidatesAt>>[number];

/**
 * What was wanted is already running (a renewal has its own reminders, a plan given by hand needs no payment), or paying could no
 * longer be applied (the store is gone, or has a test code).
 */
function alreadyHas(c: Candidate, now: Date): boolean {
  const running = (until: Date | null | undefined) => !!until && until.getTime() > now.getTime();
  const t = c.tenant;
  if (c.product === "AI") return !!t.gituasPlan && running(t.gituasPaidUntil);
  if (c.product === "MCP") return (!!t.mcpPlan && running(t.mcpPaidUntil)) || (isAiPlan(t.gituasPlan) && AI_PLAN_LIMITS[t.gituasPlan].mcpUnlimited && running(t.gituasPaidUntil));
  if (c.product === "SHOP") return !c.store || c.store.plan === "UNLIMITED" || running(c.store.planPaidUntil);
  return false; // a top-up adds to a balance
}

/** Inside Kurdish and Arabic text the dollar sign stays in front of its number (a left-to-right mark); English is left as it is. */
const price = (usd: number, lang: Lang) => (lang === "en" ? "" : LRM) + formatUsd(usd);

/** The name of what they wanted with its dollar price. A top-up's name says its dollars already. */
function wantedName(product: InvoiceProduct, plan: string, usd: number, lang: Lang): string {
  const label = planLabel(product === "MCP" ? `MCP_${plan}` : plan, lang);
  return product === "CREDITS" ? label : HALF_PAID_WORDS[lang].plan(label, price(usd, lang));
}

/** The workspace moved on: a newer try (any status), or money that came in around this one. */
async function movedOn(c: Candidate): Promise<boolean> {
  const newer = await db.invoice.findFirst({ where: { tenantId: c.tenantId, createdAt: { gt: c.createdAt } }, select: { id: true } });
  if (newer) return true;
  const paid = await db.invoice.findFirst({ where: { tenantId: c.tenantId, paidAt: { gte: new Date(c.createdAt.getTime() - HOUR) } }, select: { id: true } });
  return !!paid;
}

/**
 * Wayl's word that no money came: for this invoice, and for the workspace's other open ones (the link of an earlier try may have been
 * paid by someone who never came back here, with its webhook missed). After any other answer the workspace is left alone for a while.
 */
async function nothingPaid(c: Candidate, now: number): Promise<boolean> {
  const others = await db.invoice.findMany({
    where: { tenantId: c.tenantId, id: { not: c.id }, status: "PENDING", env: "live", url: { not: null }, createdAt: { gte: new Date(now - INVOICE_TTL_MS) } },
    orderBy: { createdAt: "desc" },
    take: OTHERS,
    select: { id: true },
  });
  const ids = [c.id, ...others.map((o) => o.id)];
  const answers = await Promise.all(ids.map((id) => confirmInvoice(id).catch(() => "error" as const)));
  if (answers.every((a) => a === "pending")) {
    // "pending" also covers a payment of the wrong amount: that buyer must not be told no money came.
    const rows = await db.invoice.findMany({ where: { id: { in: ids } }, select: { lastError: true } });
    if (!rows.some(paidWrongAmount)) return true;
  }
  leaveForNow(c.id, now);
  return false;
}

/** The note to the platform owner. A failure here changes nothing. */
async function tellOwner(c: Candidate, usd: number, buyer: string, sent: boolean): Promise<void> {
  const to = process.env.PLATFORM_OWNER_EMAIL?.trim();
  if (!to) return;
  try {
    const w = HALF_PAID_OWNER_WORDS;
    const workspace = c.tenant.name.replace(/\s+/g, " ").trim().slice(0, 80);
    await sendEmail({
      to,
      ...ownerNoteEmail({
        lang: "ckb",
        subject: w.subject(workspace),
        lead: w.lead,
        lines: [
          w.who(workspace),
          w.what(invoiceLabel(c.product as InvoiceProduct, c.plan, null, "ckb")),
          w.price(price(usd, "ckb")),
          w.when(kuDateTime(c.createdAt.toISOString(), dict("ckb"))),
          w.email(buyer),
          sent ? w.sent : w.notSent,
        ],
      }),
    });
  } catch {
    // The buyer was told; the note is only for the owner.
  }
}

/** One candidate: "skip" when it is not (or not now) to be mailed. */
async function follow(c: Candidate, now: Date): Promise<"sent" | "failed" | "skip"> {
  const email = c.tenant.owner?.email;
  if (!email || isPlatformOwnerEmail(email) || !c.url) return "skip";
  if (alreadyHas(c, now) || paidWrongAmount(c)) return "skip";
  const usd = usdOfInvoice(c.product as InvoiceProduct, c.plan, c.amountIqd);
  if (usd == null) return "skip";
  if ((askLater.get(c.id) ?? 0) > now.getTime()) return "skip";
  if (await movedOn(c)) return "skip";
  if (!(await nothingPaid(c, now.getTime()))) return "skip";

  const stored = await db.tenantUiLang.findUnique({ where: { tenantId: c.tenantId }, select: { lang: true } }).catch(() => null);
  const lang: Lang = stored && isLang(stored.lang) ? stored.lang : "ckb";
  const w = HALF_PAID_WORDS[lang];
  const name = wantedName(c.product as InvoiceProduct, c.plan, usd, lang);
  const kind = c.product === "CREDITS" ? "balance" : "plan";
  const message = halfPaidEmail({
    lang,
    subject: w.subject(name),
    lead: w.lead[kind](name),
    lines: [w.noMoney, w.phone, w.someone[kind], w.stuck],
    button: { label: w.button, url: c.url },
    why: w.why,
  });

  let id: string;
  try {
    id = (await db.renewalReminder.create({ data: { tenantId: c.tenantId, kind: KIND, product: c.product, refId: c.id, periodEnd: c.createdAt }, select: { id: true } })).id;
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2002") return "skip";
    throw e;
  }
  const r = await sendEmail({ to: email, replyTo: REPLY_TO, ...message });
  await db.renewalReminder.update({ where: { id }, data: r.ok ? { channel: "email", sentAt: new Date() } : { channel: "failed" } }).catch(() => {});
  await tellOwner(c, usd, email, r.ok);
  return r.ok ? "sent" : "failed";
}

/** The work of one run; counts into `run` as it goes. */
async function work(run: HalfPaidRun, now: Date, stopAt: number): Promise<void> {
  try {
    const rows = await candidatesAt(now);
    run.checked = rows.length;
    if (!rows.length) return;
    // Workspaces told in the last week: looked up once for all of them.
    const told = await db.renewalReminder.findMany({
      where: { tenantId: { in: [...new Set(rows.map((r) => r.tenantId))] }, kind: KIND, createdAt: { gte: new Date(now.getTime() - QUIET_MS) } },
      select: { tenantId: true },
    });
    const done = new Set(told.map((r) => r.tenantId));
    for (const c of rows) {
      if (run.sent + run.failed >= MAX_BUYERS || Date.now() >= stopAt) break;
      // Newest first: only a workspace's newest candidate is looked at.
      if (done.has(c.tenantId)) continue;
      done.add(c.tenantId);
      try {
        const r = await follow(c, now);
        if (r !== "skip") run[r] += 1;
      } catch (e) {
        console.error("[half-paid] one payment failed:", e instanceof Error ? e.message.slice(0, 160) : "unknown error");
      }
    }
  } catch (e) {
    console.error("[half-paid] run failed:", e instanceof Error ? e.message.slice(0, 160) : "unknown error");
  }
}

/**
 * Looks for payments left half way and writes to those buyers, at most MAX_BUYERS a run; the next minute's run takes the rest. The
 * answer comes within `budgetMs`: a buyer begun by then is finished behind it, and the ledger keeps the next run from repeating
 * them. With nothing to do it is one indexed query. Never throws.
 */
export async function runHalfPaid(o: { now?: Date; budgetMs?: number } = {}): Promise<HalfPaidRun> {
  const run: HalfPaidRun = { checked: 0, sent: 0, failed: 0 };
  if (process.env.PAY_FOLLOWUP?.trim() === "0" || !emailEnabled || !waylConfigured() || waylEnv() !== "live") return { ...run, disabled: true };
  const budget = o.budgetMs ?? BUDGET_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work(run, o.now ?? new Date(), Date.now() + budget), new Promise<void>((done) => (timer = setTimeout(done, budget)))]);
  clearTimeout(timer);
  return { ...run };
}
