// Telegram bot health: is the token alive, is our webhook set, which updates does it carry.
// Never throws, never logs the token. Flag off or tenant not enabled = state "off" with no network call.
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { getMe, setWebhook, tgCall } from "./api";
import { listChannels } from "./channels";
import { telegramEnabledFor } from "./flag";
import { tgAllowedUpdates, tgWebhookVersion } from "./rules";
import { tgTokenFor } from "./account";

export type BotState = "ok" | "token_revoked" | "webhook_missing" | "webhook_other" | "errors" | "off";

export type BotHealth = {
  state: BotState;
  username: string | null;
  pendingUpdates: number;
  lastError?: string;
  lastErrorAt?: Date;
  channels: Array<{ id: string; title: string | null; canPost: boolean }>;
  /** True when the webhook carries the current allowed-updates list (compared by version). */
  allowedUpdatesOk: boolean;
};

export type RepairResult =
  | { ok: true }
  | { ok: false; code: "off" | "no_store" | "no_token" | "token_revoked" | "no_origin" | "webhook_failed" | "save_failed" };

// An error Telegram reports older than this no longer counts as a current fault.
const FRESH_ERROR_MS = 60 * 60 * 1000;

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");
const originOf = () => (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
const isRevoked = (e: { code: number; status: number }) => e.code === 401 || e.status === 401 || e.code === 404;

const empty = (state: BotState, username: string | null = null): BotHealth => ({
  state,
  username,
  pendingUpdates: 0,
  channels: [],
  allowedUpdatesOk: false,
});

export async function checkBot(storeId: string): Promise<BotHealth> {
  try {
    const store = await db.store.findFirst({
      where: { id: storeId },
      select: { tenantId: true, tgBotId: true, tgBotUsername: true, tgWebhookVer: true },
    });
    if (!store?.tgBotId || !telegramEnabledFor(store.tenantId)) return empty("off", store?.tgBotUsername ?? null);
    const base = { username: store.tgBotUsername ?? null, allowedUpdatesOk: store.tgWebhookVer === tgWebhookVersion() };

    const channels = await listChannels(storeId)
      .then((rows) => rows.map((r) => ({ id: r.id, title: r.title, canPost: r.canPost })))
      .catch(() => []);

    const token = await tgTokenFor({ tenantId: store.tenantId, tgBotId: store.tgBotId });
    if (!token) return { ...empty("token_revoked", base.username), channels, allowedUpdatesOk: base.allowedUpdatesOk };

    const me = await getMe(token);
    if (!me.ok) {
      if (isRevoked(me)) return { ...empty("token_revoked", base.username), channels, allowedUpdatesOk: base.allowedUpdatesOk };
      return { ...empty("errors", base.username), channels, allowedUpdatesOk: base.allowedUpdatesOk, lastError: `${me.code} ${me.description}`.slice(0, 300) };
    }
    const username = me.result.username ?? base.username;

    const info = await tgCall<{
      url?: string;
      last_error_message?: string;
      last_error_date?: number;
      pending_update_count?: number;
    }>(token, "getWebhookInfo");
    if (!info.ok) {
      return { ...empty("errors", username), channels, allowedUpdatesOk: base.allowedUpdatesOk, lastError: `${info.code} ${info.description}`.slice(0, 300) };
    }
    const url = info.result.url ?? "";
    const pendingUpdates = info.result.pending_update_count ?? 0;
    const lastError = info.result.last_error_message ? info.result.last_error_message.split(token).join("***").slice(0, 300) : undefined;
    const lastErrorAt = info.result.last_error_date ? new Date(info.result.last_error_date * 1000) : undefined;
    const out: BotHealth = {
      state: "ok",
      username,
      pendingUpdates,
      channels,
      allowedUpdatesOk: base.allowedUpdatesOk,
      ...(lastError ? { lastError } : {}),
      ...(lastErrorAt ? { lastErrorAt } : {}),
    };
    const origin = originOf();
    if (!url) out.state = "webhook_missing";
    // Someone else's address on our bot: another service is using it.
    else if (origin && url !== `${origin}/api/webhooks/telegram/${store.tgBotId}`) out.state = "webhook_other";
    else if (lastError && (!lastErrorAt || Date.now() - lastErrorAt.getTime() < FRESH_ERROR_MS)) out.state = "errors";
    return out;
  } catch {
    return empty("errors");
  }
}

async function auditLine(tenantId: string, action: string, reasoning: string, metadata: Record<string, string>) {
  try {
    await db.auditLog.create({ data: { tenantId, actor: "SYSTEM", action, reasoning, metadata } });
  } catch {
    // The audit line is a nicety; never let it break the repair.
  }
}

/**
 * Re-sets the webhook with the CURRENT allowed updates. Only the secret's hash is stored, so a re-set makes a new secret:
 * the hash is written right after Telegram accepts it (retried once). Never rotates a bot whose token is revoked.
 */
export async function rotateWebhook(storeId: string, tenantId: string): Promise<RepairResult> {
  try {
    if (!telegramEnabledFor(tenantId)) return { ok: false, code: "off" };
    const store = await db.store.findFirst({ where: { id: storeId, tenantId }, select: { id: true, tgBotId: true } });
    if (!store?.tgBotId) return { ok: false, code: "no_store" };
    const origin = originOf();
    if (!origin.startsWith("https://")) return { ok: false, code: "no_origin" };
    const token = await tgTokenFor({ tenantId, tgBotId: store.tgBotId });
    if (!token) return { ok: false, code: "no_token" };
    const me = await getMe(token);
    if (!me.ok && isRevoked(me)) return { ok: false, code: "token_revoked" };

    const secret = randomBytes(32).toString("hex");
    const hook = await setWebhook(token, {
      url: `${origin}/api/webhooks/telegram/${store.tgBotId}`,
      secret,
      allowedUpdates: tgAllowedUpdates(),
    });
    if (!hook.ok) return { ok: false, code: "webhook_failed" };

    const data = { tgWebhookSecretHash: sha256hex(secret), tgWebhookVer: tgWebhookVersion(), webhooksAt: new Date() };
    for (let i = 0; i < 2; i++) {
      try {
        await db.store.update({ where: { id: storeId }, data });
        return { ok: true };
      } catch {
        // retry once
      }
    }
    // The old secret cannot be restored (only its hash is kept). The next tick sees the 401 in getWebhookInfo and rotates again.
    await auditLine(tenantId, "app.telegram_webhook_rotate_failed", "The new webhook secret could not be saved.", { storeId, botId: store.tgBotId });
    return { ok: false, code: "save_failed" };
  } catch {
    return { ok: false, code: "webhook_failed" };
  }
}

export async function repairWebhook(storeId: string): Promise<RepairResult> {
  try {
    const store = await db.store.findFirst({ where: { id: storeId }, select: { tenantId: true } });
    if (!store) return { ok: false, code: "no_store" };
    return await rotateWebhook(storeId, store.tenantId);
  } catch {
    return { ok: false, code: "webhook_failed" };
  }
}
