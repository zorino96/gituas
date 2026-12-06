// Template changes Meta reports by webhook (G-26): review status (APPROVED, REJECTED, PAUSED, DISABLED...), quality rating and category.
// Each one is written to the audit log (no new table), and the WhatsApp screen reads the newest per template to show the reason a
// template was rejected and its quality. The status itself is read live from Meta every time the screen opens, so a missed webhook
// never leaves a wrong status behind. Subscribe the Gituas Chat app to the fields message_template_status_update,
// message_template_quality_update and template_category_update (Meta dashboard > WhatsApp > Configuration).

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import type { WaEvent } from "@/lib/whatsapp/webhook";

type TemplateEvent = Extract<WaEvent, { kind: "template" }>;

const ACTION: Record<TemplateEvent["field"], string> = {
  status: "whatsapp.template_status",
  quality: "whatsapp.template_quality",
  category: "whatsapp.template_category",
};
const ACTIONS = Object.values(ACTION);
const SINCE = 90 * 86_400_000;

/** Meta writes the language as en_US in the template list and en-US in some webhooks: one spelling for matching. */
export const langKey = (language: string): string => language.replace(/-/g, "_").toLowerCase();
export const templateKey = (name: string, language: string): string => `${name}|${langKey(language)}`;

/** Keep one template change. Meta redelivers; a repeated line is harmless (the screen reads the newest). */
export async function recordTemplateEvent(tenantId: string, ev: TemplateEvent): Promise<void> {
  const metadata: Prisma.InputJsonObject = {
    name: ev.name,
    language: ev.language,
    templateId: ev.templateId,
    value: ev.value,
    previous: ev.previous,
    reason: ev.reason,
  };
  await db.auditLog.create({
    data: { tenantId, actor: "SYSTEM", action: ACTION[ev.field], reasoning: `WhatsApp template ${ev.name}: ${ev.field} ${ev.value ?? "changed"}.`, metadata },
  });
}

export interface TemplateNews {
  /** Newest review status reported by Meta, with the reason when it was rejected or paused. */
  status?: { value: string; reason: string | null; at: string };
  quality?: { value: string; previous: string | null; at: string };
  category?: { value: string; previous: string | null; at: string };
}

/** The newest change of each kind for every template of this workspace (last 90 days). Keyed by templateKey(name, language). */
export async function templateNews(tenantId: string, now = Date.now()): Promise<Record<string, TemplateNews>> {
  const rows = await db.auditLog.findMany({
    where: { tenantId, action: { in: ACTIONS }, createdAt: { gt: new Date(now - SINCE) } },
    orderBy: { createdAt: "desc" },
    take: 400,
    select: { action: true, metadata: true, createdAt: true },
  });
  const out: Record<string, TemplateNews> = {};
  for (const r of rows) {
    const m = (r.metadata ?? {}) as { name?: string; language?: string; value?: string | null; previous?: string | null; reason?: string | null };
    if (!m.name || !m.language || !m.value) continue;
    const slot = (out[templateKey(m.name, m.language)] ??= {});
    const at = r.createdAt.toISOString();
    if (r.action === ACTION.status && !slot.status) slot.status = { value: m.value, reason: m.reason ?? null, at };
    else if (r.action === ACTION.quality && !slot.quality) slot.quality = { value: m.value, previous: m.previous ?? null, at };
    else if (r.action === ACTION.category && !slot.category) slot.category = { value: m.value, previous: m.previous ?? null, at };
  }
  return out;
}
