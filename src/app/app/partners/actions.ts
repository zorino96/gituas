"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import { cleanCode } from "@/lib/partners/code";
import { partnerBalance } from "@/lib/partners/earnings";
import { isPlatformOwnerUser } from "@/lib/partners/owner";
import { normalizeEmail } from "@/lib/password";
import { partnerIqd } from "@/lib/i18n/partner-words";

// The owner's actions on partners. Each one checks the same gate again (flag on, PLATFORM_OWNER_EMAIL set, the signed-in user's verified
// e-mail equals it), so a forged call from anyone else changes nothing. No delete: a partner is switched off, never removed.

export type OwnerResult = { ok: true } | { ok: false; error: string; field?: "name" | "email" | "code" };

async function isOwner(): Promise<boolean> {
  try {
    return await isPlatformOwnerUser((await auth())?.user?.id);
  } catch {
    return false;
  }
}

export async function createPartnerAction(input: { name: string; email: string; code: string }): Promise<OwnerResult> {
  if (!(await isOwner())) return { ok: false, error: PARTNER_WORDS[await getLang()].owner.notAllowed };
  const w = PARTNER_WORDS[await getLang()].owner;
  const name = String(input?.name ?? "").trim();
  if (name.length < 1 || name.length > 80) return { ok: false, field: "name", error: w.badName };
  const email = normalizeEmail(String(input?.email ?? ""));
  if (!email) return { ok: false, field: "email", error: w.badEmail };
  const code = cleanCode(input?.code);
  if (!code) return { ok: false, field: "code", error: w.badCode };
  try {
    const clash = await db.partner.findFirst({ where: { OR: [{ email }, { code }] }, select: { id: true } });
    if (clash) return { ok: false, field: "code", error: w.taken };
    await db.partner.create({ data: { name, email, code } });
    revalidatePath("/app/partners");
    return { ok: true };
  } catch (e) {
    // The unique indexes are the final word when two people press at once.
    if ((e as { code?: string } | null)?.code === "P2002") return { ok: false, field: "code", error: w.taken };
    return { ok: false, error: w.failed };
  }
}

/** Switch a partner on or off. Only `active` changes; the numbers stay. */
export async function setPartnerActiveAction(id: string, active: boolean): Promise<OwnerResult> {
  if (!(await isOwner())) return { ok: false, error: PARTNER_WORDS[await getLang()].owner.notAllowed };
  const w = PARTNER_WORDS[await getLang()].owner;
  if (typeof id !== "string" || !id || typeof active !== "boolean") return { ok: false, error: w.failed };
  try {
    const r = await db.partner.updateMany({ where: { id }, data: { active } });
    if (r.count !== 1) return { ok: false, error: w.failed };
    revalidatePath("/app/partners");
    return { ok: true };
  } catch {
    return { ok: false, error: w.failed };
  }
}

/** The biggest payout one entry may hold (a typo guard; the balance guard below is the real one). */
const MAX_PAYOUT_IQD = 2_000_000_000;

/**
 * "Mark paid": the owner writes down money they paid to a partner. Never automatic and never from anywhere but this action. Balance = earned
 * minus paid out, so a payout above the balance is refused (it would only be a typo or a double click); a note is up to 200 characters.
 */
export async function recordPayoutAction(input: { partnerId: string; amountIqd: number; paidOn: string; note: string }): Promise<OwnerResult> {
  const lang = await getLang();
  if (!(await isOwner())) return { ok: false, error: PARTNER_WORDS[lang].owner.notAllowed };
  const w = PARTNER_WORDS[lang].earn;
  const fail = PARTNER_WORDS[lang].owner.failed;
  const partnerId = typeof input?.partnerId === "string" ? input.partnerId : "";
  if (!partnerId) return { ok: false, error: fail };
  const amount = Number(input?.amountIqd);
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_PAYOUT_IQD) return { ok: false, error: w.badAmount };
  const day = String(input?.paidOn ?? "").trim();
  const when = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T09:00:00Z`) : null; // 12:00 in Baghdad, so the day reads back the same
  if (!when || Number.isNaN(when.getTime()) || when.toISOString().slice(0, 10) !== day || when.getTime() > Date.now() + 36 * 3_600_000) return { ok: false, error: w.badDate };
  const note = String(input?.note ?? "").trim().slice(0, 200);
  try {
    const partner = await db.partner.findUnique({ where: { id: partnerId }, select: { id: true } });
    if (!partner) return { ok: false, error: fail };
    const balance = await partnerBalance(partner.id);
    if (amount > balance) return { ok: false, error: w.tooMuch(partnerIqd(lang, Math.max(0, balance), PARTNER_WORDS[lang].owner)) };
    await db.partnerPayout.create({ data: { partnerId: partner.id, amountIqd: amount, paidAt: when, note } });
    revalidatePath("/app/partners");
    return { ok: true };
  } catch {
    return { ok: false, error: fail };
  }
}
