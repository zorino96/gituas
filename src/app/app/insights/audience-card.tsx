import { AUDIENCE_MIN_FOLLOWERS, regionName, type IgBreakdown, type IgDemographics } from "@/lib/publishers/instagram-audience";
import type { Dict, Lang } from "@/lib/i18n";

type Audience = Dict["insights"]["audience"];
type Pct = (share: number) => string;

/** A ranked list of shares (ages, cities, countries), biggest first as Meta sent it. */
function Ranked({ heading, rows, pct }: { heading: string; rows: { key: string; label: string; share: number }[]; pct: Pct }) {
  if (rows.length === 0) return null;
  return (
    <>
      <p className="gm-hint" style={{ margin: "8px 0 2px" }}>
        {heading}
      </p>
      {rows.map((r) => (
        <div key={r.key} className="gm-rank">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="gm-time" dir="auto" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {r.label}
            </div>
          </div>
          <b>{pct(r.share)}</b>
        </div>
      ))}
    </>
  );
}

/** One audience: the women / men split, then age, city and country shares. */
function Block({ title, b, a, lang }: { title: string; b: IgBreakdown; a: Audience; lang: Lang }) {
  const pct: Pct = (share) => a.percent(Math.round(share * 100));
  return (
    <div style={{ marginTop: 10 }}>
      <p className="gm-sec" style={{ marginTop: 0 }}>
        {title}
      </p>
      {b.women !== null && b.men !== null && (
        <div className="gm-row" style={{ gap: 12 }}>
          <span>
            {a.women} <b>{pct(b.women)}</b>
          </span>
          <span>
            {a.men} <b>{pct(b.men)}</b>
          </span>
        </div>
      )}
      <Ranked heading={a.ages} rows={b.ages.map((r) => ({ key: r.range, label: r.range, share: r.share }))} pct={pct} />
      <Ranked heading={a.cities} rows={b.cities.map((c) => ({ key: c.name, label: c.name, share: c.share }))} pct={pct} />
      <Ranked heading={a.countries} rows={b.countries.map((c) => ({ key: c.code, label: regionName(c.code, lang), share: c.share }))} pct={pct} />
    </div>
  );
}

/**
 * The audience section of the insights page. Under AUDIENCE_MIN_FOLLOWERS Meta shows no follower demographics,
 * so the page says why rather than an empty card; an engaged audience that Meta withheld says what it needs.
 */
export function AudienceCard({ data, followers, lang, t }: { data: IgDemographics | null; followers: number | undefined; lang: Lang; t: Dict }) {
  const a = t.insights.audience;
  const few = followers !== undefined && followers < AUDIENCE_MIN_FOLLOWERS;
  const shown = !!data && (!!data.followers || !!data.engaged);
  return (
    <>
      <p className="gm-sec">{a.sec}</p>
      <div className="gm-card">
        {few ? (
          <p className="gm-sub" style={{ margin: 0 }}>
            {a.fewFollowers(AUDIENCE_MIN_FOLLOWERS, followers ?? 0)}
          </p>
        ) : data?.followers ? (
          <Block title={a.followers} b={data.followers} a={a} lang={lang} />
        ) : (
          <p className="gm-note" style={{ margin: 0 }}>
            {a.failed}
          </p>
        )}
        {data?.engaged ? (
          <Block title={a.engaged} b={data.engaged} a={a} lang={lang} />
        ) : (
          <p className="gm-note" style={{ margin: "10px 0 0" }}>
            {a.engagedFew}
          </p>
        )}
        {shown && (
          <p className="gm-hint" style={{ margin: "10px 0 0" }}>
            {a.top45}
          </p>
        )}
      </div>
    </>
  );
}
