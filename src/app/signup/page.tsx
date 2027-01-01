import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import "@/app/app/app.css";
import { auth, googleEnabled } from "@/auth";
import { gmFontVars } from "@/app/app/fonts";
import { dict, dirOf, getLang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { mcpFlowNext } from "@/lib/i18n/mcp-default";
import { LangSwitch } from "@/app/app/lang-switch";
import { safeNext } from "@/lib/safe-next";
import { campaignQuery, SOURCE_COOKIE } from "@/lib/signup-source";
import { SignupForm } from "./signup-form";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}): Promise<Metadata> {
  const next = safeNext((await searchParams).next, "/app");
  const t = dict(await getLang({ publicSite: true, mcpFlow: mcpFlowNext(next) }));
  return { title: `${t.auth.signup.pageTitle} — ${t.brand}`, robots: { index: false, follow: false } };
}

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next, "/app");
  if (await auth()) redirect(next);
  const mcp = mcpFlowNext(next);
  const lang = await getLang({ publicSite: true, mcpFlow: mcp });
  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <LangProvider lang={lang}>
        <LangSwitch mcp={mcp} />
        <SignupForm next={next} googleEnabled={googleEnabled} campaign={campaignQuery((await cookies()).get(SOURCE_COOKIE)?.value)} />
      </LangProvider>
    </div>
  );
}
