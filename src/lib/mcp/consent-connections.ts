// What each workspace already has connected, for the "Connect your accounts" step of the consent page (a tick and the account name).
import { loadAccountLists } from "@/app/app/data";
import { db } from "@/lib/db";

export type ConnectedKey = "facebook" | "instagram" | "tiktok" | "youtube" | "whatsapp";
/** Per workspace id: the name of the account connected for each platform (absent = not connected). */
export type ConsentConnections = Record<string, Partial<Record<ConnectedKey, string>>>;

/** Enough for any real person; a longer list only means the rest show as not yet connected. */
const MAX_WORKSPACES = 20;

export async function consentConnections(tenantIds: string[]): Promise<ConsentConnections> {
  const ids = tenantIds.slice(0, MAX_WORKSPACES);
  const [lists, stores] = await Promise.all([
    Promise.all(ids.map((id) => loadAccountLists(id).catch(() => null))),
    db.store
      .findMany({ where: { tenantId: { in: ids }, waPhoneNumberId: { not: null } }, orderBy: { createdAt: "asc" }, select: { tenantId: true, name: true, waDisplayPhone: true } })
      .catch(() => []),
  ]);
  const out: ConsentConnections = {};
  ids.forEach((id, i) => {
    const l = lists[i];
    const c: Partial<Record<ConnectedKey, string>> = {};
    if (l) {
      if (l.META_FACEBOOK[0]) c.facebook = l.META_FACEBOOK[0].name;
      if (l.META_INSTAGRAM[0]) c.instagram = l.META_INSTAGRAM[0].name;
      if (l.TIKTOK[0]) c.tiktok = l.TIKTOK[0].name;
      if (l.YOUTUBE[0]) c.youtube = l.YOUTUBE[0].name;
    }
    const wa = stores.find((s) => s.tenantId === id);
    if (wa) c.whatsapp = wa.waDisplayPhone ?? wa.name;
    out[id] = c;
  });
  return out;
}
