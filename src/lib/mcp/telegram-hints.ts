// What an AI app reads about Telegram in the results and instructions it already calls. ChatGPT keeps the tool list it saw when Gituas was
// added, so a connection older than the Telegram tools never offers them until the person presses Refresh: list_accounts is a tool every
// connection already calls and its result is live, so the one-time fix is told there (same pattern as file-hints.ts). Everything here is
// used only when telegramEnabledFor(tenant) is true; with the switch off none of it reaches a result or the instructions.
import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import type { McpAuth } from "@/lib/mcp/auth";
import type { McpToolResult } from "@/lib/mcp/tools/types";

/** For a connection that lacks the Telegram tools: telegram_status is the tool every up-to-date connection has when Telegram is on. */
export const TELEGRAM_REFRESH_HINT =
  "Gituas now also works with Telegram. If telegram_status is not among your Gituas tools, this ChatGPT connection is out of date: open Settings, Apps (or Connectors), Gituas, press Refresh, then start a new chat.";

/** The one sentence of the server instructions about Telegram (the read-before-write order lives in the instructions, not in the descriptions). */
export const TELEGRAM_INSTRUCTION =
  "Telegram: list_telegram_chats before send_telegram_message, send_telegram_media, send_telegram_location, react_telegram_message, set_telegram_chat_bot or block_telegram_user; list_telegram_posts before edit_telegram_post, delete_telegram_post, pin_telegram_post or unpin_telegram_post; list_telegram_channels before post_telegram, schedule_telegram_post, send_telegram_poll or set_telegram_channel_autopost; a Telegram bot token is never entered in this chat: send the user to the Telegram page of the Gituas app (/app/telegram) to create and connect the bot.";

export interface TelegramAccountEntry {
  connected: boolean;
  username: string | null;
  link: string;
  hint: string;
}

/** The Telegram line of list_accounts: yes or no and the bot's public @name, never a token or an id. Never throws. */
export async function telegramAccountEntry(tenantId: string): Promise<TelegramAccountEntry> {
  const hint = "Telegram is set up on the Telegram page of the Gituas app; the bot token is pasted there and never in this chat.";
  try {
    const s = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { tgBotUsername: true } });
    return { connected: !!s, username: s?.tgBotUsername ?? null, link: "/app/telegram", hint };
  } catch {
    return { connected: false, username: null, link: "/app/telegram", hint };
  }
}

/** The refresh sentence on a list_accounts result: before the list for ChatGPT (a model reads the start of a result first), after it for the others. */
export function withTelegramRefresh(r: McpToolResult, client: McpAuth["client"]): McpToolResult {
  return { ...r, text: client === "openai" ? `${TELEGRAM_REFRESH_HINT}\n${r.text}` : `${r.text} ${TELEGRAM_REFRESH_HINT}` };
}

/** The Telegram step of the connect hub page (one line and one link; the token is never entered through the MCP flow). */
export const TELEGRAM_HUB: Record<Lang, { name: string; hint: string }> = {
  en: { name: "Telegram", hint: "Telegram: create your bot in Telegram (about 3 minutes), then paste its token on the Telegram page of the Gituas app. The token is never entered here." },
  ckb: { name: "Telegram", hint: "تێلێگرام: بۆتەکەت لە تێلێگرام دروست بکە (نزیکەی ٣ خولەک)، پاشان تۆکنەکەی لە پەڕەی تێلێگرامی ئەپی گیتواس دابنێ. تۆکن لێرە ناچێتە ژوورەوە." },
  ar: { name: "Telegram", hint: "تيليغرام: أنشئ بوتك في تيليغرام (حوالي 3 دقائق)، ثم الصق رمزه في صفحة تيليغرام في تطبيق Gituas. لا يُدخل الرمز هنا." },
};

// Owner alerts (PLAN-3). Read only when TELEGRAM_OWNER_ALERTS=1: with the flag off no result carries any of this. telegram_status is a tool every
// Telegram connection already calls and its result is live, so the one sentence that tells an out-of-date connection to press Refresh goes there.
export const OWNER_ALERTS_SENTENCE =
  "The owner can also get alerts in their own Telegram (a message waiting for them, a new order, a connected account that stopped working, a plan that ends): they link it on the Telegram page (/app/telegram#owner-alerts) or ask for a one-time link. If get_telegram_owner_link is not among your Gituas tools, this connection is out of date: open the connector settings, press Refresh, then start a new chat.";

export interface OwnerAlertsStatus {
  linked: boolean;
  switches: Record<string, boolean>;
  /** Only while the chat is not linked: what to tell the owner. */
  sentence: string | null;
}

/** The owner-alert state of the workspace's bot shop for telegram_status and the guide. Never throws; null when it cannot be read. */
export async function ownerAlertsStatus(tenantId: string): Promise<OwnerAlertsStatus | null> {
  try {
    const store = await db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, orderBy: { createdAt: "asc" }, select: { id: true } });
    if (!store) return null;
    const { ownerAlertState } = await import("@/lib/telegram/owner-link");
    const s = await ownerAlertState(store.id);
    if (!s) return null;
    return { linked: s.linked, switches: s.kinds, sentence: s.linked ? null : OWNER_ALERTS_SENTENCE };
  } catch {
    return null;
  }
}
