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
    // The balance is read and the payout written under a lock on the partner's row, so two payouts at once (a double click, two tabs) cannot
    // each pass the check and together take the balance below zero. Payouts are only written here, so after the lock is won the balance read
    // already counts every payout that came first.
    const done = await db.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Partner" WHERE "id" = ${partnerId} FOR UPDATE`;
        if (locked.length !== 1) return { kind: "none" as const };
        const balance = await partnerBalance(partnerId);
        if (amount > balance) return { kind: "tooMuch" as const, balance };
        await tx.partnerPayout.create({ data: { partnerId, amountIqd: amount, paidAt: when, note } });
        return { kind: "ok" as const };
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
    if (done.kind === "none") return { ok: false, error: fail };
    if (done.kind === "tooMuch") return { ok: false, error: w.tooMuch(partnerIqd(lang, Math.max(0, done.balance), PARTNER_WORDS[lang].owner)) };
    revalidatePath("/app/partners");
    return { ok: true };
  } catch {
    return { ok: false, error: fail };
  }
}

/**
 * "Void sale": the owner refunded a customer, so that sale no longer earns the partner anything. The sale is named by the key the owner's page
 * gives it (the invoice id); it must be a paid live invoice of a workspace this partner brought. The row is written once and never removed by
 * code; a sale voided twice is simply voided. Everything (pending, earned, the balance, the partner's page) reads the row.
 */
export async function voidSaleAction(input: { partnerId: string; ref: string; reason: string }): Promise<OwnerResult> {
  const lang = await getLang();
  if (!(await isOwner())) return { ok: false, error: PARTNER_WORDS[lang].owner.notAllowed };
  const w = PARTNER_WORDS[lang].earn;
  const fail = PARTNER_WORDS[lang].owner.failed;
  const partnerId = typeof input?.partnerId === "string" ? input.partnerId : "";
  const ref = typeof input?.ref === "string" ? input.ref : "";
  if (!partnerId || !ref) return { ok: false, error: fail };
  const reason = String(input?.reason ?? "").trim().slice(0, 200);
  if (reason.length < 1) return { ok: false, error: w.badReason };
  try {
    const invoice = await db.invoice.findUnique({ where: { id: ref }, select: { tenantId: true, status: true, env: true } });
    if (!invoice || invoice.status !== "PAID" || invoice.env !== "live") return { ok: false, error: fail };
    const tenant = await db.tenant.findUnique({ where: { id: invoice.tenantId }, select: { referredByPartnerId: true } });
    if (!tenant || tenant.referredByPartnerId !== partnerId) return { ok: false, error: fail };
    try {
      await db.partnerVoid.create({ data: { partnerId, invoiceId: ref, reason } });
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== "P2002") throw e; // already voided: nothing more to do
    }
    revalidatePath("/app/partners");
    return { ok: true };
  } catch {
    return { ok: false, error: fail };
  }
}
