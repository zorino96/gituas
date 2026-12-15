// The launch price of MCP Unlimited in words (owner, 2026-12-13): the first 100 paying customers pay $4 a month, later ones $10.
// The numbers come from prices.ts; the checkout keeps to them (mcp-offer.ts).
import type { Lang } from "@/lib/i18n/lang";
import { MCP_LAUNCH_SEATS, MCP_LATER_USD, MCP_USD, MCP_YEAR_PLAN } from "./prices";

export function mcpOfferLine(lang: Lang | "ku", num: (n: number) => string = String): string {
  const [seats, now, later] = [num(MCP_LAUNCH_SEATS), num(MCP_USD.UNLIMITED), num(MCP_LATER_USD)];
  if (lang === "en") return `Launch price: the first ${seats} paying customers pay $${now} a month. After that it is $${later} a month.`;
  if (lang === "ar") return `سعر الإطلاق: أول ${seats} مشترك يدفعون ${now} دولارات شهرياً، وبعدهم يصبح السعر ${later} دولارات شهرياً.`;
  return `نرخی دەستپێک: یەکەم ${seats} بەکارهێنەری پارەدەر مانگانە ${now} دۆلار دەدەن. دواتر نرخەکە دەبێتە ${later} دۆلار لە مانگێکدا.`;
}

/** The yearly plan in one line: twelve months for the price of eleven. */
export function mcpYearLine(lang: Lang | "ku", num: (n: number) => string = String): string {
  const year = num(MCP_USD[MCP_YEAR_PLAN]);
  if (lang === "en") return `Yearly: $${year} a year, one month free.`;
  if (lang === "ar") return `سنوياً: ${year} دولاراً في السنة، شهر مجاني.`;
  return `ساڵانە: ${year} دۆلار بۆ ساڵێک، مانگێکی بەخۆڕایی.`;
}

/** The price phrase the AI-app sentences carry (MCP words): this workspace's monthly price, the yearly price and the yearly payment link. */
export function mcpOfferPhrase(lang: Lang | "ku", monthUsd: number, yearUrl: string): string {
  const year = MCP_USD[MCP_YEAR_PLAN];
  if (lang === "en") return `$${monthUsd} a month, or $${year} a year with one month free (yearly payment: ${yearUrl})`;
  if (lang === "ar") return `${monthUsd} دولارات شهرياً، أو ${year} دولاراً سنوياً مع شهر مجاني (الدفع السنوي: ${yearUrl})`;
  return `مانگی ${monthUsd} دۆلارە، یان ساڵی ${year} دۆلار بە مانگێکی بەخۆڕایی (پارەدانی ساڵانە: ${yearUrl})`;
}
