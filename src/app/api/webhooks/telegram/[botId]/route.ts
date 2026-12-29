// Telegram bot webhook for the shop. One URL per bot: /api/webhooks/telegram/<bot id>.
//
//   POST: Telegram sends the secret chosen at connect time in X-Telegram-Bot-Api-Secret-Token.
//         Each private-chat message or button tap is stored once and handed to the shop pipeline.
//   Everything is 404 while TELEGRAM_ENABLED is not "1". After a valid secret the answer is always 200,
//   because Telegram retries anything else.

import { after } from "next/server";

import { db } from "@/lib/db";
import { opsLog } from "@/lib/ops-log";
import { AI_NOTICE, noticeOn } from "@/lib/shop/ai-notice";
import { buyerMediaOn, pendingMedia, readBuyerMedia } from "@/lib/shop/buyer-media";
import { activePause } from "@/lib/shop/pause";
import { processMessage } from "@/lib/shop/pipeline";
import { transcribeVoiceNote } from "@/lib/shop/voice-note";
import type { DmMedia } from "@/lib/shop/webhook-parse";
import { answerCallbackQuery } from "@/lib/telegram/api";
import { secretMatches, tgTokenFor } from "@/lib/telegram/account";
import { handleBusinessUpdate, isBusinessUpdate } from "@/lib/telegram/business";
import { businessEnabled } from "@/lib/telegram/business-send";
import { recordMyChatMember } from "@/lib/telegram/channels";
import { telegramEnabled } from "@/lib/telegram/flag";
import { parseStartPayload } from "@/lib/telegram/links";
import { storeTgMedia } from "@/lib/telegram/media";
import { parseTgUpdate, TG_OTHER, TG_VIDEO_BIG, type TgDmEvent, type TgEditEvent, type TgEvent, type TgMemberEvent } from "@/lib/telegram/parse";
import { abroadWelcome, buildDefaults, type WordLang } from "@/lib/telegram/profile";
import { sendTgMessage } from "@/lib/telegram/send";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const notFound = () => new Response(null, { status: 404 });
const received = () => Response.json({ received: true });
const errText = (e: unknown) => (e instanceof Error ? e.message : "unknown error");

export function GET() {
  return notFound();
}

