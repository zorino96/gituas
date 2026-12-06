// The language an owner uses in the app, kept per shop workspace (TenantUiLang) for the e-mails that are not sent from a request,
// such as the renewal reminders (ML-5). Written when the owner picks a language while signed in, and lazily when the owner opens
// the app in a different language than the stored one. Every function here fails soft: a missing table or a signed-out visitor is
// simply "nothing remembered", and the e-mail then goes out in Sorani, the app's default.

import { db } from "@/lib/db";
import { isLang, type Lang } from "./lang";

/** The signed-in person picked `lang`: remember it for every shop workspace they own. */
export async function rememberUiLang(lang: Lang): Promise<void> {
  if (!isLang(lang)) return;
  try {
    const { auth } = await import("@/auth");
    const userId = (await auth())?.user?.id;
    if (!userId) return;
    const owned = await db.tenant.findMany({ where: { ownerId: userId, kind: "MERCHANT" }, select: { id: true }, take: 50 });
    await Promise.all(
      owned.map((t) => db.tenantUiLang.upsert({ where: { tenantId: t.id }, create: { tenantId: t.id, lang }, update: { lang } })),
    );
  } catch {
    // Nothing remembered; the cookie still carries the choice.
  }
}

/** The owner opened a workspace in `lang`: store it when it is not stored yet or differs. Never throws, never waits for the caller. */
export async function syncUiLang(tenantId: string, lang: Lang): Promise<void> {
  try {
    const row = await db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } });
    if (row?.lang === lang) return;
    await db.tenantUiLang.upsert({ where: { tenantId }, create: { tenantId, lang }, update: { lang } });
  } catch {
    // The table may not exist yet.
  }
}
