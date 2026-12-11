// Tells the platform owner what a "Newest and best" run did. There is no dedicated owner-alert mechanism in the app, so three existing
// channels are used, all best-effort (a failure here never changes what the run did):
//   1. the owner's own chat: a thread "نوێترین و گونجاوترین" in the oldest tenant's workspace, a message per run, plus a web push
//   2. an e-mail (Resend) to PLATFORM_OWNER_EMAIL, else the e-mail of the oldest workspace's owner
//   3. AuditLog rows (written by run.ts) with the same facts
// The owner of the platform is the OLDEST tenant, the same convention as src/lib/ops-log.ts. The text is Sorani (the owner's language)
// or English when the owner's workspace uses English; model ids stay as they are.

import { db } from "@/lib/db";
import { appendMessage, createThread } from "@/lib/chat/store";
import { sendEmail } from "@/lib/mailer";
import type { Lang } from "@/lib/i18n/lang";
import { notifyTurn } from "@/lib/push/notify";

import type { RunReport } from "./store";

export const THREAD_TITLE = "نوێترین و گونجاوترین";

const usd = (n: number): string => (n >= 0.01 ? n.toFixed(3) : n.toFixed(5));

/** The report as plain text (Sorani or English). Pure, so a test can read it. */
export function reportText(r: RunReport, lang: Lang, approveHow = "POST /api/cron/newest-best {\"approve\":\"<id>\"}"): string {
  const en = lang === "en" || lang === "ar";
  const L: string[] = [];
  L.push(en ? `Newest and best: ${r.at.slice(0, 10)}${r.dry ? " (dry run, nothing changed)" : ""}` : `نوێترین و گونجاوترین: ${r.at.slice(0, 10)}${r.dry ? " (تاقیکردنەوە، هیچ نەگۆڕدرا)" : ""}`);
  L.push(en ? `OpenRouter lists ${r.fetched} models.` : `ئۆپن‌ڕاوتەر ${r.fetched} مۆدێلی هەیە.`);
  L.push("");
  L.push(en ? `APPLIED (${r.applied.length})` : `جێبەجێکرا (${r.applied.length})`);
  if (!r.applied.length) L.push(en ? "- nothing: no safe upgrade found." : "- هیچ: هیچ نوێکردنەوەیەکی دڵنیا نەبوو.");
  for (const c of r.applied) L.push(`- ${c.detail}`);
  L.push("");
  L.push(en ? `PROPOSED, waiting for your OK (${r.proposals.length})` : `پێشنیار، چاوەڕێی ڕەزامەندیتە (${r.proposals.length})`);
  if (!r.proposals.length) L.push(en ? "- nothing new." : "- هیچ نوێ نییە.");
  for (const p of r.proposals) L.push(`- [${p.slot}] ${p.modelId}: ${p.note}  (id: ${p.id})`);
  if (r.proposals.length) L.push(en ? `Approve one: ${approveHow}` : `بۆ پەسەندکردن: ${approveHow}`);
  L.push("");
  L.push(en ? "CHEAPEST PICTURE MAKERS" : "هەرزانترین مۆدێلی وێنە");
  for (const o of r.pictures) L.push(`- ${o.id}: ~${usd(o.usd)} USD / ${en ? "picture" : "وێنە"}`);
  if (!r.pictures.length) L.push("-");
  L.push(en ? "CHEAPEST VIDEO MAKERS (report only)" : "هەرزانترین مۆدێلی ڤیدیۆ (تەنها ڕاپۆرت)");
  for (const o of r.videos) L.push(`- ${o.id}: ${usd(o.usd)} USD / ${o.unit === "request" ? (en ? "request" : "داواکاری") : en ? "M tokens" : "ملیۆن تۆکن"}`);
  if (!r.videos.length) L.push("-");
  if (r.skipped.length) {
    L.push("");
    L.push(`${en ? "Skipped" : "پەڕێنرا"}: ${r.skipped.slice(0, 8).join("; ")}`);
  }
  return L.join("\n");
}

async function ownerWho(): Promise<{ tenantId: string; userId: string; email: string | null; lang: Lang } | null> {
  const tenant = await db.tenant.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!tenant) return null;
  const m = await db.membership.findFirst({ where: { tenantId: tenant.id, role: "OWNER" }, orderBy: { createdAt: "asc" }, select: { userId: true, user: { select: { email: true } } } });
  if (!m) return null;
  const ui = await db.tenantUiLang.findUnique({ where: { tenantId: tenant.id }, select: { lang: true } }).catch(() => null);
  const lang: Lang = ui?.lang === "en" || ui?.lang === "ar" ? ui.lang : "ckb";
  return { tenantId: tenant.id, userId: m.userId, email: m.user.email, lang };
}

/** Chat message + push + e-mail. Returns which channels went through (for the run report and the tests). Never throws. */
export async function notifyOwner(r: RunReport): Promise<{ chat: boolean; push: boolean; email: boolean }> {
  const sent = { chat: false, push: false, email: false };
  try {
    const who = await ownerWho();
    if (!who) return sent;
    const text = reportText(r, who.lang);
    try {
      const existing = await db.chatThread.findFirst({ where: { tenantId: who.tenantId, userId: who.userId, title: THREAD_TITLE }, select: { id: true, title: true } });
      const thread = existing ?? (await createThread({ tenantId: who.tenantId, userId: who.userId, kind: "shop", title: THREAD_TITLE }));
      await appendMessage(thread.id, { role: "assistant", content: text, meta: { source: "newest-best" } });
      sent.chat = true;
      sent.push = await notifyTurn({ userId: who.userId, tenantId: who.tenantId, lang: who.lang }, { id: thread.id, title: THREAD_TITLE }, "done");
    } catch {
      /* the chat copy is one of three channels */
    }
    try {
      const to = process.env.PLATFORM_OWNER_EMAIL?.trim() || who.email;
      if (to) {
        const html = `<pre style="font-family:inherit;white-space:pre-wrap">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`;
        sent.email = (await sendEmail({ to, subject: `${THREAD_TITLE}: ${r.applied.length} / ${r.proposals.length}`, text, html })).ok;
      }
    } catch {
      /* ignore */
    }
  } catch {
    /* ignore */
  }
  return sent;
}
