// Telegram connect/disconnect core: plain functions, no UI. The actions (TG10) and tests reuse them.
// The bot token is a secret: it is never logged, never returned and never put in a message.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { vaultDecrypt, vaultEncrypt } from "@/lib/vault";
import { deleteWebhook, getMe, setWebhook, tgErrorText } from "./api";
import { telegramEnabled } from "./flag";
import { tgAllowedUpdates, tgWebhookVersion } from "./rules";

export type ConnectCode =
  | "bad_format"
  | "bad_token"
  | "bot_in_use"
  | "webhook_failed"
  | "no_origin"
  | "flag_off"
  | "no_store";

export type ConnectResult =
  | { ok: true; botId: string; username: string | null }
  | { ok: false; code: ConnectCode; message: string };

export type DisconnectResult =
  | { ok: true; oldBotId: string | null }
  | { ok: false; code: "flag_off" | "no_store"; message: string };

const TOKEN_SHAPE = /^\d{5,16}:[A-Za-z0-9_-]{30,50}$/;

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");

// Owner alerts (PLAN-3): the owner's chat belongs to ONE bot, so it goes with the bot. Already-null values with the flag off.
const OWNER_RESET = { tgOwnerChatId: null, tgOwnerAlerts: Prisma.DbNull, tgOwnerLinkHash: null, tgOwnerLinkExp: null, tgOwnerLinkedAt: null } as const;

const fail = (code: ConnectCode, message: string): { ok: false; code: ConnectCode; message: string } => ({
  ok: false,
  code,
  message,
});

export async function connectBot(storeId: string, tenantId: string, rawToken: string): Promise<ConnectResult> {
  if (!telegramEnabled()) return fail("flag_off", "Telegram is not available.");
  const token = String(rawToken ?? "").trim();
  if (!TOKEN_SHAPE.test(token)) return fail("bad_format", "That does not look like a bot token.");

  const origin = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (!origin.startsWith("https://")) return fail("no_origin", "The app address is not set up for Telegram.");

  const store = await db.store.findFirst({
    where: { id: storeId, tenantId },
    select: { id: true, tgBotId: true },
  });
  if (!store) return fail("no_store", "Shop not found.");

  const me = await getMe(token);
  if (!me.ok) {
    const bad = me.code === 401 || me.code === 404 || me.code === 400;
    return bad
      ? fail("bad_token", "Telegram did not accept this token.")
      : fail("webhook_failed", "Telegram could not be reached. Try again.");
  }
  const botId = me.result.id;
  const username = me.result.username;

  const taken = await db.store.findFirst({
    where: { tgBotId: botId, id: { not: storeId } },
    select: { id: true },
  });
  if (taken) return fail("bot_in_use", "This bot is already connected to another shop.");

  const secret = randomBytes(32).toString("hex");
  const hook = await setWebhook(token, {
    url: `${origin}/api/webhooks/telegram/${botId}`,
    secret,
    allowedUpdates: tgAllowedUpdates(),
  });
  if (!hook.ok) return fail("webhook_failed", `Telegram refused the webhook: ${tgErrorText(hook, token)}`);

  const name = username ? `@${username}` : null;
  try {
    await db.oAuthCredential.upsert({
      where: { tenantId_provider_providerAccountId: { tenantId, provider: "TELEGRAM", providerAccountId: botId } },
      create: {
        tenantId,
        provider: "TELEGRAM",
        providerAccountId: botId,
        providerAccountName: name,
        tokenEncrypted: vaultEncrypt(token),
        scopes: [],
      },
      update: { providerAccountName: name, tokenEncrypted: vaultEncrypt(token) },
    });
    await db.store.update({
      where: { id: storeId },
      data: {
        tgBotId: botId,
        tgBotUsername: username,
        tgWebhookSecretHash: sha256hex(secret),
        tgWebhookVer: tgWebhookVersion(),
        webhooksAt: new Date(),
        ...(store.tgBotId && store.tgBotId !== botId ? OWNER_RESET : {}),
      },
    });
  } catch (e) {
    // A unique clash means another store won the race for this bot: its webhook is live, so leave it.
    const raced = typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
    if (!raced) await deleteWebhook(token).catch(() => undefined);
    await db.oAuthCredential
      .deleteMany({ where: { tenantId, provider: "TELEGRAM", providerAccountId: botId } })
      .catch(() => undefined);
    return raced
      ? fail("bot_in_use", "This bot is already connected to another shop.")
      : fail("webhook_failed", "Could not save the connection. Try again.");
  }

  // A shop that switched to a different bot: drop the old bot's webhook and token.
  if (store.tgBotId && store.tgBotId !== botId) {
    const oldToken = await tgTokenFor({ tenantId, tgBotId: store.tgBotId });
    if (oldToken) await deleteWebhook(oldToken).catch(() => undefined);
    await db.oAuthCredential
      .deleteMany({ where: { tenantId, provider: "TELEGRAM", providerAccountId: store.tgBotId } })
      .catch(() => undefined);
  }
  return { ok: true, botId, username };
}

