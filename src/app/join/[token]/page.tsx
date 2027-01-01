import type { Metadata } from "next";
import Link from "next/link";

import "@/app/app/app.css";
import { auth } from "@/auth";
import { gmFontVars } from "@/app/app/fonts";
import { LangSwitch } from "@/app/app/lang-switch";
import { db } from "@/lib/db";
import { dirOf, getLang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { teamWords } from "@/lib/i18n/team-words";
import { peekInvite } from "@/lib/workspace/team";
import { joinScreen, maskEmail, roleKey, signInHrefFor } from "@/lib/workspace/team-ui";
import { AcceptForm } from "./accept-form";

export const dynamic = "force-dynamic";
// The link is the credential: it must not leak through a Referer header, and the page must not be indexed.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * The team invite link. Viewing it does not use it up (peekInvite); accepting is a button, so a link preview in WhatsApp cannot burn it.
 * It lives outside /app on purpose: inside /app a person with no workspace would first be given an empty one of their own.
 */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const lang = await getLang({ publicSite: true });
  const w = teamWords(lang);
  const [seen, session] = await Promise.all([peekInvite(token), auth()]);
  const userId = session?.user?.id;
  const screen = joinScreen({ problem: !seen.ok, signedIn: !!userId });
  const me = screen === "accept" && userId ? await db.user.findUnique({ where: { id: userId }, select: { email: true, name: true } }) : null;

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <LangProvider lang={lang}>
        <LangSwitch />
        <div className="gm-auth">
          <div className="gm-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {!seen.ok ? (
              <p className="gm-hint" role="alert" style={{ margin: 0 }}>
                {w.join.problems[seen.reason]}
              </p>
            ) : (
              <>
                <h1 className="gm-title kufi" style={{ margin: 0 }}>
                  {w.join.title(seen.invite.workspaceName)}
                </h1>
                {seen.invite.inviterName && (
                  <p className="gm-hint" style={{ margin: 0 }}>
                    <bdi>{w.join.invitedBy(seen.invite.inviterName)}</bdi>
                  </p>
                )}
                <p style={{ margin: 0 }}>
                  {w.join.asRole} <b>{w.roles[roleKey(seen.invite.role)]}</b>
                  <br />
                  <span className="gm-hint">{w.roleHelp[roleKey(seen.invite.role)]}</span>
                </p>
                {seen.invite.email && <p className="gm-hint" style={{ margin: 0 }}>{w.join.forEmail(maskEmail(seen.invite.email))}</p>}
                <p className="gm-hint" style={{ margin: 0 }}>{w.join.noPassword}</p>
                {screen === "accept" ? (
                  <AcceptForm token={token} email={me?.email ?? me?.name ?? ""} />
                ) : (
                  <Link href={signInHrefFor(token)} className="gm-btn">
                    {w.join.signIn}
                  </Link>
                )}
              </>
            )}
          </div>
        </div>
      </LangProvider>
    </div>
  );
}
