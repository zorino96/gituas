"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import { cleanCode } from "@/lib/partners/code";
import { isPlatformOwnerUser } from "@/lib/partners/owner";
import { normalizeEmail } from "@/lib/password";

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
