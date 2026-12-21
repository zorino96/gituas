import { notFound } from "next/navigation";

import "@/app/partner/partner.css";
import { auth } from "@/auth";
import { getLang } from "@/lib/i18n";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import { refLink } from "@/lib/partners/code";
import { ownerEarnings, type PartnerEarnings } from "@/lib/partners/earnings";
import { isPlatformOwnerUser } from "@/lib/partners/owner";
import { ownerOverview, type OwnerOverview } from "@/lib/partners/stats";
import { PartnersClient } from "./partners-client";

export const dynamic = "force-dynamic";

/** The owner's partner list: every partner with their numbers, and the form to add one. Anyone else (and everyone while the flag is off) gets a 404. */
export default async function OwnerPartnersPage() {
  const session = await auth();
  if (!(await isPlatformOwnerUser(session?.user?.id))) notFound();
  const lang = await getLang();

  let overview: OwnerOverview | null = null;
  try {
    overview = await ownerOverview();
  } catch {
    overview = null;
  }
  if (!overview) {
    return (
      <div className="gm-narrow">
        <h1 className="gm-title">{PARTNER_WORDS[lang].owner.title}</h1>
        <p className="gm-note warn" role="alert">{PARTNER_WORDS[lang].owner.loadFailed}</p>
      </div>
    );
  }
  // The commission is its own read: if it fails the counts still show, and the page says so.
  let earnings: Map<string, PartnerEarnings> | null = null;
  try {
    earnings = await ownerEarnings(overview.partners.map((p) => p.id), new Date(), lang);
  } catch {
    earnings = null;
  }
  const rows = overview.partners.map((p) => ({
    id: p.id,
    name: p.name,
    email: p.email,
    code: p.code,
    active: p.active,
    link: refLink(p.code),
    clicks: p.clicks,
    signups: p.signups,
    paidCustomers: p.paidCustomers,
    paidIqd: p.paidIqd,
    earnings: earnings?.get(p.id) ?? null,
  }));
  return <PartnersClient lang={lang} rows={rows} totals={overview.totals} earningsFailed={earnings === null} />;
}
