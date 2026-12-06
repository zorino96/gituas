/**
 * Transactional email through Resend's HTTP API. Switches on when
 * RESEND_API_KEY is set; until then sign-up works without a code, the same
 * way Google sign-in waits for its keys.
 */
import { dirOf, type Lang } from "@/lib/i18n/lang";

// Local development only: print the email to the server log instead of sending.
const devLog = process.env.NODE_ENV !== "production" && process.env.EMAIL_DEV_LOG === "1";

export const emailEnabled = !!process.env.RESEND_API_KEY || devLog;

const FROM = process.env.EMAIL_FROM ?? "Gituas <no-reply@gituas.com>";

export async function sendEmail(msg: { to: string; subject: string; text: string; html: string }): Promise<{ ok: boolean }> {
  if (!emailEnabled) return { ok: false };
  if (!process.env.RESEND_API_KEY) {
    console.log(`[mailer:dev] to=${msg.to} subject=${msg.subject}`);
    return { ok: true };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("[mailer] send failed", res.status, (await res.text()).slice(0, 300));
    return { ok: res.ok };
  } catch (err) {
    console.error("[mailer] send failed", err);
    return { ok: false };
  }
}

type CodeCopy = { brand: string; subject: (code: string) => string; lead: Record<keyof typeof CODE_PURPOSES, string>; valid: string; ignore: Record<keyof typeof CODE_PURPOSES, string> };
const CODE_PURPOSES = { signup: 1, reset: 1 } as const;

const CODE_COPY: Record<Lang, CodeCopy> = {
  ckb: {
    brand: "گیتواس",
    subject: (code) => `کۆدی گیتواس: ${code}`,
    lead: { signup: "کۆدی دڵنیاکردنەوەی هەژمارەکەت", reset: "کۆدی دانانی وشەی نهێنیی نوێ" },
    valid: "ئەم کۆدە بۆ ١٠ خولەک کار دەکات.",
    ignore: {
      signup: "ئەگەر تۆ خۆت تۆمار نەکردووە، ئەم ئیمەیڵە پشتگوێ بخە.",
      reset: "ئەگەر تۆ داوای ئەمەت نەکردووە، ئەم ئیمەیڵە پشتگوێ بخە — وشەی نهێنییەکەت ناگۆڕدرێت.",
    },
  },
  ar: {
    brand: "Gituas",
    subject: (code) => `رمز Gituas: ${code}`,
    lead: { signup: "رمز تأكيد حسابك", reset: "رمز تعيين كلمة مرور جديدة" },
    valid: "يعمل هذا الرمز لمدة ١٠ دقائق.",
    ignore: {
      signup: "إذا لم تسجّل بنفسك، تجاهل هذه الرسالة.",
      reset: "إذا لم تطلب ذلك، تجاهل هذه الرسالة — لن تتغير كلمة مرورك.",
    },
  },
  en: {
    brand: "Gituas",
    subject: (code) => `Your Gituas code: ${code}`,
    lead: { signup: "Your code to confirm your account", reset: "Your code to set a new password" },
    valid: "This code works for 10 minutes.",
    ignore: {
      signup: "If you did not sign up yourself, ignore this email.",
      reset: "If you did not ask for this, ignore this email. Your password will not change.",
    },
  },
};

/** A code email in the reader's language (Sorani when none is given), right to left except English, the code large enough to read at a glance. */
export function codeEmail(code: string, purpose: keyof typeof CODE_PURPOSES, lang: Lang = "ckb"): { subject: string; text: string; html: string } {
  const c = CODE_COPY[lang];
  const lead = c.lead[purpose];
  const ignore = c.ignore[purpose];
  const dir = dirOf(lang);
  const align = dir === "rtl" ? "right" : "left";
  return {
    subject: c.subject(code),
    text: `${lead} — ${c.brand}: ${code}

${c.valid} ${ignore}`,
    html: `<!doctype html><html lang="${lang}" dir="${dir}"><body style="margin:0;padding:24px;background:#f6f5f2;font-family:Tahoma,Arial,sans-serif;color:#1c1b19">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:${align}">
<p style="margin:0 0 6px;font-size:20px;font-weight:700">${c.brand}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.7">${lead}:</p>
<p dir="ltr" style="margin:0 0 20px;font-size:34px;font-weight:700;letter-spacing:8px;text-align:center;font-family:Consolas,monospace">${code}</p>
<p style="margin:0;font-size:13px;line-height:1.7;color:#6b6760">${c.valid} ${ignore}</p>
</div></body></html>`,
  };
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** An invitation into a newsroom desk. Desk and inviter names are user text, so they are escaped. */
export function inviteEmail(input: { desk: string; inviter: string; role: string; link: string }): { subject: string; text: string; html: string } {
  const { desk, inviter, role, link } = input;
  const lead = `${inviter} بانگهێشتی کردوویت بۆ مێزی هەواڵی «${desk}» وەک ${role}.`;
  const tail = "ئەم بەستەرە بۆ ٧ ڕۆژ کار دەکات. پێویستە بە هەمان ئیمەیڵ بچیتە ژوورەوە. ئەگەر چاوەڕێی ئەمە نەبوویت، پشتگوێی بخە.";
  return {
    subject: `بانگهێشت بۆ ${desk} — هەواڵنووس`,
    text: `${lead}\n\n${link}\n\n${tail}`,
    html: `<!doctype html><html lang="ckb" dir="rtl"><body style="margin:0;padding:24px;background:#f6f5f2;font-family:Tahoma,Arial,sans-serif;color:#1c1b19">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:right">
<p style="margin:0 0 6px;font-size:20px;font-weight:700">هەواڵنووس</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.7">${esc(lead)}</p>
<p style="margin:0 0 20px;text-align:center"><a href="${esc(link)}" style="display:inline-block;background:#1f4fd6;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">بچۆ ناو مێزەکە</a></p>
<p style="margin:0;font-size:13px;line-height:1.7;color:#6b6760">${esc(tail)}</p>
</div></body></html>`,
  };
}
