// Small shared helpers of the owner alerts (PLAN-3): the workspace language and the "once" claims kept in Usage.
// Everything fails soft or says so in its type; nothing here talks to Telegram.
import { db } from "@/lib/db";
import { isLang, type Lang } from "@/lib/i18n/lang";
import { ownerUiLang } from "@/lib/workspace/outside";

/** The Baghdad calendar day, YYYY-MM-DD (the same day every other daily rule of the shop uses). */
export function baghdadDay(now = Date.now()): string {
  return new Date(now + 3 * 3_600_000).toISOString().slice(0, 10);
}

/** Telegram's own language code of a person (en, ar, ku, fa ...) as one of the three app languages, or null. */
export function langFromTelegram(code: string | null | undefined): Lang | null {
  const c = String(code ?? "").toLowerCase().slice(0, 2);
  if (c === "en") return "en";
  if (c === "ar") return "ar";
  if (c === "ku" || c === "fa") return "ckb";
  return null;
}

/** The language a workspace's owner uses in the app; else Telegram's code for the person; else English abroad and Sorani in Iraq. */
export async function ownerLangOf(tenantId: string, telegramCode?: string | null): Promise<Lang> {
  try {
    const row = await db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } });
    if (row && isLang(row.lang)) return row.lang;
  } catch {
    // Nothing remembered.
  }
  return langFromTelegram(telegramCode) ?? ownerUiLang(tenantId);
}

/**
 * Takes a place that exists once: a Usage row keyed by (scope, month, metric). The primary key makes the create atomic across
 * instances, so false (the row is already there, Prisma P2002) means somebody else got it. Any other failure is thrown: the
 * caller sends nothing then.
 */
export async function claimOnce(scope: string, month: string, metric: string): Promise<boolean> {
  try {
    await db.usage.create({ data: { tenantId: scope, month, metric, count: 1 } });
    return true;
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2002") return false;
    throw e;
  }
}
