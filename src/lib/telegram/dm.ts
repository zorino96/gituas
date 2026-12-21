// Small pure helpers the shop pipeline uses for a Telegram chat (TP14). The pipeline calls them only when platform is TELEGRAM.
import { telegramEnabled } from "./flag";
import { tgTokenFor } from "./account";
import { sendChatAction } from "./api";
import { COMMAND_TEXT } from "./profile";
import type { JobPayload } from "@/lib/shop/jobs";

/** "/products", "/products@MyBot" -> "products"; null for anything that is not a bot command. */
export function commandOf(text: string): string | null {
  const m = /^\/([a-z0-9_]{1,32})(?:@\w+)?(?:\s.*)?$/is.exec(text.trim());
  return m ? m[1].toLowerCase() : null;
}

/** What the pipeline reads a command message as: the plain request of COMMAND_TEXT, or null when it is not one of ours. */
export function commandRequest(text: string): string | null {
  const cmd = commandOf(text);
  return cmd && Object.hasOwn(COMMAND_TEXT, cmd) ? COMMAND_TEXT[cmd] : null;
}

type WireButton = { type?: string; reply?: { id?: string; title?: string } };

/**
 * The order buttons are built once, in the WhatsApp shape (title + id). A Telegram message carries them as inline buttons,
 * which sendTgMessage makes from quick_replies: the id becomes the callback data the next tap arrives with.
 */
export function withTelegramButtons(payload: JobPayload): JobPayload {
  const p = payload as { message?: Record<string, unknown> };
  const m = p.message;
  if (!m || !Array.isArray(m.wa_buttons) || m.quick_replies) return payload;
  const quick = (m.wa_buttons as WireButton[])
    .filter((b) => b?.reply?.id && b.reply.title)
    .map((b) => ({ content_type: "text" as const, title: b.reply!.title as string, payload: b.reply!.id as string }));
  const { wa_buttons: _gone, ...rest } = m;
  void _gone;
  return { ...payload, message: (quick.length ? { ...rest, quick_replies: quick } : rest) as unknown as JobPayload["message"] };
}

/** "typing..." while the assistant composes. Fire and forget: it never throws and never waits for Telegram. */
export function showTyping(store: { tenantId: string; tgBotId: string | null }, chatId: string): void {
  if (!telegramEnabled()) return;
  void (async () => {
    try {
      const token = await tgTokenFor(store);
      if (token) await sendChatAction(token, chatId, "typing");
    } catch {
      // a missing typing sign is harmless
    }
  })();
}
