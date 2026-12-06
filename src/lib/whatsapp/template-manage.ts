// Rich message templates (G-26): create, edit and delete a template of the shop's own WhatsApp account, with variables and their
// examples, a header (text, picture, video or file), a footer and buttons. The WhatsApp screen, the chat assistant and (later) MCP call
// these cores, so the rules are the same everywhere:
//  - the number must be connected (the WABA and its token are the shop's own);
//  - the components are checked by buildRichComponents BEFORE Meta is asked (limits, examples for every variable, button rules);
//  - the sample picture, video or file must be one on this workspace's storage; type and size are read from the stored file;
//  - Meta allows 100 new templates an hour (we count our own audit lines first and also read Meta's refusal), and one edit a day for an
//    approved template (10 in 30 days);
//  - nothing here sends a message to anyone: a template only goes out through sendWaTemplateMessage (opt-in, STOP, approval checks).

import { db } from "@/lib/db";
import { ownedPathname } from "@/lib/shop/dm-media-send";
import { head } from "@/lib/storage";
import {
  createTemplate,
  deleteTemplate,
  editTemplate,
  listTemplates,
  TEMPLATE_CATEGORIES,
  TEMPLATE_LANGUAGES,
  templateName,
  uploadTemplateSample,
  type TemplateCategory,
} from "@/lib/whatsapp/cloud";
import { buildRichComponents, type RichInput, type RichReason } from "@/lib/whatsapp/template-create-rules";
import { connected } from "@/lib/whatsapp/template-send";

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** Meta's limit: 100 new templates per WhatsApp Business Account per hour. */
export const CREATE_PER_HOUR = 100;
const MB = 1024 * 1024;
export const EDITABLE = ["APPROVED", "REJECTED", "PAUSED"] as const;

export type TemplateManageReason =
  | RichReason
  | "not_connected"
  | "bad_name"
  | "bad_language"
  | "bad_category"
  | "media_bad"
  | "media_failed"
  | "hourly_limit"
  | "list_failed"
  | "not_found"
  | "not_editable"
  | "edit_too_soon"
  | "format_changed"
  | "not_deletable"
  | "failed";

export type TemplateManageResult<T = object> = ({ ok: true } & T) | { ok: false; reason: TemplateManageReason; detail?: string; error?: string };

const SAMPLE: Record<"IMAGE" | "VIDEO" | "DOCUMENT", { types: string[]; maxMb: number }> = {
  IMAGE: { types: ["image/jpeg", "image/png"], maxMb: 5 },
  VIDEO: { types: ["video/mp4"], maxMb: 16 },
  DOCUMENT: { types: ["application/pdf"], maxMb: 5 },
};

/** Is this stored file a sample Meta takes for this header kind? Pure, so it is tested without storage. */
export function checkSample(format: keyof typeof SAMPLE, contentType: string, size: number): boolean {
  const rule = SAMPLE[format];
  const type = contentType.split(";")[0].trim().toLowerCase();
  return rule.types.includes(type) && Number.isFinite(size) && size > 0 && size <= rule.maxMb * MB;
}

async function sampleHandle(tenantId: string, token: string, format: keyof typeof SAMPLE, url: string): Promise<{ ok: true; handle: string } | { ok: false; reason: "media_bad" | "media_failed"; error?: string }> {
  const pathname = ownedPathname(tenantId, url);
  if (!pathname) return { ok: false, reason: "media_bad" };
  let stored: { contentType: string; size: number };
  try {
    stored = await head(pathname);
  } catch {
    return { ok: false, reason: "media_bad" };
  }
  if (!checkSample(format, stored.contentType, stored.size)) return { ok: false, reason: "media_bad" };
  let bytes: ArrayBuffer;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return { ok: false, reason: "media_failed", error: `status ${res.status}` };
    bytes = await res.arrayBuffer();
  } catch (e) {
    return { ok: false, reason: "media_failed", error: e instanceof Error ? e.message : "download failed" };
  }
  const mime = stored.contentType.split(";")[0].trim().toLowerCase();
  const up = await uploadTemplateSample(token, { bytes, mime, name: pathname.split("/").pop() ?? "sample" });
  return up.ok ? { ok: true, handle: up.handle } : { ok: false, reason: "media_failed", error: up.error };
}

async function audit(tenantId: string, action: string, reasoning: string, metadata: Record<string, string | number | boolean>) {
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata } });
}

/** Build the components (uploading the sample for a media header first). */
async function componentsFor(tenantId: string, token: string, input: RichInput) {
  let handle: string | null = null;
  if (input.header === "IMAGE" || input.header === "VIDEO" || input.header === "DOCUMENT") {
    if (!input.headerMediaUrl.trim()) return { ok: false as const, reason: "header_media_missing" as const };
    const s = await sampleHandle(tenantId, token, input.header, input.headerMediaUrl.trim());
    if (!s.ok) return { ok: false as const, reason: s.reason, error: s.error };
    handle = s.handle;
  }
  const built = buildRichComponents(input, handle);
  return built.ok ? built : { ok: false as const, reason: built.reason, detail: built.detail };
}

export interface CreateRichRequest {
  tenantId: string;
  name: string;
  language: string;
  category: string;
  input: RichInput;
  now?: number;
}

