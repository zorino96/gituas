import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import "@/app/app/app.css";
import { auth, googleEnabled } from "@/auth";
import { gmFontVars } from "@/app/app/fonts";
import { LangSwitch } from "@/app/app/lang-switch";
import { dict, dirOf, getLang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { emailEnabled } from "@/lib/mailer";
import { mcpFlowNext } from "@/lib/i18n/mcp-default";
import { cameFromPaying, PAYER_WORDS } from "@/lib/i18n/open-payment-words";
import { safeNext } from "@/lib/safe-next";
import { campaignQuery, SOURCE_COOKIE } from "@/lib/signup-source";
import { LoginCard } from "./login-card";
import { MerchantLogin } from "./merchant-login";
import { loginTitle, productFor } from "./product";

/**
 * Auth.js sets this cookie when a sign-in attempt starts and does not always
 * echo it back as `?callbackUrl=` on failure. Reading it is the only way to
 * recover where a failed attempt started from.
 */
async function callbackCookiePath(): Promise<string | undefined> {
  const jar = await cookies();
  const value = jar.get("__Secure-authjs.callback-url")?.value ?? jar.get("authjs.callback-url")?.value;
  if (!value) return undefined;
  try {
    return pathAndQuery(value);
  } catch {
    return undefined;
  }
}

/** The query goes along: it holds an AI app's sign-in request, a personal link's token or the plan being paid for. */
function pathAndQuery(address: string): string {
  const u = new URL(address, "https://x");
  return u.pathname + u.search;
}

type LoginParams = { next?: string | string[]; callbackUrl?: string | string[]; error?: string };

/** Where to go after signing in, and so which product's sign-in to show. */
async function resolveNext(sp: LoginParams): Promise<string> {
  let callbackUrlPath: string | undefined;
  if (typeof sp.callbackUrl === "string") {
    try {
      callbackUrlPath = pathAndQuery(sp.callbackUrl);
    } catch {
      callbackUrlPath = undefined;
    }
  }
  // Auth.js sends failed sign-in attempts back here with ?error= and, not
  // always, ?callbackUrl=. When neither ?next= nor ?callbackUrl= says where the
  // attempt started, fall back to the callback-url cookie Auth.js set when it
  // began.
  const cookieNext = sp.error && !sp.next && !callbackUrlPath ? await callbackCookiePath() : undefined;
  return safeNext(sp.next ?? callbackUrlPath ?? cookieNext, "/app");
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<LoginParams>;
}): Promise<Metadata> {
  const next = await resolveNext(await searchParams);
  const title = loginTitle(productFor(next), dict(await getLang({ publicSite: true, mcpFlow: mcpFlowNext(next) })));
  // Sign-in pages are not for search results.
  return { robots: { index: false, follow: false }, ...(title ? { title } : {}) };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<LoginParams>;
}) {
  const sp = await searchParams;
  const next = await resolveNext(sp);
  const session = await auth();
  if (session) redirect(next);

  // Merchants (anyone heading into the app) get
  // the Kurdish sign-in with email, Google and sign-up. The operator
  // dashboard keeps its GitHub card.
  const product = productFor(next);
  if (product !== "operator") {
    const mcp = mcpFlowNext(next);
    const lang = await getLang({ publicSite: true, mcpFlow: mcp });
    return (
      <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
        <LangProvider lang={lang}>
          <LangSwitch mcp={mcp} />
          <MerchantLogin
            next={next}
            googleEnabled={googleEnabled}
            resetEnabled={emailEnabled}
            oauthError={sp.error}
            note={cameFromPaying(next) ? PAYER_WORDS[lang] : undefined}
            campaign={campaignQuery((await cookies()).get(SOURCE_COOKIE)?.value)}
          />
        </LangProvider>
      </div>
    );
  }
  return <LoginCard callbackUrl={next} />;
}
