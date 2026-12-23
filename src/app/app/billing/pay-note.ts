import { kuDate } from "../format";
import { PERIOD_DAYS, planLabel } from "@/lib/billing/prices";
import type { PayPreview } from "@/lib/billing/what-paying-does";
import type { Dict } from "@/lib/i18n/ckb";
import type { Lang } from "@/lib/i18n/lang";

/** The sentence shown above the pay button: what this payment does to what already runs. Null = say nothing. */
export function payNote(p: PayPreview, product: "AI" | "MCP" | "SHOP", plan: string, t: Dict, lang: Lang): string | null {
  const w = t.billing.confirm;
  if (!p.currentUntil) return null;
  const date = kuDate(p.currentUntil.toISOString(), t);
  const until = kuDate(p.until.toISOString(), t);
  if (p.kind === "stack") return w.stack(date, until);
  if (!p.current) return null;
  const current = planLabel(p.current, lang);
  if (p.kind === "covered") return w.covered(current, date);
  const days = p.daysLeft > 0 ? t.fmt.num(p.daysLeft) : null;
  // Another plan that was given, not bought: its days are not converted, and the buyer is told before they go.
  if (p.kind === "new") return w.replace(current, planLabel(plan, lang), date, until);
  // Only a Gituas AI plan's allowance comes with the payment: a shop plan's goes by the calendar month, also next to an AI plan.
  const ai = product === "AI" && !p.calendar;
  return p.kind === "renew" ? w.renew(current, date, until, days, ai) : w.change(current, planLabel(plan, lang), until, days, ai && p.carries !== false);
}

/** Paid for longer than one new period: renewing now would move the end closer, so the card offers no renewal. */
export function coversMoreThanAPeriod(paidUntil: Date | null, now: number = Date.now()): boolean {
  return !!paidUntil && paidUntil.getTime() - now > PERIOD_DAYS * 86_400_000;
}
