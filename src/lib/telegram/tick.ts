// Small recurring Telegram jobs, called by the clock each minute. Inert unless TELEGRAM_ENABLED=1 (no db, no fetch).
// Nothing is stored for scheduling: the slow jobs are throttled in memory (a restart only makes them run once sooner),
// and every job is idempotent, so two instances running it do no harm.
import { db } from "@/lib/db";
import { noteFault } from "@/lib/ops/fault-words";
import { tgTokenFor } from "./account";
import { sampleMembers } from "./channels";
import { telegramEnabled, telegramEnabledFor } from "./flag";
import { rotateWebhook } from "./health";
import { getMe, tgCall } from "./api";
import { tgWebhookVersion } from "./rules";

export type TickResult = { repaired: number; sampled: number; tokenChecked: number; revoked: number; rotatedAfter401: number };

export const TICK_MAX_STORES = 5;
const TIME_BOX_MS = 20_000;
const HOUR = 3_600_000;
const REPAIR_EVERY_MS = 6 * HOUR;
const SAMPLE_PASS_MS = 10 * 60_000;
const SAMPLE_RETRY_MS = HOUR;
const TOKEN_EVERY_MS = 7 * 24 * HOUR;

const state = {
  nextRepairPass: 0,
  nextSamplePass: 0,
  repairTried: new Map<string, number>(),
  sampleTried: new Map<string, number>(),
  tokenChecked: new Map<string, number>(),
};

export function resetTickState() {
  state.nextRepairPass = 0;
  state.nextSamplePass = 0;
  state.repairTried.clear();
  state.sampleTried.clear();
  state.tokenChecked.clear();
}

const zero = (): TickResult => ({ repaired: 0, sampled: 0, tokenChecked: 0, revoked: 0, rotatedAfter401: 0 });

