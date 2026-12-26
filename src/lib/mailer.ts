/**
 * Transactional email through Resend's HTTP API. Switches on when
 * RESEND_API_KEY is set; until then sign-up works without a code, the same
 * way Google sign-in waits for its keys.
 */
import { dirOf, type Lang } from "@/lib/i18n/lang";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";

// Local development only: print the email to the server log instead of sending.
const devLog = process.env.NODE_ENV !== "production" && process.env.EMAIL_DEV_LOG === "1";

export const emailEnabled = !!process.env.RESEND_API_KEY || devLog;

const FROM = process.env.EMAIL_FROM ?? "Gituas <no-reply@gituas.com>";

export async function sendEmail(msg: { to: string; subject: string; text: string; html: string; replyTo?: string }): Promise<{ ok: boolean }> {
  if (!emailEnabled) return { ok: false };
  if (!process.env.RESEND_API_KEY) {
    console.log(`[mailer:dev] to=${msg.to} subject=${msg.subject}`);
    return { ok: true };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, ...(msg.replyTo ? { reply_to: msg.replyTo } : {}) }),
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
const CODE_PURPOSES = { signup: 1, reset: 1, partner: 1 } as const;

const CODE_COPY: Record<Lang, CodeCopy> = {
  ckb: {
    brand: "گیتواس",
    subject: (code) => `کۆدی گیتواس: ${code}`,
    lead: { signup: "کۆدی دڵنیاکردنەوەی هەژمارەکەت", reset: "کۆدی دانانی وشەی نهێنیی نوێ", partner: "کۆدی کردنەوەی داشبۆردی هاوبەشی گیتواس" },
    valid: "ئەم کۆدە بۆ ١٠ خولەک کار دەکات.",
    ignore: {
      signup: "ئەگەر تۆ خۆت تۆمار نەکردووە، ئەم ئیمەیڵە پشتگوێ بخە.",
      reset: "ئەگەر تۆ داوای ئەمەت نەکردووە، ئەم ئیمەیڵە پشتگوێ بخە — وشەی نهێنییەکەت ناگۆڕدرێت.",
      partner: "ئەگەر تۆ داوای ئەمەت نەکردووە، ئەم ئیمەیڵە پشتگوێ بخە.",
    },
  },
  ar: {
    brand: "Gituas",
    subject: (code) => `رمز Gituas: ${code}`,
    lead: { signup: "رمز تأكيد حسابك", reset: "رمز تعيين كلمة مرور جديدة", partner: "رمز فتح لوحة شريك Gituas" },
    valid: "يعمل هذا الرمز لمدة ١٠ دقائق.",
    ignore: {
      signup: "إذا لم تسجّل بنفسك، تجاهل هذه الرسالة.",
      reset: "إذا لم تطلب ذلك، تجاهل هذه الرسالة — لن تتغير كلمة مرورك.",
      partner: "إذا لم تطلب ذلك، تجاهل هذه الرسالة.",
    },
  },
  en: {
    brand: "Gituas",
    subject: (code) => `Your Gituas code: ${code}`,
    lead: { signup: "Your code to confirm your account", reset: "Your code to set a new password", partner: "Your code to open your Gituas partner dashboard" },
    valid: "This code works for 10 minutes.",
    ignore: {
      signup: "If you did not sign up yourself, ignore this email.",
      reset: "If you did not ask for this, ignore this email. Your password will not change.",
      partner: "If you did not ask for this, ignore this email.",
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

type Mail = { subject: string; text: string; html: string };

interface Notice {
  lang: Lang;
  subject: string;
  /** The bold first line. */
  lead: string;
  lines: string[];
  button: { label: string; url: string };
  /** A plain link under the button. */
  second?: { label: string; url: string };
  /** Why this e-mail was sent: the last line. */
  why: string;
  /** The line before `why`. Left out: "this link only opens the confirm page"; null: none, for a button that goes elsewhere. */
  safe?: string | null;
}

/**
 * The frame of the billing e-mails: a button that only opens the confirm page, and the line that says so, because nothing is charged
 * until the owner confirms the payment there (a mail whose button goes elsewhere passes its own `safe`, or null). Everything is
 * escaped in the HTML (names are user text).
 */
function noticeEmail(m: Notice): Mail {
  const w = RENEW_WORDS[m.lang];
  const safe = m.safe === undefined ? w.safe : m.safe;
  const dir = dirOf(m.lang);
  const align = dir === "rtl" ? "right" : "left";
  const lines = m.lines.map((l) => `<p style="margin:0 0 20px;font-size:15px;line-height:1.7">${esc(l)}</p>`).join("\n");
  const second = m.second ? `\n<p style="margin:0 0 20px;text-align:center;font-size:14px"><a href="${esc(m.second.url)}" style="color:#1f4fd6">${esc(m.second.label)}</a></p>` : "";
  return {
    subject: m.subject,
    text: `${m.lead}

${m.lines.join("\n\n")}

${m.button.label}: ${m.button.url}${m.second ? `\n${m.second.label}: ${m.second.url}` : ""}

${safe ? `${safe}\n` : ""}${m.why}`,
    html: `<!doctype html><html lang="${m.lang}" dir="${dir}"><body style="margin:0;padding:24px;background:#f6f5f2;font-family:Tahoma,Arial,sans-serif;color:#1c1b19">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:${align}">
<p style="margin:0 0 6px;font-size:20px;font-weight:700">${w.brand}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;font-weight:700">${esc(m.lead)}</p>
${lines}
<p style="margin:0 0 20px;text-align:center"><a href="${esc(m.button.url)}" style="display:inline-block;background:#1f4fd6;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${esc(m.button.label)}</a></p>${second}
${safe ? `<p style="margin:0 0 8px;font-size:13px;line-height:1.7;color:#6b6760">${esc(safe)}</p>\n` : ""}<p style="margin:0;font-size:13px;line-height:1.7;color:#6b6760">${esc(m.why)}</p>
</div></body></html>`,
  };
}

/**
 * A renewal reminder (ML-5) in the owner's language: a paid plan ends soon (D3 / D1).
 * `name`, `when` and `endsOn` are already in the language (the plan's name, "tomorrow", the date). The button only opens the confirm page.
 */
export function reminderEmail(input: { kind: "D3" | "D1"; lang: Lang; name: string; when: string; endsOn: string; payUrl: string }): Mail {
  const { lang, name, when, endsOn, payUrl } = input;
  const w = RENEW_WORDS[lang];
  return noticeEmail({ lang, subject: w.subjectEnds(name, when), lead: w.endsOn(name, endsOn), lines: [w.renewLine], button: { label: w.renew, url: payUrl }, why: w.why });
}

/** The notice that the AI is nearly used up or used up (src/lib/billing/ai-room.ts), with its own words already in the language. */
export function aiRoomEmail(input: Omit<Notice, "subject" | "lead"> & { title: string }): Mail {
  const { title, ...rest } = input;
  return noticeEmail({ ...rest, subject: title, lead: title });
}

/** The "your payment was not finished" mail (src/lib/billing/half-paid.ts). Its button is the payment link itself, so it has no confirm-page line. */
export function halfPaidEmail(input: Omit<Notice, "safe" | "second">): Mail {
  return noticeEmail({ ...input, safe: null });
}

/** A short note to the platform owner: a bold first line and plain lines, no button. Everything is escaped in the HTML. */
export function ownerNoteEmail(input: { lang: Lang; subject: string; lead: string; lines: string[] }): Mail {
  const { lang, subject, lead, lines } = input;
  const dir = dirOf(lang);
  const align = dir === "rtl" ? "right" : "left";
  return {
    subject,
    text: `${lead}

${lines.join("\n")}`,
    html: `<!doctype html><html lang="${lang}" dir="${dir}"><body style="margin:0;padding:24px;background:#f6f5f2;font-family:Tahoma,Arial,sans-serif;color:#1c1b19">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:${align}">
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;font-weight:700">${esc(lead)}</p>
${lines.map((l) => `<p style="margin:0 0 8px;font-size:15px;line-height:1.7">${esc(l)}</p>`).join("\n")}
</div></body></html>`,
  };
}

type InviteCopy = { brand: string; subject: (workspace: string) => string; lead: (inviter: string, workspace: string) => string; role: Record<"ADMIN" | "MEMBER", string>; button: string; how: string; expires: string; ignore: string };

const INVITE_COPY: Record<Lang, InviteCopy> = {
  ckb: {
    brand: "گیتواس",
    subject: (w) => `بانگێشتنامە بۆ تیمی ${w} لە گیتواس`,
    lead: (who, w) => `${who} بانگێشتی کردوویت بۆ ئەوەی لەگەڵیدا کار بکەیت لە هەژماری «${w}» لە گیتواس.`,
    role: { ADMIN: "ڕۆڵت: بەڕێوەبەر", MEMBER: "ڕۆڵت: کارمەند (پۆست، وەڵامدانەوە و نامە)" },
    button: "قبوڵکردنی بانگێشتنامە",
    how: "بە هەژماری خۆت بچۆ ژوورەوە (گووگڵ یان کۆدی ئیمەیڵ). پێویست ناکات وشەی نهێنیی هیچ کەسێک بزانیت.",
    expires: "ئەم بەستەرە بۆ ٧ ڕۆژ کار دەکات و تەنها یەک جار.",
    ignore: "ئەگەر ئەمەت چاوەڕێ نەدەکرد، پشتگوێی بخە.",
  },
  ar: {
    brand: "Gituas",
    subject: (w) => `دعوة للانضمام إلى فريق ${w} على Gituas`,
    lead: (who, w) => `دعاك ${who} للعمل معه في حساب «${w}» على Gituas.`,
    role: { ADMIN: "دورك: مدير", MEMBER: "دورك: موظف (النشر والردود والرسائل)" },
    button: "قبول الدعوة",
    how: "سجّل الدخول بحسابك الخاص (Google أو رمز البريد). لا تحتاج إلى كلمة مرور أي شخص.",
    expires: "هذا الرابط صالح لمدة ٧ أيام ويعمل مرة واحدة فقط.",
    ignore: "إذا لم تكن تتوقع هذه الرسالة، تجاهلها.",
  },
  en: {
    brand: "Gituas",
    subject: (w) => `You are invited to the ${w} team on Gituas`,
    lead: (who, w) => `${who} invited you to work with them in the "${w}" workspace on Gituas.`,
    role: { ADMIN: "Your role: admin", MEMBER: "Your role: staff (post, reply and message)" },
    button: "Accept the invitation",
    how: "Sign in with your own account (Google or an e-mail code). You never need anyone else's password.",
    expires: "This link works for 7 days and only once.",
    ignore: "If you did not expect this, ignore this e-mail.",
  },
};

/** The e-mail that invites a person to a workspace's team. `workspace` and `inviter` are user text, so they are escaped in the HTML. The link is /join/<token>. */
export function inviteEmail(input: { workspace: string; inviter: string; role: "ADMIN" | "MEMBER"; link: string; lang: Lang }): { subject: string; text: string; html: string } {
  const { workspace, inviter, role, link, lang } = input;
  const c = INVITE_COPY[lang] ?? INVITE_COPY.en;
  const lead = c.lead(inviter, workspace);
  const dir = dirOf(lang);
  const align = dir === "rtl" ? "right" : "left";
  return {
    subject: c.subject(workspace),
    text: `${lead}

${c.role[role]}

${c.button}: ${link}

${c.how}
${c.expires}
${c.ignore}`,
    html: `<!doctype html><html lang="${lang}" dir="${dir}"><body style="margin:0;padding:24px;background:#f6f5f2;font-family:Tahoma,Arial,sans-serif;color:#1c1b19">
<div style="max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;text-align:${align}">
<p style="margin:0 0 6px;font-size:20px;font-weight:700">${c.brand}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;font-weight:700">${esc(lead)}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.7">${esc(c.role[role])}</p>
<p style="margin:0 0 20px;text-align:center"><a href="${esc(link)}" style="display:inline-block;background:#1f4fd6;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${esc(c.button)}</a></p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.7;color:#6b6760">${esc(c.how)}</p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.7;color:#6b6760">${esc(c.expires)}</p>
<p style="margin:0;font-size:13px;line-height:1.7;color:#6b6760">${esc(c.ignore)}</p>
</div></body></html>`,
  };
}
