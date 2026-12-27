"use client";

import { useState, useTransition } from "react";

import { TIKTOK_ADS_MANAGER_URL } from "@/lib/ads/tiktok-config";
import { parseTikTokPostUrl, planReasons } from "@/lib/ads/tiktok-brief";
import { briefRows } from "@/lib/ads/tiktok-view";
import type { PublishedTikTok } from "@/lib/ads/tiktok-boost";
import type { CampaignView } from "@/lib/ads/tiktok-create";
import { boostUncapped } from "@/lib/boost/caps";
import type { SavedTikTokBrief } from "@/lib/boost/cache";
import { useLang, useT } from "@/lib/i18n/client";
import { tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { kuDateTime } from "../format";
import { useZone } from "../zone-context";
import { tiktokBriefAction } from "./actions";
import { TikTokCampaignList, TikTokCreate } from "./tiktok-create";

export interface TikTokSectionProps {
  /** The TikTok posts Gituas published (TikTok gives an id, not a link, for those). */
  posts: PublishedTikTok[];
  /** The plans already written, by key (TT:<post id>). */
  saved: Record<string, SavedTikTokBrief>;
  /** Hint at connecting TikTok Ads in Settings (the app is set up here and the shop has not connected one). */
  adsHint: boolean;
  /** Analyses left today (shared with the post analyses above) and the way to tell the page when it changes. */
  left: number;
  onLeft: (n: number) => void;
  /** Stage 2: this workspace may create (paused) campaigns at TikTok (gate open, owner, ad account connected). Decided on the server. */
  createEnabled?: boolean;
  /** The connected TikTok ad account, when there is one. */
  adAccount?: { id: string; name: string } | null;
  /** The last campaigns Gituas created for this workspace (stage 2). */
  campaigns?: CampaignView[];
}

/** Boost a TikTok post: pick one Gituas published or paste a link; the AI writes the plan the person enters in TikTok Ads Manager. */
export function TikTokSection({ posts, saved, adsHint, left, onLeft, createEnabled = false, adAccount = null, campaigns = [] }: TikTokSectionProps) {
  const t = useT();
  const zone = useZone();
  const lang = useLang();
  const w = tiktokAdsWords(lang).boost;
  const [pending, start] = useTransition();
  const [picked, setPicked] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [about, setAbout] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState(saved);
  const [shown, setShown] = useState<string | null>(null);
  const [made, setMade] = useState<CampaignView[]>(campaigns);
  const canCreate = createEnabled && !!adAccount;

  const ready = picked !== null || link.trim() !== "";
  const current = shown ? plans[shown] : null;
  // "Write it again" only when the plan on screen is for the post that is chosen now; any other post is a new plan.
  const parsed = !picked && link.trim() ? parseTikTokPostUrl(link) : null;
  const again = !!current && (picked ? shown === `TT:${picked}` : !!parsed?.ok && current.source.ref === parsed.url);

  function make(force: boolean) {
    setError(null);
    start(async () => {
      try {
        const r = await tiktokBriefAction({ ...(picked ? { post: picked } : { link }), about, force });
        if (!r.ok) return setError(r.error);
        setPlans((p) => ({ ...p, [r.key]: r.saved }));
        setShown(r.key);
        onLeft(r.left);
      } catch {
        setError(tiktokAdsWords(lang).boost.errors.ai);
      }
    });
  }

  return (
    <section aria-labelledby="gm-tt-boost">
      <p className="gm-sec" id="gm-tt-boost">{w.sec}</p>
      <p className="gm-hint">{canCreate ? w.hintCreate : w.hint}</p>
      {!boostUncapped(left) && <p className="gm-hint" style={{ fontWeight: 600 }}>{w.left(left)}</p>}
      {adsHint && <p className="gm-hint">{w.adsNotConnected}</p>}

      <div className="gm-card">
        <p style={{ margin: "0 0 6px", fontWeight: 600 }}>{w.pickTitle}</p>
        {posts.length === 0 ? (
          <p className="gm-hint">{w.noPosts}</p>
        ) : (
          <div className="gm-stack">
            {posts.map((p) => {
              const on = picked === p.id;
              return (
                <div key={p.id} className="gm-row" style={{ gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                  <small className="gm-hint">
                    {w.published(kuDateTime(p.at, t, zone))}
                    {p.account ? ` · ${p.account}` : ""}
                    {plans[`TT:${p.id}`] ? " · ✓" : ""}
                  </small>
                  <div className="gm-row" style={{ gap: 6 }}>
                    {plans[`TT:${p.id}`] && (
                      <button type="button" className="gm-btn small quiet" onClick={() => setShown(`TT:${p.id}`)}>{w.resultTitle}</button>
                    )}
                    <button
                      type="button"
                      className={`gm-btn small ${on ? "" : "quiet"}`}
                      aria-pressed={on}
                      onClick={() => {
                        setPicked(on ? null : p.id);
                        setLink("");
                      }}
                    >
                      {on ? w.chosen : w.useThis}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="gm-field" style={{ marginTop: 12 }}>
          <label htmlFor="tt-link">{w.linkLabel}</label>
          <input
            id="tt-link"
            className="gm-input gm-ltr"
            dir="ltr"
            inputMode="url"
            autoComplete="off"
            value={link}
            placeholder={w.linkPlaceholder}
            onChange={(e) => {
              setLink(e.target.value);
              if (e.target.value) setPicked(null);
            }}
          />
        </div>
        <div className="gm-field">
          <label htmlFor="tt-about">{w.aboutLabel}</label>
          <textarea id="tt-about" className="gm-textarea" dir="auto" rows={3} maxLength={500} value={about} placeholder={w.aboutPlaceholder} onChange={(e) => setAbout(e.target.value)} />
        </div>
        <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="gm-btn" disabled={pending || !ready} onClick={() => make(again)}>
            {pending ? w.working : again ? w.again : w.make}
          </button>
        </div>
        {error && <p className="gm-err" role="alert">{error}</p>}
      </div>

      {current && shown && (
        <PlanCard
          saved={current}
          create={canCreate && adAccount ? { briefKey: shown, advertiserId: adAccount.id, onCreated: (row) => setMade((m) => [row, ...m.filter((x) => x.id !== row.id)].slice(0, 10)) } : null}
        />
      )}
      {canCreate && <TikTokCampaignList campaigns={made} advertiserId={adAccount?.id ?? null} />}
    </section>
  );
}

function PlanCard({ saved, create }: { saved: SavedTikTokBrief; create: { briefKey: string; advertiserId: string; onCreated: (row: CampaignView) => void } | null }) {
  const t = useT();
  const zone = useZone();
  const lang = useLang();
  const w = tiktokAdsWords(lang).boost;
  const rows = briefRows(saved.brief, lang);
  const reasons = planReasons(saved.brief);
  return (
    <div className="gm-card" style={{ marginTop: 10 }}>
      <p style={{ margin: "0 0 2px", fontWeight: 700 }}>{w.resultTitle}</p>
      <small className="gm-hint">{w.savedAt(kuDateTime(saved.at, t, zone))}</small>
      <dl style={{ margin: "10px 0 0", display: "grid", gap: 8 }}>
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="gm-hint" style={{ fontWeight: 600 }}>{r.label}</dt>
            <dd dir="auto" style={{ margin: 0, overflowWrap: "anywhere" }}>{r.value}</dd>
          </div>
        ))}
      </dl>
      {reasons.length > 0 && (
        <>
          <p className="gm-hint" style={{ fontWeight: 600, margin: "10px 0 2px" }}>{w.why}</p>
          <ul dir="auto" style={{ margin: 0, paddingInlineStart: 18 }}>
            {reasons.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </>
      )}
      {saved.dropped.length > 0 && (
        <p className="gm-hint" dir="auto">
          {w.dropped} {saved.dropped.join(", ")}
        </p>
      )}
      <p className="gm-hint" style={{ marginTop: 10 }}>{w.nextSteps}</p>
      <a className="gm-btn small" href={TIKTOK_ADS_MANAGER_URL} target="_blank" rel="noopener noreferrer">
        {w.openAds}
      </a>
      {create && <TikTokCreate key={create.briefKey} briefKey={create.briefKey} advertiserId={create.advertiserId} onCreated={create.onCreated} />}
    </div>
  );
}
