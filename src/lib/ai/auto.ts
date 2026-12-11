// The "Auto" model choice of the chat picker: per turn (or per task, for the AI-video writers) the cheapest catalog model that does the
// job well, from what the workspace's plan or credit allows. Pure and deterministic: rules on the task kind or tool and on the person's
// words (length, keywords), never an extra model call. The result is a plain catalog id (or null = the default chain, Claude Haiku), so
// the turn is metered exactly like any other chosen catalog model (billedCostUsd, the plan gate resolveCatalogModel).
//
//   cheap tier:  ordinary chat replies, comment and DM replies, captions. DeepSeek V4 Flash (a vision model when the turn carries
//                pictures or files); a Sorani turn stays on the standard Haiku, which writes Sorani better than a flash model.
//   strong tier: long plans, strategy, video scripts, multi-step tool use, long Sorani writing. Claude Opus 5.5 when the plan opens it
//                (the catalog's own rule, MAX), else the cheap side: the standard Haiku (a vision model when files are carried).
//
// Pictures are not routed here: they already go to Gemini Nano Banana through OpenRouter (image.ts).

import { acceptsModality, catalogModel, resolveCatalogModel, type Modality, type ModelAccess } from "./catalog";
import { overlayRoles } from "./overlay-state";

/** The value kept in a thread's, a person's or a workspace's model choice when Auto is picked. Never a catalog id. */
export const AUTO_MODEL = "auto";
export const isAutoModel = (id: string | null | undefined): boolean => id === AUTO_MODEL;

export type AutoTier = "cheap" | "strong";
/** What the work is when the caller knows it. "chat" = a typed turn, classified by its words. */
export type AutoKind = "chat" | "reply" | "caption" | "video" | "strategy" | "plan";

export interface AutoTask {
  kind?: AutoKind;
  /** The tool the work is for (a tool of the chat registry); a known one decides the tier by itself. */
  tool?: string;
  /** The person's words of this turn. */
  text?: string;
  /** Tool steps already taken in this turn (3 or more = multi-step work). */
  toolSteps?: number;
  /** What the work must be able to read (pictures, PDFs, video). */
  needs?: readonly Modality[];
  /** The language of the chat. */
  lang?: "ckb" | "ar" | "en";
}

/** The strong tier, and the cheap model that reads text only, from the catalog. */
export const AUTO_STRONG = "anthropic/claude-opus-5.5";
/** The cheap models in the order they are tried: the first that is allowed and reads everything the work needs. */
export const AUTO_CHEAP = ["deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4-flash", "qwen/qwen3.7-flash", "google/gemini-2.5-flash-lite"] as const;
/** The model that writes AI videos under Auto. */
export const AUTO_VIDEO = "deepseek/deepseek-v4.1-flash";
/**
 * The roles as they are NOW: the "Newest and best" job (newest-best/) may have moved them to a newer version of the same model
 * family (overlay-state.ts). Each falls back to the constants above, which stay the reviewed defaults; a role id that is not in the
 * active catalog is ignored, so a broken overlay can never leave the router without a model. Synchronous.
 */
export function autoStrong(): string {
  const id = overlayRoles().strong;
  return id && catalogModel(id) ? id : AUTO_STRONG;
}
/** The cheap models in the order they are tried: the overlay's first, then the static list (older ids stay as fallbacks). */
export function autoCheap(): readonly string[] {
  const extra = (overlayRoles().cheap ?? []).filter((id) => catalogModel(id));
  return extra.length ? [...extra, ...AUTO_CHEAP.filter((id) => !extra.includes(id))] : AUTO_CHEAP;
}
export function autoVideo(): string {
  const id = overlayRoles().video;
  return id && catalogModel(id) ? id : AUTO_VIDEO;
}
/** A turn with this many tool steps behind it is multi-step work. */
export const AUTO_MULTI_STEP = 3;
/** A message this long is a brief (a plan, a long text to write). */
export const AUTO_LONG_CHARS = 700;
/** Sorani writing of this length is long writing. */
export const AUTO_LONG_SORANI_CHARS = 400;

const KIND_TIER: Record<AutoKind, AutoTier | null> = { chat: null, reply: "cheap", caption: "cheap", video: "strong", strategy: "strong", plan: "strong" };

/** Tools whose work is decided by the tool alone. */
const TOOL_TIER: Record<string, AutoTier> = {
  make_video: "strong",
  edit_picture: "cheap",
  reply_to_comment: "cheap",
  reply_to_comments: "cheap",
  private_reply: "cheap",
  reply_to_instagram_mention: "cheap",
  send_message: "cheap",
};

