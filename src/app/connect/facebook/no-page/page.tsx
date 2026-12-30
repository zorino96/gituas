import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";

import "@/app/app/app.css";
import { auth } from "@/auth";
import { gmFontVars } from "@/app/app/fonts";
import { dict, dirOf, getLang } from "@/lib/i18n";
import { mcpFlowNext } from "@/lib/i18n/mcp-default";
import { oauthReturnTo } from "@/lib/oauth/return-to";
import { LANG_TO_SITE, sitePath } from "@/lib/site/langs";

const CREATE_PAGE = "https://www.facebook.com/pages/create";
const SUPPORT = "hello@gituas.com";

type Props = { searchParams: Promise<{ next?: string | string[] }> };

/** Where the connect started, only ever one of our own surfaces, and the language of that flow (an AI app's connect is English by default). */
async function context(searchParams: Props["searchParams"]) {
  const { next } = await searchParams;
  const returnTo = oauthReturnTo(Array.isArray(next) ? next[0] : next);
  return { returnTo, lang: await getLang({ mcpFlow: mcpFlowNext(returnTo) }) };
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { lang } = await context(searchParams);
  // next can hold an AI app's personal connect token: like /mcp-link/connect, this page never sends its address on.
  return { title: dict(lang).connectNoPage.metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export const dynamic = "force-dynamic";

/** Facebook sign-in worked but gave us no Page. We cannot know which reason applies, so the person opens the one that fits. */
export default async function FacebookNoPage({ searchParams }: Props) {
  const { returnTo, lang } = await context(searchParams);
  const back = encodeURIComponent(returnTo);
  const session = await auth();
  if (!session?.user?.id) redirect(`/login?next=${encodeURIComponent(`/connect/facebook/no-page?next=${back}`)}`);
  const t = dict(lang);
  const n = t.connectNoPage;
  // The pages a connect link ends on would otherwise read as a finished connect: the way back says what happened.
  const backHref = /^\/(app\/mcp-done|mcp-link\/connect)(\?|$)/.test(returnTo) ? `${returnTo}${returnTo.includes("?") ? "&" : "?"}error=no_pages` : returnTo;

  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <div className="gm-auth">
        <p className="gm-brand kufi">{t.brand}</p>
        <h1 className="gm-title kufi" style={{ marginTop: 12 }}>{n.title}</h1>
        <p className="gm-sub">{n.lead}</p>

        <details className="gm-card">
          <summary>{n.none.q}</summary>
          <div className="gm-fold">
            <p>{n.none.body}</p>
            <a href={CREATE_PAGE} target="_blank" rel="noopener noreferrer" className="gm-btn block">
              {n.none.button}
            </a>
          </div>
        </details>

        <details className="gm-card">
          <summary>{n.portfolio.q}</summary>
          <div className="gm-fold">
            <p>{n.portfolio.intro}</p>
            <ol>
              {n.portfolio.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <p>
              {n.portfolio.still}{" "}
              <a href={`mailto:${SUPPORT}`} className="gm-link" dir="ltr">
                {SUPPORT}
              </a>
            </p>
            <a href={sitePath(LANG_TO_SITE[lang], "/guides/connect-facebook-page-business-portfolio")} target="_blank" rel="noopener" className="gm-btn quiet block">
              {n.portfolio.guide}
            </a>
          </div>
        </details>

        <details className="gm-card">
          <summary>{n.retry.q}</summary>
          <div className="gm-fold">
            <p>{n.retry.body}</p>
          </div>
        </details>

        {/* No ack=1 on these links: that records an ownership confirmation, and nobody was asked for one here. */}
        <div className="gm-stack" style={{ marginTop: 20 }}>
          <a href={`/api/oauth/meta_facebook/start?more=1&next=${back}`} className="gm-btn block" style={{ minHeight: 52 }}>
            {n.again}
          </a>
          <a href={`/api/oauth/meta_instagram/start?next=${back}`} className="gm-btn quiet block" style={{ minHeight: 52 }}>
            {n.instagram}
          </a>
          <a href={backHref} className="gm-btn quiet block" style={{ minHeight: 52 }}>
            {n.back}
          </a>
        </div>
      </div>
    </div>
  );
}
