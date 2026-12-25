import { cookies, headers } from "next/headers";
import { cache } from "react";

import { aiRoomKey, aiRoomOf, roomNotice, type AiRoom } from "@/lib/billing/ai-room";
import { parseDismissed, RENEW_DISMISS_COOKIE } from "@/lib/billing/renew-dismiss";
import { noticesFor, topUpPath } from "@/lib/billing/reminders";
import { renewalItemsOf } from "@/lib/billing/reminders-run";
import type { Lang } from "@/lib/i18n";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";
import { can, type Role } from "@/lib/workspace/roles";

import { RenewalNote } from "./renewal-note";

/** The plans that are near their end or just ended, read once per page request for both banners. A failing read reads as none. */
export const renewalItems = cache(async (tenantId: string) => renewalItemsOf(tenantId).catch(() => []));

/**
 * The notice the banner would show now: the AI is nearly used up or used up and the owner has not closed it. Read once per page
 * request, however many parts of the page ask (the banner, the renewal banner and the trial note).
 */
export const aiRoomNote = cache(async (tenantId: string): Promise<{ room: AiRoom; key: string; dismissed: string } | null> => {
  try {
    const now = new Date();
    const room = await aiRoomOf(tenantId, now);
    if (!room || room.level === "ok") return null;
    // An AI plan that has ended is told by its renewal note, which cannot be closed: never two notes about the AI, never that one lost.
    if (noticesFor(await renewalItems(tenantId), tenantId, now).some((n) => n.product === "AI" && n.phase === "ENDED")) return null;
    const dismissed = (await cookies()).get(RENEW_DISMISS_COOKIE)?.value ?? "";
    const key = aiRoomKey(room, now, tenantId);
    return parseDismissed(dismissed).has(key) ? null : { room, key, dismissed };
  } catch {
    return null;
  }
});

/** The banner above every shop screen when the AI is nearly used up or used up, for the people who may pay. A failure only hides it. */
export async function AiRoomBanner({ tenantId, role, lang }: { tenantId: string; role: Role; lang: Lang }) {
  if (!can(role, "billing")) return null;
  const note = await aiRoomNote(tenantId);
  if (!note) return null;
  const n = roomNotice(note.room, lang, tenantId);
  const w = RENEW_WORDS[lang];
  // A paid plan's first button is the top-up already, so it gets no second one when there is nothing to renew.
  const second = n.second ?? (note.room.plan ? undefined : { label: w.topUp, path: topUpPath(tenantId) });
  return (
    <RenewalNote
      key={note.key}
      noteKey={note.key}
      title={n.title}
      hint={n.body}
      href={n.button.path}
      renew={n.button.label}
      second={second && { href: second.path, label: second.label }}
      dismiss={w.dismiss}
      dismissible
      dismissed={note.dismissed}
    />
  );
}

/** Whether this viewer sees "Your AI is used up" above this page (the frame shows no banner on the billing screens). */
export async function bannerSaysUsedUp(tenantId: string): Promise<boolean> {
  const path = (await headers()).get("x-gituas-next") ?? "";
  if (path.startsWith("/app/billing")) return false;
  const { currentWorkspace } = await import("./data");
  const ws = await currentWorkspace();
  if (!ws || ws.id !== tenantId || !can(ws.role, "billing")) return false;
  return (await aiRoomNote(tenantId))?.room.level === "out";
}
