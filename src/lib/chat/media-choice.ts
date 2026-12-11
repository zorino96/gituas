// "Which model should I make it with?": the choice the chat offers before it makes a PICTURE or an AI VIDEO (owner order, 2026-12-11).
// Everything else the chat does already uses the cheapest model that does the job (the Auto router, src/lib/ai/auto.ts); a picture or a
// video is different, because the person sees and pays for the result, so the options are shown with their prices, the cheapest first
// and marked recommended.
//
//   1. The owner named a model in the request ("with Opus", "nano banana"): the tool's `model` argument carries it, used at once.
//   2. A model was already chosen in this thread (an earlier picture / video run of the thread carries it), or the person saved one as
//      "always": used at once, no question. (For a video, the chat's own model choice counts too: it already writes the video.)
//   3. Otherwise the card is a QUESTION (Card.choice): no run yet; a tap on an option confirms the card with that model (confirm.ts),
//      which is remembered for the thread (it is part of the run's arguments) and, when ticked, for the person.
//
// A picture is billed the flat RENDER_USD.image whatever the maker, so only makers whose price per picture is at most that are offered
// (picture-models.ts). A video's price is its script writer's: the render itself is Gituas' own engine. MCP is untouched on purpose.
// Never throws: when nothing can be offered (no scan report, a plan that opens one model only, a read that fails) the tool runs as before.

import { autoStrong, autoVideo } from "@/lib/ai/auto";
import { catalogModel, resolveCatalogModel, type ModelAccess } from "@/lib/ai/catalog";
import { LIST_PRICE_PER_MTOK } from "@/lib/ai/models";
import { allowedPictureModel, pictureModelChoosable, pictureOptions } from "@/lib/ai/picture-models";
import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";

import { modelAccessOf, videoModelFor } from "./model-choice";
import { argsHashOf } from "./store";
import type { Card, CardChoice, CardLine, ToolCtx } from "./types";

export type MediaKind = "picture" | "video";

/** The video writer that is the standard chain (Claude Haiku): the `model` value that means "no catalog model". */
export const VIDEO_STANDARD = "standard";
/** What the writers of one AI video use together (script, director, strategist, picture prompts): the basis of the price shown. Approximate. */
export const VIDEO_WRITER_TOKENS = { in: 14_000, out: 5_000 } as const;
/** The most options a question offers. */
export const MAX_OPTIONS = 4;

export interface MediaOption {
  id: string;
  name: string;
  /** Estimated USD for one picture, or for one video's writers. */
  usd: number;
}

/** The tools whose runs carry a kind's model: an edit of a picture is a picture (the model chosen for one is kept for the other). */
const toolFilter = (kind: MediaKind): string | { in: string[] } => (kind === "picture" ? { in: ["make_picture", "edit_picture"] } : "make_video");
const wordsOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

// ---------------------------------------------------------------------------------------------------------------------
// The options

const writerUsd = (priceIn: number, priceOut: number): number => (VIDEO_WRITER_TOKENS.in * priceIn + VIDEO_WRITER_TOKENS.out * priceOut) / 1e6;

/** What the AI-video writers may be: DeepSeek V4.1 Flash (the Auto router's video writer), the strong model when the plan opens it, and the standard chain. Cheapest first. */
export function videoOptions(access: ModelAccess): MediaOption[] {
  const out: MediaOption[] = [];
  for (const id of [autoVideo(), autoStrong()]) {
    const ok = resolveCatalogModel(id, access);
    const m = ok ? catalogModel(ok) : null;
    if (m && !out.some((o) => o.id === m.id)) out.push({ id: m.id, name: m.label, usd: writerUsd(m.priceInUsd, m.priceOutUsd) });
  }
  out.push({ id: VIDEO_STANDARD, name: "Claude Haiku", usd: writerUsd(LIST_PRICE_PER_MTOK.haiku.in, LIST_PRICE_PER_MTOK.haiku.out) });
  return out.sort((a, b) => a.usd - b.usd).slice(0, MAX_OPTIONS);
}