/** Submit a new template to Meta for review. Nothing is sent to any buyer. */
export async function createRichTemplate(req: CreateRichRequest): Promise<TemplateManageResult<{ id: string; status: string }>> {
  const name = templateName(req.name);
  if (!name) return { ok: false, reason: "bad_name" };
  if (!(TEMPLATE_LANGUAGES as readonly string[]).includes(req.language)) return { ok: false, reason: "bad_language" };
  if (!(TEMPLATE_CATEGORIES as readonly string[]).includes(req.category)) return { ok: false, reason: "bad_category" };
  const c = await connected(req.tenantId);
  if (!c) return { ok: false, reason: "not_connected" };

  const now = req.now ?? Date.now();
  const recent = await db.auditLog.count({ where: { tenantId: req.tenantId, action: "app.whatsapp_template_create", createdAt: { gt: new Date(now - HOUR) } } });
  if (recent >= CREATE_PER_HOUR) return { ok: false, reason: "hourly_limit" };

  const built = await componentsFor(req.tenantId, c.acc.token, req.input);
  if (!built.ok) return { ok: false, reason: built.reason, ...("detail" in built && built.detail ? { detail: built.detail } : {}), ...("error" in built && built.error ? { error: built.error } : {}) };

  const r = await createTemplate(c.wabaId, c.acc.token, { name, language: req.language, category: req.category as TemplateCategory, components: built.components, parameterFormat: built.parameterFormat });
  if (!r.ok) return r.rate ? { ok: false, reason: "hourly_limit", error: r.error } : { ok: false, reason: "failed", error: r.error };
  await audit(req.tenantId, "app.whatsapp_template_create", `Submitted the WhatsApp template ${name}.`, { name, language: req.language, category: req.category, variables: built.vars.length, header: req.input.header, buttons: req.input.buttons.length });
  return { ok: true, id: r.id, status: r.status };
}

export interface EditRichRequest {
  tenantId: string;
  templateId: string;
  input: RichInput;
  now?: number;
}

/** Replace the components of one template and send it for review again. Only APPROVED, REJECTED or PAUSED templates; the category stays. */
export async function editRichTemplate(req: EditRichRequest): Promise<TemplateManageResult> {
  const c = await connected(req.tenantId);
  if (!c) return { ok: false, reason: "not_connected" };
  const listed = await listTemplates(c.wabaId, c.acc.token);
  if (!listed.ok) return { ok: false, reason: "list_failed", error: listed.error };
  const tpl = listed.templates.find((t) => t.id === req.templateId);
  if (!tpl) return { ok: false, reason: "not_found" };
  if (!(EDITABLE as readonly string[]).includes(tpl.status)) return { ok: false, reason: "not_editable" };

  const now = req.now ?? Date.now();
  if (tpl.status === "APPROVED") {
    const lastEdit = await db.auditLog.count({
      where: { tenantId: req.tenantId, action: "app.whatsapp_template_edit", createdAt: { gt: new Date(now - DAY) }, metadata: { path: ["templateId"], equals: tpl.id } },
    });
    if (lastEdit > 0) return { ok: false, reason: "edit_too_soon" };
  }

  const built = await componentsFor(req.tenantId, c.acc.token, req.input);
  if (!built.ok) return { ok: false, reason: built.reason, ...("detail" in built && built.detail ? { detail: built.detail } : {}), ...("error" in built && built.error ? { error: built.error } : {}) };
  // How variables are written (numbers or names) is fixed when the template is made.
  if ((built.parameterFormat === "NAMED") !== tpl.named && built.vars.length > 0) return { ok: false, reason: "format_changed" };

  const r = await editTemplate(tpl.id, c.acc.token, built.components);
  if (!r.ok) return { ok: false, reason: "failed", error: r.error };
  await audit(req.tenantId, "app.whatsapp_template_edit", `Edited the WhatsApp template ${tpl.name}.`, { templateId: tpl.id, name: tpl.name, language: tpl.language });
  return { ok: true };
}

/** Delete one template (one language). A DISABLED one cannot be deleted; an approved name cannot be used again for 30 days (Meta). */
export async function deleteWaTemplate(req: { tenantId: string; templateId: string }): Promise<TemplateManageResult<{ name: string }>> {
  const c = await connected(req.tenantId);
  if (!c) return { ok: false, reason: "not_connected" };
  const listed = await listTemplates(c.wabaId, c.acc.token);
  if (!listed.ok) return { ok: false, reason: "list_failed", error: listed.error };
  const tpl = listed.templates.find((t) => t.id === req.templateId);
  if (!tpl) return { ok: false, reason: "not_found" };
  if (tpl.status === "DISABLED") return { ok: false, reason: "not_deletable" };
  const r = await deleteTemplate(c.wabaId, c.acc.token, tpl.name, tpl.id);
  if (!r.ok) return { ok: false, reason: "failed", error: r.error };
  await audit(req.tenantId, "app.whatsapp_template_delete", `Deleted the WhatsApp template ${tpl.name}.`, { templateId: tpl.id, name: tpl.name, language: tpl.language });
  return { ok: true, name: tpl.name };
}