/** Store a buyer message once; Telegram redelivers, and the unique key makes the second copy a no-op. */
async function ingest(storeId: string, ev: TgDmEvent, boundProductId: string | null, shared: DmMedia | null): Promise<string | null> {
  try {
    const row = await db.conversationMessage.create({
      data: {
        storeId,
        platform: "TELEGRAM",
        channelType: "DM",
        direction: "INBOUND",
        status: "RECEIVED",
        content: ev.text,
        audioUrl: ev.audioRef,
        externalMessageId: ev.messageId,
        externalThreadId: ev.chatId,
        authorId: ev.chatId,
        authorHandle: ev.handle ?? ev.senderName ?? ev.chatId,
        authorName: ev.senderName,
        ...(boundProductId ? { boundProductId } : {}),
        ...(shared ? { transcript: pendingMedia(shared) } : {}),
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return null;
    throw e;
  }
}

/** What the message carries besides words and voice, as the pipeline knows it. */
function sharedOf(ev: TgDmEvent): DmMedia | null {
  if (ev.media) return { kind: ev.media.type === "document" ? "other" : ev.media.type };
  if (ev.text.startsWith("[sticker")) return { kind: "sticker" };
  return ev.text === TG_VIDEO_BIG ? { kind: "video" } : ev.text === TG_OTHER ? { kind: "other" } : null;
}

type StoreRow = {
  id: string;
  tenantId: string;
  tgBotId: string | null;
  automationEnabled: boolean;
  rulesOnly: boolean;
  name: string;
  videoLang: string | null;
  tgWelcome: string | null;
  aiNotice: boolean;
  tenant: { region: string | null } | null;
};

/** `/start p_<id>`: the product, when it is an active one of THIS store (a payload from another shop binds nothing). */
async function productOfStart(storeId: string, startParam: string | null): Promise<string | null> {
  const p = parseStartPayload(startParam);
  if (!p || p.kind !== "product") return null;
  const found = await db.product.findFirst({ where: { id: p.id, storeId, active: true }, select: { id: true } });
  return found?.id ?? null;
}

/** The bot's membership changed: a channel or group row, or in a private chat the person blocked or unblocked the bot. */
async function onMember(store: StoreRow, ev: TgMemberEvent, update: unknown): Promise<void> {
  if (ev.chatKind === "private") {
    if (ev.status !== "kicked" && ev.status !== "member") return;
    const blockedBot = ev.status === "kicked";
    await db.telegramContact.upsert({
      where: { storeId_chatId: { storeId: store.id, chatId: ev.chatId } },
      create: { storeId: store.id, chatId: ev.chatId, blockedBot },
      update: { blockedBot },
    });
    return;
  }
  await recordMyChatMember(store.id, store.tenantId, update);
}

/** An edit changes the stored words only while nothing has answered the message yet; later the answer stands. */
async function onEdit(store: StoreRow, ev: TgEditEvent): Promise<void> {
  await db.conversationMessage.updateMany({
    where: { storeId: store.id, platform: "TELEGRAM", externalMessageId: ev.messageId, direction: "INBOUND", status: "RECEIVED", outcome: null, outcomeReason: null },
    data: { content: ev.text },
  });
}

/** Who wrote, for the contacts list and the inbox. Best effort: a failure here never stops the message. */
async function noteContact(storeId: string, ev: TgDmEvent): Promise<{ ownerBlocked: boolean } | null> {
  try {
    const now = new Date();
    const who = { ...(ev.senderName ? { name: ev.senderName } : {}), ...(ev.handle ? { handle: ev.handle } : {}), ...(ev.lang ? { lang: ev.lang } : {}) };
    const start = ev.startParam ? { startPayload: ev.startParam.slice(0, 64) } : {};
    // Writing to the bot again means it is not blocked any more.
    const row = await db.telegramContact.upsert({
      where: { storeId_chatId: { storeId, chatId: ev.chatId } },
      create: { storeId, chatId: ev.chatId, ...who, ...start },
      update: { ...who, ...start, lastSeenAt: now, blockedBot: false },
      select: { ownerBlocked: true },
    });
    if (ev.startParam) await db.telegramStart.create({ data: { storeId, chatId: ev.chatId, payload: ev.startParam.slice(0, 64) } });
    return row;
  } catch (e) {
    console.error("[telegram] contact failed:", errText(e));
    return null;
  }
}

/**
 * The buyer's language for our own fixed words: their Telegram language when it is one of ours, else the shop's.
 * Outside Iraq Spanish and Portuguese are ours too, and every other language reads English, never Sorani.
 */
function wordLang(buyer: string | null, shop: string | null, outside: boolean): WordLang | "es" | "pt" {
  const b = (buyer ?? "").toLowerCase();
  if (b.startsWith("ar")) return "ar";
  if (b === "ku" || b.startsWith("ku-") || b.startsWith("ckb")) return "ckb";
  if (b.startsWith("en")) return "en";
  if (outside) {
    const base = b.split(/[-_]/)[0];
    return base === "es" || base === "pt" ? base : "en";
  }
  return shop === "ar" || shop === "en" ? shop : "ckb";
}

/** The greeting after a bare /start: the owner's own words, else the standard greeting; the AI notice line goes first where the shop must (or chose to) tell buyers. */
function welcomeText(store: StoreRow, ev: TgDmEvent): string {
  const lang = wordLang(ev.lang, store.videoLang, store.tenant?.region === "outside");
  const custom = store.tgWelcome?.trim();
  const name = store.name ?? "";
  const body = custom || (lang === "es" || lang === "pt" ? abroadWelcome(name, lang) : buildDefaults({ name }, lang).welcome);
  return noticeOn({ aiNotice: store.aiNotice, tenant: { region: store.tenant?.region } }) ? `${AI_NOTICE[lang]}\n\n${body}` : body;
}

/** A shop with the bot off or with only its rules answering, a chat the owner answers by hand, or a muted chat stays silent. */
async function mayWelcome(store: StoreRow, ev: TgDmEvent, contact: { ownerBlocked: boolean } | null): Promise<boolean> {
  if (!store.automationEnabled || store.rulesOnly || contact?.ownerBlocked) return false;
  try {
    const paused = await db.threadPause.count({ where: { tenantId: store.tenantId, platform: "TELEGRAM", threadKey: ev.chatId, ...activePause() } });
    return paused === 0;
  } catch {
    return false;
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ botId: string }> }) {
  if (!telegramEnabled()) return notFound();

  const { botId } = await ctx.params;
  if (!/^\d{3,20}$/.test(botId)) return notFound();
  const store = await db.store.findUnique({
    where: { tgBotId: botId },
    select: {
      id: true, tenantId: true, tgBotId: true, tgWebhookSecretHash: true, automationEnabled: true, rulesOnly: true,
      name: true, videoLang: true, tgWelcome: true, aiNotice: true, tenant: { select: { region: true } },
      tgOwnerChatId: true,
    },
  });
  if (!store) return notFound();

  if (!secretMatches(req.headers.get("x-telegram-bot-api-secret-token"), store.tgWebhookSecretHash)) {
    await opsLog("webhook_bad_signature", "Telegram webhook POST rejected: bad or missing secret.", { source: "telegram" });
    return new Response(null, { status: 401 });
  }

  let ev: TgEvent | null = null;
  let body: unknown = null;
  try {
    body = await req.json();
    ev = parseTgUpdate(body);
  } catch {
    return received();
  }
  // Business mode (second flag): the four business update kinds have their own handler.
  if (businessEnabled() && isBusinessUpdate(body)) {
    await handleBusinessUpdate(store, body);
    return received();
  }
  if (!ev) return received();

  if (ev.kind !== "dm") {
    try {
      if (ev.kind === "member") await onMember(store, ev, body);
      else await onEdit(store, ev);
    } catch (e) {
      console.error("[telegram] update failed:", errText(e));
    }
    return received();
  }
  const event = ev;
  // A tap on an order button (owner alerts) is handled apart, whatever the flags say: never a buyer message, never answered by the AI.
  if (event.callbackQueryId && event.payload?.startsWith("oa:")) {
    await import("@/lib/telegram/order-buttons").then((m) => m.handleOrderTap(store, event)).catch(() => {});
    return received();
  }
  // Owner alerts (PLAN-3): the shop owner's own linked chat is never a buyer. Flag off: one string compare, no import.
  if (process.env.TELEGRAM_OWNER_ALERTS === "1" && (await import("@/lib/telegram/owner-gate").then((m) => m.handleOwnerChat(store, event)).catch(() => false))) return received();

  try {
    // Unlike Messenger, Telegram has no other inbox: Gituas is where the owner reads these chats,
    // so every message is kept. With automation off nothing answers it (and no paid voice reading).
    const product = await productOfStart(store.id, event.startParam).catch(() => null);
    const mediaOn = store.automationEnabled && buyerMediaOn(store.tenantId);
    const shared = mediaOn ? sharedOf(event) : null;
    const id = await ingest(store.id, event, product, shared);
    if (!id) return received();
    const contact = await noteContact(store.id, event);
    const welcome = event.text === "/start" && !event.callbackQueryId && !product && (await mayWelcome(store, event, contact));
    if (!store.automationEnabled) {
      if (event.media) {
        const media = event.media;
        after(() => storeTgMedia(id, store.id, media));
      }
      return received();
    }

    after(async () => {
      const token = await tgTokenFor(store);
      // A tap on a button must be answered or the button keeps spinning. Best effort.
      if (event.callbackQueryId && token) await answerCallbackQuery(token, event.callbackQueryId).catch(() => {});
      if (welcome && token) await sendTgMessage(token, event.chatId, { text: welcomeText(store, event) }).catch((e) => console.error("[telegram] welcome failed:", errText(e)));
      const kept = event.media ? storeTgMedia(id, store.id, event.media) : null;
      // A voice note is read first, so the AI answers its words.
      if (event.audioRef) {
        await transcribeVoiceNote(id, store.id, { kind: "tg", fileId: event.audioRef.replace(/^tg-file:/, "") }).catch((e) =>
          console.error("[telegram] voice failed:", errText(e)),
        );
      }
      // A picture is read from our own copy, once it is there.
      if (shared) await readBuyerMedia(id, store.id, shared, { kept: kept ?? undefined });
      await processMessage(id, { delay: false, payload: event.payload, ...(mediaOn ? { wait: true } : {}) }).catch((e) => console.error("[telegram] processing failed:", errText(e)));
      await kept;
    });
  } catch (e) {
    console.error("[telegram] ingest failed:", errText(e));
  }
  return received();
}
