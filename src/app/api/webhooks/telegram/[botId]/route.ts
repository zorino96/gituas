// Telegram bot webhook for the shop. One URL per bot: /api/webhooks/telegram/<bot id>.
//
//   POST: Telegram sends the secret chosen at connect time in X-Telegram-Bot-Api-Secret-Token.
//         Each private-chat message or button tap is stored once and handed to the shop pipeline.
//   Everything is 404 while TELEGRAM_ENABLED is not "1". After a valid secret the answer is always 200,
//   because Telegram retries anything else.

import { after } from "next/server";

import { db } from "@/lib/db";
import { opsLog } from "@/lib/ops-log";
import { processMessage } from "@/lib/shop/pipeline";
import { transcribeVoiceNote } from "@/lib/shop/voice-note";
import { answerCallbackQuery } from "@/lib/telegram/api";
import { secretMatches, tgTokenFor } from "@/lib/telegram/account";
import { telegramEnabled } from "@/lib/telegram/flag";
import { storeTgMedia } from "@/lib/telegram/media";
import { parseTgUpdate, type TgEvent } from "@/lib/telegram/parse";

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
async function ingest(storeId: string, ev: TgEvent): Promise<string | null> {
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
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return null;
    throw e;
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ botId: string }> }) {
  if (!telegramEnabled()) return notFound();

  const { botId } = await ctx.params;
  if (!/^\d{3,20}$/.test(botId)) return notFound();
  const store = await db.store.findUnique({
    where: { tgBotId: botId },
    select: { id: true, tenantId: true, tgBotId: true, tgWebhookSecretHash: true, automationEnabled: true },
  });
  if (!store) return notFound();

  if (!secretMatches(req.headers.get("x-telegram-bot-api-secret-token"), store.tgWebhookSecretHash)) {
    await opsLog("webhook_bad_signature", "Telegram webhook POST rejected: bad or missing secret.", { source: "telegram" });
    return new Response(null, { status: 401 });
  }

  let ev: TgEvent | null = null;
  try {
    ev = parseTgUpdate(await req.json());
  } catch {
    return received();
  }
  if (!ev) return received();
  const event = ev;

  try {
    // Unlike Messenger, Telegram has no other inbox: Gituas is where the owner reads these chats,
    // so every message is kept. With automation off nothing answers it (and no paid voice reading).
    const id = await ingest(store.id, event);
    if (!id) return received();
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
      const kept = event.media ? storeTgMedia(id, store.id, event.media) : null;
      // A voice note is read first, so the AI answers its words.
      if (event.audioRef) {
        await transcribeVoiceNote(id, store.id, { kind: "tg", fileId: event.audioRef.replace(/^tg-file:/, "") }).catch((e) =>
          console.error("[telegram] voice failed:", errText(e)),
        );
      }
      await processMessage(id, { delay: false, payload: event.payload }).catch((e) => console.error("[telegram] processing failed:", errText(e)));
      await kept;
    });
  } catch (e) {
    console.error("[telegram] ingest failed:", errText(e));
  }
  return received();
}
