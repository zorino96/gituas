"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramSendWords } from "@/lib/i18n/telegram-send";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { sendOwnerButtons, sendOwnerLocation, sendOwnerMedia, type OwnerButtons, type OwnerMediaKind, type OwnerSendReason, type OwnerSendResult } from "@/lib/telegram/owner-send";
import { TG_CAPTION_MAX, TG_TEXT_MAX } from "@/lib/telegram/rules";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type TgMediaSendResult = { ok: true } | { ok: false; error: string; code?: "blocked" };
export type TgMediaInput = { kind: OwnerMediaKind; url: string; caption?: string; quickReplies?: { title: string; payload?: string }[]; links?: { title: string; url: string }[] };

// These are server actions, so anyone can call them with anything: the workspace, flag and role are checked here, never trusted from the caller.
async function session() {
  const [lang, ws] = await Promise.all([getLang(), currentWorkspace()]);
  const w = telegramWords(lang);
  if (!ws) return { ok: false as const, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false as const, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: w.errors.shopOnly };
  if (!can(ws.role, "engage")) return { ok: false as const, error: w.errors.notAllowed };
  const store = await db.store.findFirst({ where: { tenantId: ws.id, tgBotId: { not: null } }, select: { id: true } });
  if (!store) return { ok: false as const, error: w.errors.no_store };
  return { ok: true as const, ws, store, w, sw: telegramSendWords(lang) };
}

function say(r: Extract<OwnerSendResult, { ok: false }>, w: ReturnType<typeof telegramWords>, sw: ReturnType<typeof telegramSendWords>): TgMediaSendResult {
  const e = sw.errors;
  const reason: OwnerSendReason = r.reason;
  if (reason === "blocked") return { ok: false, error: w.blockedByBuyer, code: "blocked" };
  const text =
    reason === "type" || reason === "no_media" || reason === "both" || reason === "bad_url" ? e.badType
    : reason === "too_big" ? e.tooBig(r.maxMb ?? 10)
    : reason === "missing" ? e.missing
    : reason === "caption_too_long" ? e.captionTooLong(TG_CAPTION_MAX)
    : reason === "text_too_long" ? e.textTooLong(TG_TEXT_MAX)
    : reason === "empty_text" ? e.emptyText
    : reason === "bad_buttons" ? e.badButtons
    : reason === "no_pin" ? e.noPin
    : reason === "bad_pin" ? e.badPin
    : reason === "unknown_chat" ? e.noBuyer
    : reason === "no_store" ? w.errors.no_store
    : reason === "not_connected" ? e.notConnected
    : e.failed;
  return { ok: false, error: text };
}

const CHAT_ID = /^-?\d{1,20}$/;
const KINDS = ["image", "video", "document", "voice"];

function buttonsOf(input: { quickReplies?: unknown; links?: unknown }): OwnerButtons {
  return {
    quickReplies: Array.isArray(input.quickReplies) ? (input.quickReplies as OwnerButtons["quickReplies"]) : undefined,
    links: Array.isArray(input.links) ? (input.links as OwnerButtons["links"]) : undefined,
  };
}

/** The storage folder the browser may upload this workspace's Telegram files to (the page does not know the workspace id). */
export async function telegramMediaFolderAction(): Promise<{ ok: true; prefix: string } | { ok: false; error: string }> {
  const s = await session();
  if (!s.ok) return s;
  return { ok: true, prefix: `merchant/${s.ws.id}/` };
}

/** The owner answers with a picture, video, file or voice note already on our storage. The bot then rests 30 minutes in this chat. */
export async function sendTelegramMediaAction(chatId: string, input: TgMediaInput): Promise<TgMediaSendResult> {
  const s = await session();
  if (!s.ok) return s;
  const id = String(chatId ?? "");
  if (!CHAT_ID.test(id) || !input || !KINDS.includes(input.kind)) return { ok: false, error: s.sw.errors.failed };
  const r = await sendOwnerMedia(s.store.id, id, { kind: input.kind, url: String(input.url ?? ""), caption: String(input.caption ?? ""), buttons: buttonsOf(input) });
  if (!r.ok) return say(r, s.w, s.sw);
  revalidatePath("/app/telegram");
  return { ok: true };
}

/** The shop's saved pin as a map location. */
export async function sendTelegramLocationAction(chatId: string): Promise<TgMediaSendResult> {
  const s = await session();
  if (!s.ok) return s;
  const id = String(chatId ?? "");
  if (!CHAT_ID.test(id)) return { ok: false, error: s.sw.errors.failed };
  const r = await sendOwnerLocation(s.store.id, id);
  if (!r.ok) return say(r, s.w, s.sw);
  revalidatePath("/app/telegram");
  return { ok: true };
}

/** A text with quick-reply and link buttons under it. */
export async function sendTelegramButtonsAction(chatId: string, text: string, buttons: { quickReplies?: { title: string; payload?: string }[]; links?: { title: string; url: string }[] }): Promise<TgMediaSendResult> {
  const s = await session();
  if (!s.ok) return s;
  const id = String(chatId ?? "");
  if (!CHAT_ID.test(id)) return { ok: false, error: s.sw.errors.failed };
  const r = await sendOwnerButtons(s.store.id, id, String(text ?? ""), buttonsOf(buttons ?? {}));
  if (!r.ok) return say(r, s.w, s.sw);
  revalidatePath("/app/telegram");
  return { ok: true };
}
