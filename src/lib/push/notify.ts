// The two pushes of a chat turn: "finished" (the screen was gone) and "needs your approval" (a card waits). Short, generic, in the
// person's language. It carries the thread's own title only: never a message, a tool result, a customer's text or a secret.

import type { Lang } from "@/lib/i18n/lang";
import { sendPush, type PushPayload } from "./send";

export type NotifyKind = "done" | "approval" | "job";

const TEXT: Record<NotifyKind, Record<Lang, string>> = {
  done: { ckb: "وەڵامەکە تەواو بوو", ar: "اكتمل الرد", en: "The answer is ready" },
  approval: { ckb: "پێویستی بە پەسەندکردنی تۆیە", ar: "يحتاج إلى موافقتك", en: "Needs your approval" },
  job: { ckb: "کارەکەت تەواو بوو", ar: "انتهى عملك", en: "Your job has finished" },
};
const FALLBACK_TITLE: Record<Lang, string> = { ckb: "گیتواس", ar: "Gituas", en: "Gituas" };

/** One push per thread per this long (a turn that ends twice in a minute is one ping). */
export const PUSH_GAP_MS = 60_000;

export interface NotifyDeps {
  send: (userId: string, payload: PushPayload, opts: { tenantId: string }) => Promise<number>;
  now: () => number;
}

const realDeps: NotifyDeps = { send: (u, p, o) => sendPush(u, p, o), now: Date.now };
const lastSent = new Map<string, number>();

/** For tests: forget what was sent. */
export const resetNotifyGate = () => lastSent.clear();

/** What the notification says (pure, so a test can check that nothing else goes in). */
export function notifyPayload(kind: NotifyKind, thread: { id: string; title: string }, lang: Lang): PushPayload {
  const name = thread.title.replace(/\s+/g, " ").trim().slice(0, 60);
  return { title: name || FALLBACK_TITLE[lang], body: TEXT[kind][lang], url: `/app/assistant/${encodeURIComponent(thread.id)}`, tag: thread.id };
}

/**
 * Tells the person a run ended while their screen was not listening. Never throws and never waits for anything that could fail the turn.
 * Returns whether a push was handed to the sender.
 */
export async function notifyTurn(
  who: { userId: string; tenantId: string; lang: Lang },
  thread: { id: string; title: string },
  kind: NotifyKind,
  deps: NotifyDeps = realDeps,
): Promise<boolean> {
  try {
    const now = deps.now();
    const key = `${who.userId}:${thread.id}`;
    const last = lastSent.get(key);
    if (last !== undefined && now - last < PUSH_GAP_MS) return false;
    lastSent.set(key, now);
    if (lastSent.size > 500) for (const [k, t] of lastSent) if (now - t >= PUSH_GAP_MS) lastSent.delete(k);
    await deps.send(who.userId, notifyPayload(kind, thread, who.lang), { tenantId: who.tenantId });
    return true;
  } catch {
    return false;
  }
}
