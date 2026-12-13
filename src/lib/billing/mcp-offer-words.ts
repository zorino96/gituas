// The launch price of MCP Unlimited in words (owner, 2026-12-13): the first 100 paying customers pay $4 a month, later ones $10.
// The numbers come from prices.ts; the checkout keeps to them (mcp-offer.ts).
import type { Lang } from "@/lib/i18n/lang";
import { MCP_LAUNCH_SEATS, MCP_LATER_USD, MCP_USD } from "./prices";

export function mcpOfferLine(lang: Lang | "ku", num: (n: number) => string = String): string {
  const [seats, now, later] = [num(MCP_LAUNCH_SEATS), num(MCP_USD.UNLIMITED), num(MCP_LATER_USD)];
  if (lang === "en") return `Launch price: the first ${seats} paying customers pay $${now} a month. After that it is $${later} a month.`;
  if (lang === "ar") return `سعر الإطلاق: أول ${seats} مشترك يدفعون ${now} دولارات شهرياً، وبعدهم يصبح السعر ${later} دولارات شهرياً.`;
  return `نرخی دەستپێک: یەکەم ${seats} بەکارهێنەری پارەدەر مانگانە ${now} دۆلار دەدەن. دواتر نرخەکە دەبێتە ${later} دۆلار لە مانگێکدا.`;
}
