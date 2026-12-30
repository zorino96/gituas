import { notFound } from "next/navigation";

import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { OWN_LINKS_WORDS } from "@/lib/i18n/own-links-words";
import { OWN_ENTRY_MAX, OWN_LINKS_MAX } from "@/lib/shop/own-links";
import { can } from "@/lib/workspace/roles";
import { requireWorkspace } from "../data";
import { LinksClient } from "./links-client";

export const dynamic = "force-dynamic";

/**
 * "My links": the owner's own links, phone numbers and @handles. `?add=` (the address an AI app was refused) only fills the field:
 * nothing is saved until the person presses the button, and the address is never opened or followed.
 */
export default async function OwnLinksPage({ searchParams }: { searchParams: Promise<{ add?: string | string[] }> }) {
  const raw = (await searchParams).add;
  // Never cut to the entry limit: a shortened address would look right and be saved. Only an absurd length is bounded.
  const add = (typeof raw === "string" ? raw : "").slice(0, 10 * OWN_ENTRY_MAX);
  const ws = await requireWorkspace(add ? `/app/links?add=${encodeURIComponent(add)}` : "/app/links");
  if (ws.kind !== "MERCHANT") notFound();
  const lang = await getLang();
  const t = OWN_LINKS_WORDS[lang];
  const row = await db.tenant.findUnique({ where: { id: ws.id }, select: { ownLinks: true } });

  return (
    <div className="gm-narrow">
      <h1 className="gm-title">{t.title}</h1>
      <p className="gm-sub">{t.intro} {t.alsoCounted}</p>
      <LinksClient key={`${ws.id}:${add}`} lang={lang} workspaceId={ws.id} canChange={can(ws.role, "configure")} initial={row?.ownLinks ?? []} add={add} max={OWN_LINKS_MAX} entryMax={OWN_ENTRY_MAX} />
    </div>
  );
}
