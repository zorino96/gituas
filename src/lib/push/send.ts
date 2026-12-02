// Sends a Web Push to every browser a person has subscribed. A failure never throws: the caller (a finished run) must not break.

import webpush from "web-push";

import { db } from "@/lib/db";
import { pushConfig, type PushConfig } from "./vapid";

export interface PushPayload {
  title: string;
  body: string;
  /** A path inside the app (/app/assistant/<id>); the notification opens it. */
  url: string;
  /** A notification with the same tag replaces the earlier one. */
  tag?: string;
  /** A waiting card the notification can approve or decline: one token per action, bound to that run (token.ts). */
  decide?: DecideInfo;
}

export interface DecideInfo {
  runId: string;
  confirm: string;
  cancel: string;
  /** Button names and the words for the result, in the person's language (the service worker has no dictionary). */
  labels: { confirm: string; cancel: string; approved: string; declined: string; failed: string };
}

export interface StoredSub {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What sendPush needs from the outside; tests bring fakes. */
export interface PushDeps {
  config: () => PushConfig | null;
  list: (userId: string, tenantId?: string) => Promise<StoredSub[]>;
  /** Sends one message; resolves with the push service's status code (201 = accepted) or rejects with an error carrying statusCode. */
  deliver: (cfg: PushConfig, sub: StoredSub, body: string) => Promise<number>;
  remove: (id: string) => Promise<void>;
  ok: (id: string) => Promise<void>;
  fail: (id: string) => Promise<void>;
}

export const GONE = [404, 410];
/** A browser that keeps failing for other reasons is dropped after this many tries in a row. */
export const MAX_FAILS = 8;

const realDeps: PushDeps = {
  config: () => pushConfig(),
  list: (userId, tenantId) =>
    db.pushSubscription.findMany({ where: { userId, ...(tenantId ? { tenantId } : {}) }, select: { id: true, endpoint: true, p256dh: true, auth: true }, take: 20 }),
  async deliver(cfg, sub, body) {
    const res = await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, {
      vapidDetails: { subject: cfg.subject, publicKey: cfg.publicKey, privateKey: cfg.privateKey },
      TTL: 3600,
    });
    return res.statusCode;
  },
  async remove(id) {
    await db.pushSubscription.deleteMany({ where: { id } });
  },
  async ok(id) {
    await db.pushSubscription.updateMany({ where: { id }, data: { lastOkAt: new Date(), failCount: 0 } });
  },
  async fail(id) {
    const row = await db.pushSubscription.update({ where: { id }, data: { failCount: { increment: 1 } }, select: { failCount: true } }).catch(() => null);
    if (row && row.failCount >= MAX_FAILS) await db.pushSubscription.deleteMany({ where: { id } });
  },
};

const statusOf = (e: unknown): number => {
  const code = (e as { statusCode?: unknown } | null)?.statusCode;
  return typeof code === "number" ? code : 0;
};

/**
 * Tells every subscribed browser of `userId` (of one workspace when `tenantId` is given). Returns how many were accepted.
 * 404/410 from the push service means the browser unsubscribed: that row is deleted. Nothing here logs the keys or the payload.
 */
export async function sendPush(userId: string, payload: PushPayload, opts: { tenantId?: string } = {}, deps: PushDeps = realDeps): Promise<number> {
  try {
    const cfg = deps.config();
    if (!cfg) return 0;
    const subs = await deps.list(userId, opts.tenantId);
    const body = JSON.stringify({ title: payload.title, body: payload.body, url: payload.url, tag: payload.tag, decide: payload.decide });
    let sent = 0;
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await deps.deliver(cfg, sub, body);
          sent += 1;
          await deps.ok(sub.id);
        } catch (e) {
          try {
            if (GONE.includes(statusOf(e))) await deps.remove(sub.id);
            else await deps.fail(sub.id);
          } catch {
            // bookkeeping only
          }
        }
      }),
    );
    return sent;
  } catch {
    return 0;
  }
}
