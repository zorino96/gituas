// What a connect did not give, said where the connect ends (Settings, the AI app's connect page and consent page).
// No server-only imports: the consent form is a client component.

import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import type { Lang } from "@/lib/i18n/lang";
import type { ConnectGap } from "@/lib/oauth/gaps";

const NAMES: Record<string, string> = { META_FACEBOOK: "Facebook", META_INSTAGRAM: "Instagram", YOUTUBE: "YouTube", TIKTOK_ADS: "TikTok Ads", META_WHATSAPP: "WhatsApp" };

export function GapNotes({ gaps, lang, next }: { gaps: ConnectGap[]; lang: Lang; next: string | null }) {
  if (!gaps.length) return null;
  const w = ENTRY_WORDS[lang];
  return (
    <>
      {gaps.map((g) => {
        const lines = [
          g.movedAway ? w.movedAway : "",
          g.movedHere ? w.movedHere : "",
          g.missing.length ? w.notAllowed(g.missing.map((f) => w.feature[f]).join(w.listSep)) : "",
          g.notSubscribed ? w.notSubscribed : "",
          g.otherAdAccounts ? w.otherAdAccounts(g.otherAdAccounts) : "",
        ].filter(Boolean);
        // WhatsApp connects on its own page, not through the start route. "Works here now" needs no second connect.
        const again = next && g.provider !== "META_WHATSAPP" && (g.movedAway || g.missing.length > 0 || g.notSubscribed || g.otherAdAccounts > 0);
        return (
          <div key={`${g.provider}:${g.accountId}`} className="gm-note warn" role="status" style={{ overflowWrap: "anywhere" }}>
            <strong>
              {NAMES[g.provider] ?? g.provider}: <bdi>{g.name}</bdi>
            </strong>
            {lines.map((l) => (
              <p key={l} style={{ margin: "4px 0 0" }}>{l}</p>
            ))}
            {again ? (
              <a href={`/api/oauth/${g.provider.toLowerCase()}/start?next=${encodeURIComponent(next)}`} className="gm-btn small" style={{ marginTop: 6 }}>
                {w.reconnect}
              </a>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
