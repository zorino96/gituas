import { cookies } from "next/headers";

import { noticesFor, parseDismissed, renewName, RENEW_DISMISS_COOKIE, whenWords } from "@/lib/billing/reminders";
import type { Lang } from "@/lib/i18n";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";
import { syncUiLang } from "@/lib/i18n/ui-lang";
import { can, type Role } from "@/lib/workspace/roles";

import { aiRoomNote, renewalItems } from "./ai-room-banner";
import { RenewalNote } from "./renewal-note";

/**
 * ML-5: the banner above every shop screen when a PAID plan of the workspace ends within 3 days (or ended in the last week). It is
 * computed from the plan dates (no reminder row is needed, so it shows even when e-mail is off). Only for the people who may pay
 * (the owner). A failure only hides the banner. The owner opening the app also keeps their language for the reminder e-mails.
 */
export async function RenewalBanner({ tenantId, role, lang, remember = true }: { tenantId: string; role: Role; lang: Lang; remember?: boolean }) {
  if (!can(role, "billing")) return null;
  // Not on the AI-app connect pages (English by default there): that is not the language the owner chose for the shop.
  if (role === "OWNER" && remember) void syncUiLang(tenantId, lang);
  let items = await renewalItems(tenantId);
  // Never two notes about the AI plan at once: while the notice that the AI is nearly used up or used up shows, it wins.
  // Once the plan has ended that notice does not show (ai-room-banner.tsx), so the note here stays. It stays too beside a notice that
  // offers no renewal itself (AiRoom.calendar): else nothing in the app would say that the plan ends tomorrow.
  if (items.some((i) => i.product === "AI")) {
    const shown = await aiRoomNote(tenantId).catch(() => null);
    if (shown && !shown.room.calendar) items = items.filter((i) => i.product !== "AI");
  }
  if (!items.length) return null;
  const raw = (await cookies()).get(RENEW_DISMISS_COOKIE)?.value ?? "";
  const notices = noticesFor(items, tenantId, new Date(), parseDismissed(raw));
  if (!notices.length) return null;
  const w = RENEW_WORDS[lang];
  return (
    <>
      {notices.map((n) => {
        const name = renewName(n, lang);
        const ended = n.phase === "ENDED";
        return (
          <RenewalNote
            key={n.key}
            noteKey={n.key}
            title={ended ? w.bannerEnded(name) : w.bannerEnds(name, whenWords(n.days, lang))}
            hint={ended ? w.bannerEndedHint : w.bannerHint}
            href={n.href}
            renew={w.renew}
            dismiss={w.dismiss}
            dismissible={!ended}
            dismissed={raw}
          />
        );
      })}
    </>
  );
}
