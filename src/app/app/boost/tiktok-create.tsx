"use client";

// Stage 2 of TikTok Ads on the Boost page: from the plan on screen, create the campaign at TikTok, PAUSED. Edit (budget in US
// dollars, days, places, ages, the post) -> one confirm screen with the exact numbers -> Create (paused) -> the result
// with a button to TikTok Ads Manager. There is no switch-on here: the owner does that in Ads Manager. Shown only when the server
// says the gate is open for this workspace and an ad account is connected.

import { useState, useTransition } from "react";

import { adsManagerUrl } from "@/lib/ads/tiktok-config";
import type { CampaignView, FormDefaults } from "@/lib/ads/tiktok-create";
import { budgetShown, termsLines } from "@/lib/ads/tiktok-create-view";
import { AGE_BANDS, LOCATIONS, OBJECTIVES, labelsOf } from "@/lib/ads/tiktok-catalogue";
import { usdToIqd } from "@/lib/ads/tiktok-limits";
import type { TikTokCampaignTerms } from "@/lib/ads/tiktok-terms";
import { useLang } from "@/lib/i18n/client";
import { shownName, tiktokAdsWords } from "@/lib/i18n/tiktok-ads-words";
import { formatMoney } from "@/lib/shop/money";
import { createTikTokCampaignAction, prepareTikTokCampaignAction } from "./actions";

type Step = "closed" | "edit" | "confirm" | "done";
type Prepared = { terms: TikTokCampaignTerms; hash: string; nonce: string };
/** The goals Gituas creates (Traffic needs a website and is finished in Ads Manager). */
const GOALS = labelsOf(OBJECTIVES).filter((o) => o !== "Traffic");

