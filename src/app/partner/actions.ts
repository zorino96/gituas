"use server";

import { cookies, headers } from "next/headers";

import { clientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { clearEmailCodes, issueEmailCode } from "@/lib/email-code-store";
import { dict, getLang } from "@/lib/i18n";
import { emailEnabled } from "@/lib/mailer";
import { partnersEnabled } from "@/lib/partners/flag";
import { checkPartnerCode } from "@/lib/partners/login-code";
import { PARTNER_COOKIE, partnerCookieOptions, signPartnerSession } from "@/lib/partners/session";
import { normalizeEmail } from "@/lib/password";

// The partner's sign-in: a one-time code sent to their e-mail. It never touches User, Tenant or Auth.js.

export type PartnerLoginResult = { ok: true; email: string } | { ok: false; error: string; field?: "email" | "code" };

/**
 * Send a code to this address, but only when it belongs to an active partner. The answer is the same whether or not it does (and
 * whether the code was just sent, too many were asked for, or the mail failed), so the form cannot be used to find out who a
 * partner is. A plain "you can ask again in a minute" hint in the page covers the cooldown for everyone.
 */
export async function requestPartnerCodeAction(input: { email: string }): Promise<PartnerLoginResult> {
  const lang = await getLang();
  const t = dict(lang);
  if (!partnersEnabled()) return { ok: false, error: t.auth.common.unavailable };
  try {
    if (!emailEnabled) return { ok: false, field: "email", error: t.auth.common.unavailable };
    const email = normalizeEmail(String(input?.email ?? ""));
    if (!email) return { ok: false, field: "email", error: t.auth.common.badEmail };
    const partner = await db.partner.findUnique({ where: { email }, select: { id: true, active: true } });
    // The mail is sent in the background and its outcome is never shown: a partner and a stranger get the same answer in the same
    // time (one lookup each), so the form cannot be used to find out who a partner is.
    if (partner?.active) void issueEmailCode(email, "partner", {}, t, lang).catch(() => undefined);
    return { ok: true, email };
  } catch {
    return { ok: false, field: "email", error: t.auth.common.unavailable };
  }
}

/**
 * Check the code, then open the partner's session. A wrong, used or expired code, an unknown address, too many tries and a partner
 * turned off meanwhile all fail with the same one sentence, so the answer reveals nothing about who is a partner. Wrong tries are
 * counted per requester (see src/lib/partners/login-code.ts), so a stranger cannot lock a real partner out.
 */
export async function verifyPartnerCodeAction(input: { email: string; code: string }): Promise<PartnerLoginResult> {
  const t = dict(await getLang());
  if (!partnersEnabled()) return { ok: false, error: t.auth.common.unavailable };
  const refused: PartnerLoginResult = { ok: false, field: "code", error: `${t.auth.code.wrong} ${t.auth.common.newCode}` };
  try {
    const email = normalizeEmail(String(input?.email ?? ""));
    if (!email) return { ok: false, field: "email", error: t.auth.forgot.retry };
    let requester = "unknown";
    try {
      requester = clientIp(await headers());
    } catch {
      // no request (scripts, tests): one shared requester
    }
    const r = await checkPartnerCode(email, String(input?.code ?? ""), requester);
    if (!r.ok) return refused;
    const partner = await db.partner.findUnique({ where: { email }, select: { id: true, active: true } });
    if (!partner?.active) return refused;
    (await cookies()).set(PARTNER_COOKIE, signPartnerSession(partner.id), partnerCookieOptions());
    await clearEmailCodes(email, "partner");
    return { ok: true, email };
  } catch {
    return { ok: false, field: "code", error: t.auth.common.unavailable };
  }
}

export async function partnerLogoutAction(): Promise<void> {
  if (!partnersEnabled()) return;
  try {
    (await cookies()).delete(PARTNER_COOKIE);
  } catch {
    // nothing to sign out of
  }
}
