import { notFound } from "next/navigation";

import { getLang } from "@/lib/i18n";
import { emailEnabled } from "@/lib/mailer";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";
import { partnersEnabled } from "@/lib/partners/flag";
import { refLink } from "@/lib/partners/code";
import { qrPath } from "@/lib/partners/qr";
import { currentPartner } from "@/lib/partners/session";
import { partnerStats, type PartnerStats } from "@/lib/partners/stats";
import { PartnerDashboard } from "./dashboard";
import { PartnerLoginForm } from "./login-form";

export const dynamic = "force-dynamic";

/** The partner's page: the sign-in form, or their own numbers. The partner is the one in the session cookie; nothing in the URL or a form picks whose numbers are shown. */
export default async function PartnerPage() {
  if (!partnersEnabled()) notFound();
  const lang = await getLang();
  const partner = await currentPartner();
  if (!partner) return <PartnerLoginForm lang={lang} />;

  let stats: PartnerStats | null = null;
  try {
    stats = await partnerStats(partner.id, new Date(), lang);
  } catch {
    stats = null;
  }
  if (!stats) {
    return (
      <div className="pt-page">
        <p className="gm-note warn" role="alert">{PARTNER_WORDS[lang].dash.loadFailed}</p>
      </div>
    );
  }
  const link = refLink(partner.code);
  return <PartnerDashboard lang={lang} name={partner.name} link={link} qr={qrPath(link)} stats={stats} />;
}
