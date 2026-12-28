// The launch price of MCP Unlimited in words (owner, 2026-12-17): the first 100 paying customers pay $4 for their first month, then $10 a month like everyone.
// The numbers come from prices.ts; the checkout keeps to them (mcp-offer.ts).
import type { Lang } from "@/lib/i18n/lang";
import { MCP_LAUNCH_SEATS, MCP_LATER_USD, MCP_USD, MCP_YEAR_PLAN } from "./prices";

// es and pt are languages of the website only (the app has none): "US$", because a bare $ reads as pesos in much of Latin America.

export function mcpOfferLine(lang: Lang | "ku" | "es" | "pt", num: (n: number) => string = String): string {
  const [seats, now, later] = [num(MCP_LAUNCH_SEATS), num(MCP_USD.UNLIMITED), num(MCP_LATER_USD)];
  if (lang === "en") return `Launch price: the first ${seats} paying customers pay $${now} for their first month. After that it is $${later} a month.`;
  if (lang === "es") return `Precio de lanzamiento: los primeros ${seats} negocios que lo contraten pagan US$${now} por el primer mes. Después son US$${later} al mes.`;
  if (lang === "pt") return `Preço de lançamento: os primeiros ${seats} clientes pagantes pagam US$${now} no primeiro mês. Depois são US$${later} por mês.`;
  if (lang === "ar") return `سعر الإطلاق: أول ${seats} مشترك يدفعون ${now} دولارات عن شهرهم الأول، وبعده يصبح السعر ${later} دولارات شهرياً.`;
  return `نرخی دەستپێک: یەکەم ${seats} بەکارهێنەری پارەدەر بۆ مانگی یەکەمیان ${now} دۆلار دەدەن. دواتر نرخەکە دەبێتە ${later} دۆلار لە مانگێکدا.`;
}

/** The yearly plan in one line: twelve months for the price of eleven. */
export function mcpYearLine(lang: Lang | "ku" | "es" | "pt", num: (n: number) => string = String): string {
  const year = num(MCP_USD[MCP_YEAR_PLAN]);
  if (lang === "en") return `Yearly: $${year} a year, one month free.`;
  if (lang === "es") return `Anual: US$${year} al año, con un mes gratis.`;
  if (lang === "pt") return `Anual: US$${year} por ano, com um mês grátis.`;
  if (lang === "ar") return `سنوياً: ${year} دولاراً في السنة، شهر مجاني.`;
  return `ساڵانە: ${year} دۆلار بۆ ساڵێک، مانگێکی بەخۆڕایی.`;
}

/** The launch price on a price line or a button: never "a month", because only the first month costs it. */
export function mcpFirstMonth(lang: Lang | "es" | "pt", price: string): string {
  if (lang === "en") return `${price} for the first month`;
  if (lang === "es") return `${price} el primer mes`;
  if (lang === "pt") return `${price} no primeiro mês`;
  if (lang === "ar") return `${price} للشهر الأول`;
  return `${price} بۆ مانگی یەکەم`;
}

/** The price phrase the AI-app sentences carry (MCP words): this workspace's monthly price, the yearly price and the yearly payment link. */
export function mcpOfferPhrase(lang: Lang | "ku", monthUsd: number, yearUrl: string): string {
  const year = MCP_USD[MCP_YEAR_PLAN];
  const launch = monthUsd !== MCP_LATER_USD;
  if (lang === "en") return `${launch ? `$${monthUsd} for the first month, then $${MCP_LATER_USD} a month` : `$${monthUsd} a month`}, or $${year} a year with one month free (yearly payment: ${yearUrl})`;
  if (lang === "ar") return `${launch ? `${monthUsd} دولارات للشهر الأول ثم ${MCP_LATER_USD} دولارات شهرياً` : `${monthUsd} دولارات شهرياً`}، أو ${year} دولاراً سنوياً مع شهر مجاني (الدفع السنوي: ${yearUrl})`;
  return `${launch ? `مانگی یەکەم ${monthUsd} دۆلارە و دواتر مانگی ${MCP_LATER_USD} دۆلار` : `مانگی ${monthUsd} دۆلارە`}، یان ساڵی ${year} دۆلار بە مانگێکی بەخۆڕایی (پارەدانی ساڵانە: ${yearUrl})`;
}
