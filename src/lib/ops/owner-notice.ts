// The three ways the system reaches the platform owner: a thread in the owner's chat (the lasting list), a web push that opens it, and an
// e-mail to OPS_ALERT_EMAIL, else PLATFORM_OWNER_EMAIL.
import { appendMessage, createThread } from "@/lib/chat/store";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/mailer";
import { sendPush } from "@/lib/push/send";

import { platformOwner, type PlatformOwner } from "./platform-owner";
import { within } from "./within";

export const FAULT_THREAD = "هەڵەکانی گیتواس";

export interface ChatNote {
  owner: PlatformOwner;
  threadId: string;
}

/** One after the other, so two first notices do not make two threads. */
let queue: Promise<unknown> = Promise.resolve();

/** Null when there is no platform owner to tell. */
export function noteInChat(content: string): Promise<ChatNote | null> {
  const next = queue.then(async () => {
    const owner = await platformOwner();
    if (!owner) return null;
    const where = { tenantId: owner.tenantId, userId: owner.userId, title: FAULT_THREAD };
    const thread =
      (await db.chatThread.findFirst({ where, orderBy: { createdAt: "asc" }, select: { id: true } })) ??
      (await createThread({ ...where, kind: "shop" }));
    await appendMessage(thread.id, { role: "assistant", content, meta: { source: "fault" } });
    return { owner, threadId: thread.id };
  });
  // A note that never ends must not hold back every later one.
  queue = within(next).catch(() => undefined);
  return next;
}

/** True when at least one device took it. `tag`: a later push of the same kind replaces the earlier one. */
export async function pushOwner(note: ChatNote, body: string, tag: string): Promise<boolean> {
  const url = `/app/assistant/${encodeURIComponent(note.threadId)}`;
  return (await sendPush(note.owner.userId, { title: "گیتواس: هەڵە", body: body.slice(0, 300), url, tag })) > 0;
}

export async function mailOwner(subject: string, text: string): Promise<"sent" | "failed" | "nobody"> {
  const to = process.env.OPS_ALERT_EMAIL?.trim() || process.env.PLATFORM_OWNER_EMAIL?.trim();
  if (!to) return "nobody";
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const { ok } = await sendEmail({
    to,
    subject,
    text,
    html: `<!doctype html><html lang="ckb" dir="rtl"><body style="margin:0;padding:24px;font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.8"><div style="white-space:pre-wrap">${safe}</div></body></html>`,
  });
  return ok ? "sent" : "failed";
}

/** The shop's name, else the workspace's. Only for the owner's own chat. */
export async function shopName(tenantId: string): Promise<string> {
  const store = await db.store.findFirst({ where: { tenantId, name: { not: "" } }, select: { name: true } });
  if (store?.name) return store.name;
  return (await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name ?? "";
}
