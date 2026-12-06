import "@/app/app/app.css";
import { gmFontVars } from "@/app/app/fonts";
import { LangSwitch } from "@/app/app/lang-switch";
import { dirOf, getLang, type Lang } from "@/lib/i18n";
import { LangProvider } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";

/** The frame of the personal-link pages: one centred card, phone first, RTL by language. Nothing here reads the link. */
export async function linkShell(render: (lang: Lang) => Promise<React.ReactNode> | React.ReactNode): Promise<React.ReactElement> {
  const lang = await getLang({ mcpFlow: true });
  const body = await render(lang);
  return (
    <div className={`gm ${gmFontVars}`} dir={dirOf(lang)} lang={lang}>
      <LangProvider lang={lang}>
        <LangSwitch mcp />
        <div className="gm-auth">
          <div className="gm-card">{body}</div>
        </div>
      </LangProvider>
    </div>
  );
}

/** A friendly page for a link that cannot be used. It says why and shows no data. */
export function linkProblem(lang: Lang, reason: "invalid" | "expired" | "used" | "wrong_user" | "not_allowed"): React.ReactElement {
  const b = mcpWords(lang).back;
  return <p className="gm-hint">{reason === "expired" ? b.expired : reason === "used" ? b.used : reason === "not_allowed" ? b.notAllowed : b.invalid}</p>;
}