/** A model the owner named (or one that was kept), when it is one of the options this workspace may use; else null. */
export function namedMedia(kind: MediaKind, raw: unknown, access?: ModelAccess, edit = false): string | null {
  const v = wordsOf(raw);
  if (!v) return null;
  if (kind === "picture") return allowedPictureModel(v, edit) ?? looseOption(v, pictureOptions({ edit }));
  if (v === VIDEO_STANDARD) return VIDEO_STANDARD;
  if (!access) return null;
  return resolveCatalogModel(v, access) ?? looseOption(v, videoOptions(access));
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** The AI often passes the words the owner used ("nano banana", "opus") instead of an exact id: the first (cheapest) offered option whose id or name contains them. */
function looseOption(v: string, options: readonly { id: string; name: string }[]): string | null {
  const n = norm(v);
  if (n.length < 4) return null;
  const hit = options.find((o) => norm(o.id) === n || norm(o.name) === n) ?? options.find((o) => norm(o.id).includes(n) || norm(o.name).includes(n));
  return hit?.id ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// What was chosen before: this thread's runs, and the person's "always"

/** The model of the newest picture / video run of this thread that carries one (a tap, or a model the owner named), or null. */
async function threadMedia(ctx: Pick<ToolCtx, "tenantId" | "threadId">, kind: MediaKind, access?: ModelAccess, edit = false): Promise<string | null> {
  const rows = await db.chatRun.findMany({
    where: { threadId: ctx.threadId, tenantId: ctx.tenantId, tool: toolFilter(kind), status: { in: ["RUNNING", "DONE", "FAILED"] } },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { args: true },
  });
  for (const r of rows) {
    const ok = namedMedia(kind, (r.args as { model?: unknown } | null)?.model, access, edit);
    if (ok) return ok;
  }
  return null;
}

/** The question of this very job that still waits for its tap (same thread, tool and arguments), or null: the chat never asks the same question twice. Never throws. */
export async function waitingQuestion(ctx: Pick<ToolCtx, "tenantId" | "threadId">, tool: string, args: unknown): Promise<string | null> {
  try {
    const row = await db.chatRun.findFirst({
      where: { threadId: ctx.threadId, tenantId: ctx.tenantId, tool, argsHash: argsHashOf(args), status: "PROPOSED", expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return row?.id ?? null;
  } catch {
    return null;
  }
}

const alwaysKey = (who: { tenantId: string; userId: string }): string => `pref:media:${who.tenantId}:${who.userId}`;

/** The model this person saved as "always" for pictures or videos in this workspace (the generic key-value table the model overlay lives in: no schema of its own). */
export async function alwaysMedia(who: { tenantId: string; userId: string }, kind: MediaKind): Promise<string | null> {
  const row = await db.modelOverlay.findUnique({ where: { key: alwaysKey(who) }, select: { data: true } });
  const v = (row?.data as Record<string, unknown> | null)?.[kind];
  return typeof v === "string" && v ? v : null;
}

/** Saves "always use this" for this person. Never throws. */
export async function saveAlwaysMedia(who: { tenantId: string; userId: string }, kind: MediaKind, id: string): Promise<void> {
  try {
    const key = alwaysKey(who);
    const row = await db.modelOverlay.findUnique({ where: { key }, select: { data: true } });
    const data = { ...((row?.data as Record<string, unknown> | null) ?? {}), [kind]: id } as object;
    await db.modelOverlay.upsert({ where: { key }, create: { key, kind: "pref", data }, update: { data } });
  } catch {
    /* the tap itself still works for this thread */
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The words (the chat's language)

const T = {
  question: {
    picture: { ckb: "وێنەکە بە کام مۆدێل دروست بکەم؟", ar: "بأي نموذج أصنع الصورة؟", en: "Which model should I make the picture with?" },
    video: { ckb: "ڤیدیۆکە بە کام مۆدێل دروست بکەم؟", ar: "بأي نموذج أصنع الفيديو؟", en: "Which model should I make the video with?" },
  },
  badge: { ckb: "پێشنیارکراو", ar: "موصى به", en: "Recommended" },
  always: { ckb: "هەمیشە ئەو مۆدێلە بەکاربهێنە کە هەڵیدەبژێرم", ar: "استخدم دائماً النموذج الذي أختاره", en: "Always use the model I pick" },
  model: { ckb: "مۆدێل", ar: "النموذج", en: "Model" },
} as const;

/** "about $0.039 per picture" in the chat's language. */
export function priceText(kind: MediaKind, usd: number, lang: Lang): string {
  const n = usd < 0.1 ? usd.toFixed(3) : usd.toFixed(2);
  if (kind === "picture") return lang === "ckb" ? `نزیکەی $${n} بۆ هەر وێنەیەک` : lang === "ar" ? `حوالي $${n} للصورة` : `about $${n} per picture`;
  return lang === "ckb" ? `نزیکەی $${n} بۆ هەر ڤیدیۆیەک (نووسینی سکریپت)` : lang === "ar" ? `حوالي $${n} للفيديو (كتابة السيناريو)` : `about $${n} per video (script writing)`;
}

/** The question as a card: the cheapest option first and marked recommended. Pure. */
export function choiceOf(kind: MediaKind, options: readonly MediaOption[], lang: Lang): CardChoice {
  const sorted = [...options].sort((a, b) => a.usd - b.usd).slice(0, MAX_OPTIONS);
  return {
    kind,
    question: T.question[kind][lang],
    options: sorted.map((o, i) => ({ id: o.id, label: o.name, price: priceText(kind, o.usd, lang), recommended: i === 0, ...(i === 0 ? { badge: T.badge[lang] } : {}) })),
    always: T.always[lang],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The decision

export type MediaDecision =
  /** Make it with this model (named, remembered for the thread, or saved as "always"): no question. */
  | { kind: "use"; model: string }
  /** The chat's own model choice already decides (a video): no question, nothing to pin. */
  | { kind: "keep" }
  /** Ask which model: the card is a question, nothing is made yet. */
  | { kind: "ask"; options: MediaOption[] }
  /** Nothing to choose between (or nothing can be read): run exactly as before. */
  | { kind: "default" };

/** Which of the rules above applies to this request. Never throws. */
export async function decideMedia(ctx: Pick<ToolCtx, "tenantId" | "userId" | "threadId">, kind: MediaKind, named: unknown, edit = false): Promise<MediaDecision> {
  try {
    if (kind === "picture") {
      if (!pictureModelChoosable()) return { kind: "default" };
      // An edit only offers makers that read a picture in; a model kept from an earlier make that cannot is passed over.
      const first = namedMedia("picture", named, undefined, edit) ?? (await threadMedia(ctx, "picture", undefined, edit)) ?? namedMedia("picture", await alwaysMedia(ctx, "picture"), undefined, edit);
      if (first) return { kind: "use", model: first };
      const options = pictureOptions({ edit });
      return options.length >= 2 ? { kind: "ask", options: options.map((o) => ({ id: o.id, name: o.name, usd: o.usd })) } : { kind: "default" };
    }
    const access = await modelAccessOf(ctx.tenantId);
    const first = namedMedia("video", named, access) ?? (await threadMedia(ctx, "video", access)) ?? namedMedia("video", await alwaysMedia(ctx, "video"), access);
    if (first) return { kind: "use", model: first };
    // A model the person set for the chat (this thread's, theirs or the workspace's, Auto included) already writes the videos.
    if (await videoModelFor({ tenantId: ctx.tenantId, userId: ctx.userId, threadId: ctx.threadId })) return { kind: "keep" };
    const options = videoOptions(access);
    return options.length >= 2 ? { kind: "ask", options } : { kind: "default" };
  } catch {
    return { kind: "default" };
  }
}

const nameOf = (kind: MediaKind, id: string): string => {
  if (kind === "picture") return pictureOptions().find((o) => o.id === id)?.name ?? id;
  return id === VIDEO_STANDARD ? "Claude Haiku" : (catalogModel(id)?.label ?? id);
};

/**
 * The card of make_picture / make_video with the model rule applied: the model that will be used as a line (and pinned, so Confirm acts on
 * it), or the question. A `model` argument that is not one of the offered ones is cleared (pinned to ""), never kept.
 */
export async function withMediaModel(ctx: ToolCtx, kind: MediaKind, args: { model?: unknown }, card: Card, lang: Lang, opts?: { edit?: boolean }): Promise<Card> {
  const d = await decideMedia(ctx, kind, args.model, opts?.edit === true);
  const had = wordsOf(args.model) !== "";
  if (d.kind === "use") {
    const line: CardLine = { label: T.model[lang], value: nameOf(kind, d.model) };
    return { ...card, lines: [...card.lines, line], pin: { ...card.pin, model: d.model } };
  }
  const cleared = had ? { pin: { ...card.pin, model: "" } } : {};
  if (d.kind === "ask") return { ...card, ...cleared, choice: choiceOf(kind, d.options, lang) };
  return had ? { ...card, ...cleared } : card;
}

/** The model a make_video run gives its writers: the one chosen (a catalog id), nothing for the standard chain, else undefined (the chat's own choice decides). */
export function videoModelArg(raw: unknown): { chosen: true; model: string | undefined } | { chosen: false } {
  const v = wordsOf(raw);
  if (!v) return { chosen: false };
  return { chosen: true, model: v === VIDEO_STANDARD ? undefined : v };
}