/** Returns the old bot id so the caller can run forgetStoredMessages (widened in TG7). */
export async function disconnectBot(storeId: string, tenantId: string): Promise<DisconnectResult> {
  if (!telegramEnabled()) return { ok: false, code: "flag_off", message: "Telegram is not available." };
  const store = await db.store.findFirst({
    where: { id: storeId, tenantId },
    select: { id: true, tenantId: true, tgBotId: true },
  });
  if (!store) return { ok: false, code: "no_store", message: "Shop not found." };
  const oldBotId = store.tgBotId;
  if (!oldBotId) return { ok: true, oldBotId: null };

  const token = await tgTokenFor({ tenantId, tgBotId: oldBotId });
  if (token) await deleteWebhook(token).catch(() => undefined);
  // The buyers' chats go with the bot, as the privacy policy promises. They are deleted here, by the shop's own id and before the bot's id is
  // cleared: forgetStoredMessages, which the callers run afterwards for the rest, finds a shop by that id. If this fails, the bot is still
  // connected here and the person can disconnect again.
  await db.conversationMessage.deleteMany({ where: { storeId, platform: "TELEGRAM" } });
  await db.oAuthCredential.deleteMany({ where: { tenantId, provider: "TELEGRAM", providerAccountId: oldBotId } });
  await db.store.update({
    where: { id: storeId },
    data: { tgBotId: null, tgBotUsername: null, tgWebhookSecretHash: null, tgWelcome: null, tgWebhookVer: null, tgOrderNotices: null, ...OWNER_RESET },
  });
  // A person who disconnects asks to forget: drop everything Telegram phase 2 kept for this shop. Fails soft (a missing table must not block the disconnect).
  try {
    const chats = await db.telegramChat.findMany({ where: { storeId }, select: { id: true } });
    await db.telegramChatStat.deleteMany({ where: { chatRowId: { in: chats.map((c) => c.id) } } });
    await db.telegramChat.deleteMany({ where: { storeId } });
    await db.telegramContact.deleteMany({ where: { storeId } });
    await db.telegramStart.deleteMany({ where: { storeId } });
    await db.telegramBusinessConnection.deleteMany({ where: { storeId } });
    await db.telegramPost.deleteMany({ where: { storeId } });
  } catch {
    // Nothing to forget yet, or the extra tables are not applied.
  }
  return { ok: true, oldBotId };
}

/** The decrypted bot token, or null when missing, undecryptable or the flag is off. Never throws. */
export async function tgTokenFor(store: { tenantId: string; tgBotId: string | null }): Promise<string | null> {
  try {
    if (!telegramEnabled() || !store.tgBotId) return null;
    const cred = await db.oAuthCredential.findFirst({
      where: { tenantId: store.tenantId, provider: "TELEGRAM", providerAccountId: store.tgBotId },
      select: { tokenEncrypted: true },
    });
    return cred ? vaultDecrypt(cred.tokenEncrypted) : null;
  } catch {
    return null;
  }
}

/** Constant-time check of the X-Telegram-Bot-Api-Secret-Token header against the stored sha256. */
export function secretMatches(header: string | null, hashHex: string | null): boolean {
  if (!header || !hashHex) return false;
  const a = Buffer.from(sha256hex(header), "hex");
  const b = Buffer.from(hashHex, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