async function body(now: Date, out: TickResult, deadline: number) {
  const left = () => Date.now() < deadline;
  const t = now.getTime();
  const ver = tgWebhookVersion();

  // 1. Every 6 hours: bots whose webhook carries an old allowed-updates list get it re-set (max 5 per tick).
  if (t >= state.nextRepairPass) {
    const stale = await db.store.findMany({
      where: { tgBotId: { not: null }, OR: [{ tgWebhookVer: null }, { tgWebhookVer: { not: ver } }] },
      select: { id: true, tenantId: true },
    });
    const due = stale.filter(
      (s) => telegramEnabledFor(s.tenantId) && t - (state.repairTried.get(s.id) ?? 0) >= REPAIR_EVERY_MS,
    );
    let n = 0;
    for (const s of due) {
      if (n >= TICK_MAX_STORES || !left()) break;
      n++;
      state.repairTried.set(s.id, t);
      const r = await rotateWebhook(s.id, s.tenantId);
      if (r.ok) out.repaired++;
    }
    // More stores are waiting: look again next tick instead of in 6 hours.
    state.nextRepairPass = due.length > n ? t : t + REPAIR_EVERY_MS;

    // A failed secret save leaves Telegram sending the old secret (401 on our side): rotate those again.
    if (left()) {
      const failed = await db.auditLog.findMany({
        where: { action: "app.telegram_webhook_rotate_failed", createdAt: { gte: new Date(t - 48 * HOUR) } },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true, metadata: true },
      });
      const seen = new Set<string>();
      for (const f of failed) {
        if (!left()) break;
        const storeId = (f.metadata as { storeId?: string } | null)?.storeId;
        if (!storeId || seen.has(storeId)) continue;
        seen.add(storeId);
        const s = await db.store.findFirst({ where: { id: storeId }, select: { id: true, tenantId: true, tgBotId: true, webhooksAt: true } });
        if (!s?.tgBotId || !telegramEnabledFor(s.tenantId)) continue;
        // A webhook set after the failed save already carries a saved secret.
        if (s.webhooksAt && s.webhooksAt > f.createdAt) continue;
        const token = await tgTokenFor({ tenantId: s.tenantId, tgBotId: s.tgBotId });
        if (!token) continue;
        const info = await tgCall<{ last_error_message?: string; last_error_date?: number }>(token, "getWebhookInfo");
        if (!info.ok || !info.result.last_error_message || !/401|unauthorized/i.test(info.result.last_error_message)) continue;
        // Telegram keeps the last error for good: only an error newer than our failed save counts.
        if ((info.result.last_error_date ?? 0) * 1000 <= f.createdAt.getTime()) continue;
        const r = await rotateWebhook(s.id, s.tenantId);
        if (r.ok) out.rotatedAfter401++;
      }
    }
  }

  // 2. Once a day per store: channel member counts (a channel not sampled since UTC midnight is due).
  if (left() && t >= state.nextSamplePass) {
    const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const rows = await db.telegramChat.findMany({
      where: { canPost: true, OR: [{ membersAt: null }, { membersAt: { lt: midnight } }] },
      select: { storeId: true, tenantId: true },
    });
    const stores = new Map<string, string>();
    for (const r of rows) {
      if (telegramEnabledFor(r.tenantId) && t - (state.sampleTried.get(r.storeId) ?? 0) >= SAMPLE_RETRY_MS) {
        stores.set(r.storeId, r.tenantId);
      }
    }
    let n = 0;
    for (const storeId of stores.keys()) {
      if (n >= TICK_MAX_STORES || !left()) break;
      n++;
      state.sampleTried.set(storeId, t);
      await sampleMembers(storeId);
      out.sampled++;
    }
    state.nextSamplePass = stores.size > n ? t : t + SAMPLE_PASS_MS;
  }

  // 3. Weekly: is the token still alive? One audit line per revocation.
  if (left()) {
    const bots = await db.store.findMany({
      where: { tgBotId: { not: null } },
      select: { id: true, tenantId: true, tgBotId: true },
    });
    let n = 0;
    for (const s of bots) {
      if (n >= TICK_MAX_STORES || !left()) break;
      if (!s.tgBotId || !telegramEnabledFor(s.tenantId)) continue;
      if (t - (state.tokenChecked.get(s.id) ?? 0) < TOKEN_EVERY_MS) continue;
      n++;
      state.tokenChecked.set(s.id, t);
      const token = await tgTokenFor({ tenantId: s.tenantId, tgBotId: s.tgBotId });
      if (!token) continue;
      out.tokenChecked++;
      const me = await getMe(token);
      if (me.ok || (me.code !== 401 && me.status !== 401)) continue;
      out.revoked++;
      const cred = await db.oAuthCredential.findFirst({
        where: { tenantId: s.tenantId, provider: "TELEGRAM", providerAccountId: s.tgBotId },
        select: { updatedAt: true },
      });
      const last = await db.auditLog.findFirst({
        where: { tenantId: s.tenantId, action: "app.telegram_token_revoked", metadata: { path: ["botId"], equals: s.tgBotId } },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      // Already reported, and the token was not replaced since: stay quiet.
      if (last && (!cred || cred.updatedAt <= last.createdAt)) continue;
      await db.auditLog.create({
        data: {
          tenantId: s.tenantId,
          actor: "SYSTEM",
          action: "app.telegram_token_revoked",
          reasoning: "Telegram no longer accepts this bot token.",
          metadata: { storeId: s.id, botId: s.tgBotId },
        },
      });
      noteFault("connection", "telegram revoked", s.tenantId);
    }
  }
}

export async function runTelegramTick(now: Date = new Date()): Promise<TickResult> {
  const out = zero();
  if (!telegramEnabled()) return out;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = Date.now() + TIME_BOX_MS;
    await Promise.race([
      body(now, out, deadline),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, TIME_BOX_MS);
      }),
    ]);
  } catch {
    // A failed tick is retried by the next minute.
  } finally {
    if (timer) clearTimeout(timer);
  }
  return out;
}