// Words that say "this is hard work". English at word boundaries; Sorani and Arabic as plain pieces (their words carry prefixes).
const HARD_EN = /\b(plan|plans|planning|strategy|strategies|strategic|roadmap|campaign|campaigns|script|scripts|storyboard|screenplay|audit|analy[sz]e|analysis|content calendar|step by step|in depth|in-depth|business plan|growth plan|brainstorm)\b/i;
const HARD_AR = ["خطة", "خطط", "استراتيجية", "إستراتيجية", "حملة", "حملات", "سيناريو", "نص الفيديو", "سكريبت", "تحليل", "حلل", "جدول المحتوى", "خطوة بخطوة", "خطة نمو"];
const HARD_CKB = ["پلان", "پلانی", "ستراتیژی", "ستراتیجی", "ستراتيجي", "کەمپەین", "سکریپت", "سیناریۆ", "سيناريو", "شیکار", "شی بکەرەوە", "بەرنامەی ناوەڕۆک", "هەنگاو بە هەنگاو", "پلانی گەشە"];
/** Asking for a long piece of writing. */
const WRITE_EN = /\b(write|draft|compose)\b.*\b(article|story|essay|blog|report|speech|letter)\b/i;
const WRITE_AR = ["اكتب مقال", "اكتب قصة", "اكتب تقرير", "اكتب خطاب", "مقال", "قصة طويلة"];
const WRITE_CKB = ["وتار", "چیرۆک", "ڕاپۆرت", "ووتار", "نامە بنووسە"];

/** Letters only Sorani uses (ێ ۆ ە ڵ ڕ ڤ): a text with one of them is Sorani, not Arabic or Persian. */
const SORANI_LETTERS = /[ێۆەڵڕڤ]/;
export const isSorani = (text: string | undefined): boolean => !!text && SORANI_LETTERS.test(text);

const has = (text: string, pieces: readonly string[]): boolean => pieces.some((p) => text.includes(p));

/** The tier of a piece of work, with the rule that decided it (for the log and the tests). Pure. */
export function autoTierOf(task: AutoTask): { tier: AutoTier; why: string } {
  const byTool = task.tool ? TOOL_TIER[task.tool] : undefined;
  if (byTool) return { tier: byTool, why: `tool:${task.tool}` };
  const byKind = task.kind ? KIND_TIER[task.kind] : null;
  if (byKind) return { tier: byKind, why: `kind:${task.kind}` };
  if ((task.toolSteps ?? 0) >= AUTO_MULTI_STEP) return { tier: "strong", why: "multi-step" };
  const text = (task.text ?? "").trim();
  if (text.length >= AUTO_LONG_CHARS) return { tier: "strong", why: "long-brief" };
  if (HARD_EN.test(text) || has(text, HARD_AR) || has(text, HARD_CKB)) return { tier: "strong", why: "hard-words" };
  const sorani = task.lang === "ckb" || isSorani(text);
  const writes = WRITE_EN.test(text) || has(text, WRITE_AR) || has(text, WRITE_CKB);
  if (sorani && text.length >= AUTO_LONG_SORANI_CHARS) return { tier: "strong", why: "long-sorani" };
  if (writes && text.length >= 120) return { tier: "strong", why: "long-writing" };
  return { tier: "cheap", why: "ordinary" };
}

const reads = (id: string, needs: readonly Modality[]): boolean => needs.every((m) => m === "text" || acceptsModality(id, m));

/**
 * The cheap side. `quality`: the work is hard and only fell back here (no strong model for this plan), so a flash model is not
 * chosen for text alone: the standard Haiku (null) writes it. Otherwise DeepSeek Flash, or the first vision model that reads what
 * the work carries. A Sorani turn stays on the standard Haiku unless a file needs a model that reads it. null = the default chain.
 */
function cheapModel(task: AutoTask, access: ModelAccess, quality: boolean): string | null {
  const needs = (task.needs ?? []).filter((m) => m !== "text");
  const sorani = task.lang === "ckb" || isSorani(task.text);
  if (!needs.length && (quality || sorani)) return null;
  for (const id of autoCheap()) {
    if (!reads(id, needs)) continue;
    const ok = resolveCatalogModel(id, access);
    if (ok) return ok;
  }
  return null;
}

/**
 * The model for this piece of work: a catalog id the workspace may use, or null for the default chain (Claude Haiku). Strong work gets
 * Claude Opus 5.5 only when the plan opens it (resolveCatalogModel, the same gate as an explicit pick) and it reads what the work
 * carries; otherwise it falls to the cheap side. Pure.
 */
export function autoModelFor(task: AutoTask, access: ModelAccess): string | null {
  // AI videos: DeepSeek V4.1 Flash writes them as well as Opus at a fraction of the cost (owner, 2026-12-11), in every language;
  // a reply that fails (or a Sorani script that fails its checks) still falls through to the usual video order.
  if (task.kind === "video" || task.tool === "make_video") {
    const needs = (task.needs ?? []).filter((m) => m !== "text");
    const video = reads(autoVideo(), needs) ? resolveCatalogModel(autoVideo(), access) : null;
    if (video) return video;
  }
  const { tier } = autoTierOf(task);
  if (tier === "strong") {
    const needs = (task.needs ?? []).filter((m) => m !== "text");
    const strong = resolveCatalogModel(autoStrong(), access);
    if (strong && reads(strong, needs)) return strong;
    return cheapModel(task, access, true);
  }
  return cheapModel(task, access, false);
}

/** The strong model a cheap turn may move up to when it turns into multi-step work, or null (none allowed, or the turn is already on it). Pure. */
export function autoEscalationFor(model: string | null | undefined, task: AutoTask, access: ModelAccess): string | undefined {
  const strong = resolveCatalogModel(autoStrong(), access);
  if (!strong || model === strong) return undefined;
  const needs = (task.needs ?? []).filter((m) => m !== "text");
  return reads(strong, needs) && catalogModel(strong) ? strong : undefined;
}