export function TikTokCreate({ briefKey, advertiserId, onCreated }: { briefKey: string; advertiserId: string; onCreated: (row: CampaignView) => void }) {
  const lang = useLang();
  const w = tiktokAdsWords(lang);
  const c = w.create;
  const [pending, start] = useTransition();
  const [step, setStep] = useState<Step>("closed");
  const [form, setForm] = useState<FormDefaults | null>(null);
  const [code, setCode] = useState("");
  const [identityId, setIdentityId] = useState("");
  const [identities, setIdentities] = useState<{ id: string; name: string }[]>([]);
  const [needGoal, setNeedGoal] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; ok: boolean } | null>(null);

  const edits = (f: FormDefaults | null) =>
    f ? { daily: f.daily, days: f.days, places: f.places, ages: f.ages, objective: f.objective, ...(code.trim() ? { adCode: code.trim() } : {}), ...(identityId ? { identityId } : {}) } : undefined;

  function prepare(withEdits: boolean) {
    setError(null);
    start(async () => {
      try {
        const r = await prepareTikTokCampaignAction({ briefKey, edits: withEdits ? edits(form) : undefined });
        if (r.ok) {
          setForm(r.form);
          setPrepared({ terms: r.terms, hash: r.hash, nonce: r.nonce });
          setNeedGoal((n) => n || r.form.objective === "Traffic");
          setStep(withEdits ? "confirm" : "edit");
          return;
        }
        // An error found before the ad account was read carries no rate: keep the one already known.
        const next = r.form;
        if (next) setForm((prev) => ({ ...next, iqdPerUsd: next.iqdPerUsd ?? prev?.iqdPerUsd }));
        if (r.identities?.length) setIdentities(r.identities);
        if (r.code === "traffic") setNeedGoal(true);
        setError(r.error);
        if (r.form) setStep("edit");
      } catch {
        setError(c.errors.server);
      }
    });
  }

  function create() {
    if (!prepared) return;
    setError(null);
    start(async () => {
      try {
        const r = await createTikTokCampaignAction({ briefKey, edits: edits(form), nonce: prepared.nonce, hash: prepared.hash });
        if (r.ok) {
          setDone({ text: r.text, ok: true });
          setStep("done");
          onCreated(r.row);
          return;
        }
        if ("fresh" in r && r.fresh) {
          // Something changed at TikTok: the new numbers are shown for a fresh confirmation; nothing was created.
          setPrepared({ terms: r.fresh.terms, hash: r.fresh.hash, nonce: r.fresh.nonce });
          setForm(r.fresh.form);
          setError(r.error);
          return;
        }
        if ("row" in r && r.row) {
          setDone({ text: r.error, ok: false });
          setStep("done");
          onCreated(r.row);
          return;
        }
        setError(r.error);
      } catch {
        setError(c.errors.unsure);
      }
    });
  }

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  if (step === "closed") {
    return (
      <div style={{ marginTop: 10 }}>
        <button type="button" className="gm-btn small" disabled={pending} onClick={() => prepare(false)}>
          {pending ? c.opening : c.button}
        </button>
        {error && <p className="gm-err" role="alert">{error}</p>}
      </div>
    );
  }

  if (step === "done" && done) {
    return (
      <div className="gm-card" style={{ marginTop: 10 }} role="status">
        <p style={{ margin: "0 0 6px", fontWeight: 700 }} dir="auto">{done.ok ? c.resultTitle : c.confirmTitle}</p>
        <p dir="auto" style={{ margin: "0 0 8px", overflowWrap: "anywhere" }} className={done.ok ? undefined : "gm-err"}>{done.text}</p>
        <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <a className="gm-btn small" href={adsManagerUrl(advertiserId)} target="_blank" rel="noopener noreferrer">{c.openManager}</a>
          {!done.ok && (
            // Back to the form: the next Review gets a new nonce, so a retry is a new attempt (never a replay of this one).
            <button type="button" className="gm-btn small quiet" onClick={() => { setPrepared(null); setDone(null); setError(null); setStep("edit"); }}>{c.back}</button>
          )}
        </div>
      </div>
    );
  }

  if (step === "confirm" && prepared) {
    return (
      <div className="gm-card" style={{ marginTop: 10 }}>
        <p style={{ margin: "0 0 6px", fontWeight: 700 }}>{c.confirmTitle}</p>
        {prepared.terms.post.cover && (
          // eslint-disable-next-line @next/next/no-img-element -- TikTok's own signed cover link, shown as is.
          <img src={prepared.terms.post.cover} alt="" width={72} height={128} style={{ objectFit: "cover", borderRadius: 6, float: "inline-end" }} referrerPolicy="no-referrer" />
        )}
        <dl style={{ margin: 0, display: "grid", gap: 8 }}>
          {termsLines(prepared.terms, lang).map((l, i) => (
            <div key={i}>
              <dt className="gm-hint" style={{ fontWeight: 600 }}>{l.label}</dt>
              <dd dir="auto" style={{ margin: 0, overflowWrap: "anywhere", fontWeight: l.label === c.most ? 700 : undefined }}>{l.value}</dd>
            </div>
          ))}
        </dl>
        <p style={{ margin: "10px 0", fontWeight: 600 }}>{c.pausedNote}</p>
        <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="gm-btn" disabled={pending} onClick={create}>{pending ? c.creating : c.create}</button>
          <button type="button" className="gm-btn quiet" disabled={pending} onClick={() => setStep("edit")}>{c.back}</button>
        </div>
        {error && <p className="gm-err" role="alert">{error}</p>}
      </div>
    );
  }

  // Edit step.
  const f = form;
  return (
    <div className="gm-card" style={{ marginTop: 10 }}>
      <p style={{ margin: "0 0 6px", fontWeight: 700 }}>{c.editTitle}</p>
      {f && (
        <>
          {needGoal && (
            <div className="gm-field">
              <label htmlFor="tt-goal">{c.goal}</label>
              <select id="tt-goal" className="gm-input" value={GOALS.includes(f.objective) ? f.objective : ""} onChange={(e) => setForm({ ...f, objective: e.target.value })}>
                <option value="" disabled>—</option>
                {GOALS.map((g) => (
                  <option key={g} value={g}>{shownName(w.names.objective, g, lang)}</option>
                ))}
              </select>
            </div>
          )}
          <div className="gm-row" style={{ gap: 12, flexWrap: "wrap" }}>
            <div className="gm-field">
              <label htmlFor="tt-daily">{`${c.daily} (${f.currency})`}</label>
              <input id="tt-daily" className="gm-input gm-ltr" dir="ltr" type="number" inputMode="decimal" min={1} step={1} value={Number.isFinite(f.daily) ? f.daily : ""} onChange={(e) => setForm({ ...f, daily: e.target.value === "" ? NaN : Number(e.target.value) })} />
            </div>
            <div className="gm-field">
              <label htmlFor="tt-days">{c.days}</label>
              <input id="tt-days" className="gm-input gm-ltr" dir="ltr" type="number" inputMode="numeric" min={1} max={30} step={1} value={Number.isFinite(f.days) ? f.days : ""} onChange={(e) => setForm({ ...f, days: e.target.value === "" ? NaN : Math.round(Number(e.target.value)) })} />
            </div>
          </div>
          {Number.isFinite(f.daily) && Number.isFinite(f.days) && f.daily > 0 && f.days > 0 && (
            <p className="gm-hint" style={{ fontWeight: 600 }}>{`${c.most}: ${formatMoney(Math.round(f.daily * 100) * f.days, f.currency, lang)}`}</p>
          )}
          <DinarHint daily={f.daily} days={f.days} rate={f.iqdPerUsd} />
          <fieldset className="gm-field" style={{ border: 0, padding: 0, margin: "8px 0" }}>
            <legend style={{ fontWeight: 600 }}>{c.places}</legend>
            <div className="gm-row" style={{ gap: 10, flexWrap: "wrap" }}>
              {labelsOf(LOCATIONS).map((l) => (
                <label key={l} className="gm-row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={f.places.includes(l)} onChange={() => setForm({ ...f, places: toggle(f.places, l) })} />
                  {shownName(w.names.location, l, lang)}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="gm-field" style={{ border: 0, padding: 0, margin: "8px 0" }}>
            <legend style={{ fontWeight: 600 }}>{c.ages}</legend>
            <div className="gm-row" style={{ gap: 10, flexWrap: "wrap" }}>
              {labelsOf(AGE_BANDS).map((a) => (
                <label key={a} className="gm-row" style={{ gap: 4 }} dir="ltr">
                  <input type="checkbox" checked={f.ages.includes(a)} onChange={() => setForm({ ...f, ages: toggle(f.ages, a) })} />
                  {a}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {identities.length > 1 && (
        <div className="gm-field">
          <label htmlFor="tt-identity">{c.account}</label>
          <select id="tt-identity" className="gm-input" value={identityId} onChange={(e) => setIdentityId(e.target.value)}>
            <option value="">{c.pickAccount}</option>
            {identities.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </div>
      )}
      <div className="gm-field">
        <label htmlFor="tt-code">{c.code}</label>
        <input id="tt-code" className="gm-input gm-ltr" dir="ltr" autoComplete="off" spellCheck={false} maxLength={300} value={code} onChange={(e) => setCode(e.target.value)} />
        <small className="gm-hint">{c.codeHelp}</small>
      </div>
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="gm-btn" disabled={pending || !f} onClick={() => prepare(true)}>{pending ? c.opening : c.review}</button>
        <button type="button" className="gm-btn quiet" disabled={pending} onClick={() => { setStep("closed"); setError(null); }}>{c.back}</button>
      </div>
      {error && <p className="gm-err" role="alert">{error}</p>}
    </div>
  );
}

/** For an ad account billed in dinar: the dinar amounts TikTok will get for the dollars typed. Nothing for a dollar account. */
export function DinarHint({ daily, days, rate }: { daily: number; days: number; rate?: number }) {
  const lang = useLang();
  const c = tiktokAdsWords(lang).create;
  if (!rate || !(daily > 0) || !(days > 0)) return null;
  const iqd = usdToIqd(daily, rate);
  return <p className="gm-hint">{`${c.dinarLabel}: ${c.dinarAmounts(formatMoney(iqd, "IQD", lang), formatMoney(iqd * days, "IQD", lang))}`}</p>;
}

/** The workspace's last create attempts with their state at TikTok. */
export function TikTokCampaignList({ campaigns, advertiserId }: { campaigns: CampaignView[]; advertiserId: string | null }) {
  const lang = useLang();
  const c = tiktokAdsWords(lang).create;
  if (!campaigns.length) return null;
  return (
    <div className="gm-card" style={{ marginTop: 10 }}>
      <p style={{ margin: "0 0 6px", fontWeight: 700 }}>{c.listTitle}</p>
      <div className="gm-stack">
        {campaigns.map((r) => {
          const b = budgetShown(r);
          return (
            <div key={r.id} dir="auto">
              <strong>{c.status[r.status] ?? r.status}</strong>
              <small className="gm-hint">{` · ${r.startDay ?? r.createdAt.slice(0, 10)} · ${c.budgetLine(formatMoney(b.dailyMinor, b.currency, lang), r.days)} · ${c.most}: ${formatMoney(b.totalMinor, b.currency, lang)}`}</small>
              {r.campaignId && <div className="gm-hint gm-ltr" dir="ltr">{c.idsLine(r.campaignId, r.adgroupId ?? "-", r.adId ?? "-")}</div>}
            </div>
          );
        })}
      </div>
      <a className="gm-btn small" style={{ marginTop: 8 }} href={adsManagerUrl(advertiserId)} target="_blank" rel="noopener noreferrer">{c.openManager}</a>
    </div>
  );
}
