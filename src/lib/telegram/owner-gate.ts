// Owner alerts on Telegram (PLAN-3): the gate in front of the buyer path of the webhook.
// A message from the shop owner's own linked chat is NEVER a buyer: it is not stored, not answered by the AI, no outbox job.
// Returns true when the update is fully handled here. Flag off: false, no database call.
import { answerCallbackQuery } from "./api";
import { tgTokenFor } from "./account";
import { ownerAlertsEnabled } from "./owner-flag";
import { consumeOwnerLink, unlinkOwner } from "./owner-link";
import { invalidText, linkedText, movedText, ownerChatHelp, stoppedText } from "./owner-alerts-text";
import { baghdadDay, claimOnce, ownerLangOf } from "./owner-util";
import type { TgDmEvent } from "./parse";
import { sendTgMessage } from "./send";

type GateStore = { id: string; tenantId: string; tgBotId: string | null; tgOwnerChatId?: string | null };

const STOP = /^\/stop(?:@\w+)?$/i;
const OWN = "own_";
const HELP_WINDOW_MS = 10 * 60_000;

async function say(store: GateStore, chatId: string, text: string): Promise<void> {
  try {
    const token = await tgTokenFor(store);
    if (token) await sendTgMessage(token, chatId, { text });
  } catch {
    // A line that cannot be sent is not worth failing the update for.
  }
}

export async function handleOwnerChat(store: GateStore, event: TgDmEvent): Promise<boolean> {
  if (!ownerAlertsEnabled()) return false;

  // 1. A link code: /start own_<code>.
  if (event.startParam?.startsWith(OWN)) {
    const lang = await ownerLangOf(store.tenantId, event.lang);
    const r = await consumeOwnerLink(store.id, event.startParam.slice(OWN.length), event.chatId);
    if (r.status !== "linked") {
      await say(store, event.chatId, invalidText(lang));
      return true;
    }
    await say(store, event.chatId, linkedText(lang, r.botUsername ?? ""));
    if (r.previousChatId) await say(store, r.previousChatId, movedText(lang));
    return true;
  }

  // 2. The linked owner chat itself.
  if (store.tgOwnerChatId && store.tgOwnerChatId === event.chatId) {
    const lang = await ownerLangOf(store.tenantId, event.lang);
    if (event.callbackQueryId) {
      try {
        const token = await tgTokenFor(store);
        if (token) await answerCallbackQuery(token, event.callbackQueryId);
      } catch {
        // The button may keep spinning; nothing else to do.
      }
      return true;
    }
    if (STOP.test(event.text.trim())) {
      await unlinkOwner(store.id, event.chatId);
      await say(store, event.chatId, stoppedText(lang));
      return true;
    }
    // One short reply per 10 minutes, so a person typing here does not start a chat with a wall.
    const bucket = Math.floor(Date.now() / HELP_WINDOW_MS);
    if (await claimOnce(store.id, baghdadDay(), `tg_owner_help:${bucket}`).catch(() => false)) {
      await say(store, event.chatId, ownerChatHelp(lang));
    }
    return true;
  }

  // 3. Anybody else is a buyer: the normal path continues.
  return false;
}

