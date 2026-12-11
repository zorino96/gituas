import { cookies } from "next/headers";

import { noticesFor, parseDismissed, renewName, RENEW_DISMISS_COOKIE, whenWords } from "@/lib/billing/reminders";
import { renewalItemsOf } from "@/lib/billing/reminders-run";
import type { Lang } from "@/lib/i18n";
import { RENEW_WORDS } from "@/lib/i18n/renew-words";
import { syncUiLang } from "@/lib/i18n/ui-lang";
import { can, type Role } from "@/lib/workspace/roles";

import { RenewalNote } from "./renewal-note";

/**
 * ML-5: the banner above every shop screen when a PAID plan of the workspace ends within 3 days (or ended in the last week). It is
 * computed from the plan dates (no reminder row is needed, so it shows even when e-mail is off). Only for the people who may pay
 * (owner, admin). A failure only hides the banner. The owner opening the app also keeps their language for the reminder e-mails.
 */
export async function RenewalBanner({ tenantId, role, lang, remember = true }: { tenantId: string; role: Role; lang: Lang; remember?: boolean }) {
  if (!can(role, "configure")) return null;
  // Not on the AI-app connect pages (English by default there): that is not the language the owner chose for the shop.
  if (role === "OWNER" && remember) void syncUiLang(tenantId, lang);
  const items = await renewalItemsOf(tenantId).catch(() => []);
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
