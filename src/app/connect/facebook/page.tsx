import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";

import "@/app/app/app.css";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { gmFontVars } from "@/app/app/fonts";
import { dict, dirOf, getLang } from "@/lib/i18n";
import { mcpFlowNext } from "@/lib/i18n/mcp-default";
import { loadPageChoice } from "@/lib/oauth/flow";
import { cancelPageChoiceAction, choosePageAction } from "./actions";
import { ConnectButton } from "./submit-button";

/** Start the Facebook connect again, asking Facebook to show its Page selection, and land where this one would have. */
function morePagesHref(redirectTo: string): string {
  const u = new URL(redirectTo, "https://x");
  return `/api/oauth/meta_facebook/start?more=1&next=${encodeURIComponent(u.pathname + u.search)}`;
}

/** How recent a Facebook connect counts as "this one just worked" when the choice is already used up. */
const JUST_CONNECTED_MS = 15 * 60_000;

/** True when a Facebook Page was connected in the last minutes in a workspace this person owns or belongs to. */
async function justConnected(userId: string): Promise<boolean> {
  const since = new Date(Date.now() - JUST_CONNECTED_MS);
  const n = await db.oAuthCredential
    .count({
      where: {
        provider: "META_FACEBOOK",
        updatedAt: { gte: since },
        tenant: { OR: [{ ownerId: userId }, { memberships: { some: { userId } } }] },
      },
    })
    .catch(() => 0);
  return n > 0;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = dict(await getLang());
  return { title: t.connectFacebook.metaTitle, robots: { index: false, follow: false } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export const dynamic = "force-dynamic";

/** After Facebook sign-in, someone who runs several Pages picks the one to connect. */
export default async function ChooseFacebookPage({ searchParams }: { searchParams: Promise<{ c?: string; error?: string }> }) {
  const { c = "", error } = await searchParams;
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?next=${encodeURIComponent(`/connect/facebook?c=${c}`)}`);
  const choice = await loadPageChoice(c, session.user.id);
  // The choice is used up by a successful connect: a second press or a reload then lands here.
  const done = !choice && (await justConnected(session.user.id));
  // A Page choice made while connecting an AI app belongs to that flow: English unless the person switched inside it.
  const lang = await getLang({ mcpFlow: !!choice && mcpFlowNext(choice.redirectTo) });
  const t = dict(lang);
  const cf = t.connectFacebook;

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <div className="gm-auth">
        <p className="gm-brand kufi">{t.brand}</p>
        {!choice ? (
          <div className="gm-card" style={{ marginTop: 18 }}>
            <p style={{ margin: 0 }}>{done ? cf.done : cf.expired}</p>
            {done && (
              <a href="/" className="gm-btn block" style={{ marginTop: 14 }}>
                {cf.continue}
              </a>
            )}
          </div>
        ) : (
          <>
            <h1 className="gm-title kufi" style={{ marginTop: 12 }}>{cf.title}</h1>
            <p className="gm-sub">{cf.subShop}</p>
            {error && (
              <p className="gm-err" role="alert">
                {cf.error}
              </p>
            )}
            <form action={choosePageAction} className="gm-stack">
              <input type="hidden" name="c" value={c} />
              <p className="gm-hint" style={{ margin: 0 }}>{cf.pickHint}</p>
              <div className="gm-card gm-pagelist">
                {choice.pages.map((p, i) => (
                  <label key={p.id} className="gm-radio">
                    <input type="checkbox" name="page" value={p.id} defaultChecked={i === 0} />
                    {p.business ? (
                      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                        <span dir="auto">{p.name}</span>
                        <span className="gm-hint" style={{ display: "block", margin: 0 }}>
                          {cf.fromPortfolio} <bdi>{p.business}</bdi>
                        </span>
                      </span>
                    ) : (
                      <span dir="auto">{p.name}</span>
                    )}
                  </label>
                ))}
              </div>
              <ConnectButton label={cf.connectSelected} busyLabel={cf.connecting} />
            </form>
            <div className="gm-card" style={{ marginTop: 14 }}>
              <p className="gm-hint" style={{ margin: 0 }}>{cf.missingHint}</p>
              <a href={morePagesHref(choice.redirectTo)} className="gm-btn block" style={{ marginTop: 10 }}>
                {cf.morePages}
              </a>
            </div>
            <form action={cancelPageChoiceAction} style={{ marginTop: 16, textAlign: "center" }}>
              <input type="hidden" name="c" value={c} />
              <button type="submit" className="gm-linkbtn gm-link">
                {cf.cancel}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
