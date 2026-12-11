// The two pushes of a chat turn: "finished" (the screen was gone) and "needs your approval" (a card waits). Short, generic, in the
// person's language. It carries the thread's own title only: never a message, a tool result, a customer's text or a secret.

import type { Lang } from "@/lib/i18n/lang";
import { choiceOfCard } from "@/lib/chat/store";
import { db } from "@/lib/db";
import { hasButtons } from "./decide";
import { sendPush, type DecideInfo, type PushPayload } from "./send";
import { signDecideToken } from "./token";

export type NotifyKind = "done" | "approval" | "job";

const TEXT: Record<NotifyKind, Record<Lang, string>> = {
  done: { ckb: "وەڵامەکە تەواو بوو", ar: "اكتمل الرد", en: "The answer is ready" },
  approval: { ckb: "پێویستی بە پەسەندکردنی تۆیە", ar: "يحتاج إلى موافقتك", en: "Needs your approval" },
  job: { ckb: "کارەکەت تەواو بوو", ar: "انتهى عملك", en: "Your job has finished" },
};
const BUTTONS: Record<Lang, DecideInfo["labels"]> = {
  ckb: {
    confirm: "پەسەندکردن",
    cancel: "ڕەتکردنەوە",
    approved: "پەسەندکرا",
    declined: "ڕەتکرایەوە",
    failed: "ئەپەکە بکەرەوە بۆ بینینی ئەنجامەکە",
  },
  ar: {
    confirm: "موافقة",
    cancel: "رفض",
    approved: "تمت الموافقة",
    declined: "تم الرفض",
    failed: "افتح التطبيق لمعرفة ما حدث",
  },
  en: { confirm: "Approve", cancel: "Decline", approved: "Approved", declined: "Declined", failed: "Open the app to see what happened" },
};
const FALLBACK_TITLE: Record<Lang, string> = { ckb: "گیتواس", ar: "Gituas", en: "Gituas" };

/** One push per thread per this long (a turn that ends twice in a minute is one ping). */
export const PUSH_GAP_MS = 60_000;

export interface NotifyDeps {
  send: (userId: string, payload: PushPayload, opts: { tenantId: string }) => Promise<number>;
  now: () => number;
  /**
   * The Approve / Decline buttons for this thread: only when exactly ONE card waits for this person and it is not a high-risk one
   * (a message to someone, a standing order, a deletion open the app instead). Returns nothing when buttons are not possible.
   */
  decide?: (who: { userId: string; tenantId: string; lang: Lang }, thread: { id: string }) => Promise<DecideInfo | undefined>;
}

/** The buttons of the one waiting card of a thread (the pure part, so a test can call it with rows). */
export function decideInfoFor(
  rows: { id: string; risk: string; expiresAt: Date }[],
  who: { userId: string; tenantId: string; lang: Lang },
  nowMs: number,
): DecideInfo | undefined {
  const open = rows.filter((r) => r.expiresAt.getTime() > nowMs);
  if (open.length !== 1 || !hasButtons(open[0].risk)) return undefined;
  const r = open[0];
  const s = { runId: r.id, userId: who.userId, tenantId: who.tenantId };
  try {
    return {
      runId: r.id,
      confirm: signDecideToken({ ...s, action: "confirm" }, r.expiresAt.getTime(), nowMs),
      cancel: signDecideToken({ ...s, action: "cancel" }, r.expiresAt.getTime(), nowMs),
      labels: BUTTONS[who.lang],
    };
  } catch {
    return undefined; // no AUTH_SECRET: no buttons, the notification still opens the thread
  }
}

const realDeps: NotifyDeps = {
  send: (u, p, o) => sendPush(u, p, o),
  now: Date.now,
  decide: async (who, thread) => {
    const rows = await db.chatRun.findMany({
      where: { threadId: thread.id, tenantId: who.tenantId, userId: who.userId, status: "PROPOSED", expiresAt: { gt: new Date() } },
      select: { id: true, risk: true, expiresAt: true, card: true },
      take: 3,
    });
    // A card that asks which model to make a picture or video with needs the person's tap on one option: a plain Approve cannot answer it, so it gets no buttons (like a high-risk card).
    return decideInfoFor(rows.map(({ card, ...r }) => (choiceOfCard(card) ? { ...r, risk: "outbound" } : r)), who, Date.now());
  },
};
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
    const payload = notifyPayload(kind, thread, who.lang);
    if (kind === "approval" && deps.decide) {
      const decide = await deps.decide(who, thread).catch(() => undefined);
      if (decide) payload.decide = decide;
    }
    await deps.send(who.userId, payload, { tenantId: who.tenantId });
    return true;
  } catch {
    return false;
  }
}
