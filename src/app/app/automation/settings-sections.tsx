"use client";

import { useId, useState } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { MAIN_CITIES, OTHER_CITIES, type City } from "@/lib/orders/cities";
import { exponentOf, SHOP_CURRENCIES } from "@/lib/shop/money";

import type { ActionResult } from "./actions";
import { SMART_BRIEF_MAX } from "@/lib/shop/brief";
import { SaveMessage, SwitchRow, useSaver, type StoreSettings, type Usage } from "./shared";

type Save = (patch: Partial<StoreSettings>) => Promise<ActionResult>;

/** One city's own delivery fee and time, side by side (they stack on a narrow phone through flex-wrap). */
/** How a fee box asks for its amount: cents or not, and the currency in its hint. */
type FeeBox = { inputMode: "decimal" | "numeric"; placeholder: string };

function CityTerms({ uid, city, fee, time, box, onFee, onTime }: { uid: string; city: City; fee: string; time: string; box: FeeBox; onFee: (v: string) => void; onTime: (v: string) => void }) {
  const a = useT().automation;
  const lang = useLang();
  const name = city[lang];
  return (
    <div className="gm-field">
      <label htmlFor={`${uid}-city-${city.code}`}>{name}</label>
      <div className="gm-row" style={{ gap: 8 }}>
        <input id={`${uid}-city-${city.code}`} className="gm-input gm-ltr" style={{ flex: 1, minWidth: 0 }} {...box} value={fee} onChange={(e) => onFee(e.target.value)} />
        <input className="gm-input" style={{ flex: 1, minWidth: 0 }} placeholder={a.cityTimeShort} aria-label={`${name}: ${a.deliveryTime}`} value={time} maxLength={60} onChange={(e) => onTime(e.target.value)} />
      </div>
    </div>
  );
}

/** Section "نامەی تایبەت و گەیاندن". */
export function DeliverySection({ settings, save }: { settings: StoreSettings; save: Save }) {
  const uid = useId();
  const t = useT();
  const a = t.automation;
  const { pending, message, run } = useSaver();
  const [currency, setCurrency] = useState(settings.deliveryCurrency ?? "IQD");
  const [defaultDm, setDefaultDm] = useState(settings.defaultDm);
  const [deliveryFee, setDeliveryFee] = useState(settings.deliveryFee);
  const [deliveryTime, setDeliveryTime] = useState(settings.deliveryTime);
  const [cityFees, setCityFees] = useState(settings.cityFees);
  const [cityTimes, setCityTimes] = useState(settings.cityTimes);
  // The rows are Iraq's governorates: a shop outside Iraq has one fee, and sees them only while it still has an amount or a time there.
  const abroad = !!settings.chooseCurrency;
  const cityRows = !abroad || Object.keys(settings.cityFees).length + Object.keys(settings.cityTimes).length > 0;
  const box: FeeBox = {
    inputMode: exponentOf(currency) ? "decimal" : "numeric",
    placeholder: currency === "IQD" ? a.cityFeeShort : currency === "USD" ? a.cityFeeShortUsd : a.cityFeeShortIn(currency),
  };
  const feeName = currency === "IQD" ? a.deliveryFee : currency === "USD" ? a.deliveryFeeUsd : a.deliveryFeeIn(currency);

  return (
    <>
      <p className="gm-sec">{a.deliverySec}</p>
      <div className="gm-card gm-stack">
        <div className="gm-field">
          <label htmlFor={`${uid}-dm`}>{a.defaultDm}</label>
          <textarea id={`${uid}-dm`} className="gm-textarea" value={defaultDm} maxLength={1000} onChange={(e) => setDefaultDm(e.target.value)} />
        </div>
        {cityRows && (
          <>
            <p className="gm-sec" style={{ margin: 0 }}>{a.cityFees}</p>
            <small>{a.cityFeesHint}</small>
          </>
        )}
        {settings.chooseCurrency && (
          <div className="gm-field">
            <label htmlFor={`${uid}-currency`}>{t.products.currency}</label>
            <select
              id={`${uid}-currency`}
              className="gm-input gm-ltr"
              value={currency}
              onChange={(e) => {
                // A typed amount is not the same money in another currency: 5000 dinar must never be saved as 5000 dollars.
                // Back on the saved currency, the saved amounts return, so that a slip of the finger does not erase them.
                const back = e.target.value === (settings.deliveryCurrency ?? "IQD");
                setCurrency(e.target.value);
                setDeliveryFee(back ? settings.deliveryFee : "");
                setCityFees(back ? settings.cityFees : {});
              }}
            >
              {SHOP_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="gm-stack">
          {cityRows && MAIN_CITIES.map((c) => (
            <CityTerms key={c.code} uid={uid} city={c} box={box} fee={cityFees[c.code] ?? ""} time={cityTimes[c.code] ?? ""} onFee={(v) => setCityFees((f) => ({ ...f, [c.code]: v }))} onTime={(v) => setCityTimes((f) => ({ ...f, [c.code]: v }))} />
          ))}
          {/* "Other cities" is the shop's one general fee and time: every city left empty pays it. */}
          <div className="gm-field">
            <label htmlFor={`${uid}-fee`}>{cityRows ? a.otherCitiesRow : feeName}</label>
            <div className="gm-row" style={{ gap: 8 }}>
              <input id={`${uid}-fee`} className="gm-input gm-ltr" style={{ flex: 1, minWidth: 0 }} {...box} aria-label={cityRows ? `${a.otherCitiesRow}: ${feeName}` : feeName} value={deliveryFee} onChange={(e) => setDeliveryFee(e.target.value)} />
              <input id={`${uid}-time`} className="gm-input" style={{ flex: 1, minWidth: 0 }} placeholder={a.cityTimeShort} aria-label={cityRows ? `${a.otherCitiesRow}: ${a.deliveryTime}` : a.deliveryTime} value={deliveryTime} maxLength={60} onChange={(e) => setDeliveryTime(e.target.value)} />
            </div>
          </div>
        </div>
        {cityRows && (
          <details open={OTHER_CITIES.some((c) => cityFees[c.code] || cityTimes[c.code])}>
            <summary>{a.moreCities}</summary>
            <div className="gm-stack" style={{ marginTop: 8 }}>
              {OTHER_CITIES.map((c) => (
                <CityTerms key={c.code} uid={uid} city={c} box={box} fee={cityFees[c.code] ?? ""} time={cityTimes[c.code] ?? ""} onFee={(v) => setCityFees((f) => ({ ...f, [c.code]: v }))} onTime={(v) => setCityTimes((f) => ({ ...f, [c.code]: v }))} />
              ))}
            </div>
          </details>
        )}
        <div>
          <button type="button" className="gm-btn" disabled={pending} onClick={() => run(() => save({ defaultDm, deliveryFee, deliveryTime, cityFees, cityTimes, ...(settings.chooseCurrency ? { deliveryCurrency: currency } : {}) }))}>
            {a.save}
          </button>
          <SaveMessage message={message} />
        </div>
      </div>
    </>
  );
}

/** Section "Autopilot": off / prepare only / post to FB+IG, posts per day, and the last prepared post. */
export function AutopilotSection({ settings, save, paid, lastDraft }: { settings: StoreSettings; save: Save; paid: boolean; lastDraft: { caption: string; thumb: string; at: string } | null }) {
  const uid = useId();
  const a = useT().automation;
  const { pending, message, run } = useSaver();
  const [mode, setMode] = useState(settings.autoMode);
  const [perDay, setPerDay] = useState(settings.autoPerDay);
  return (
    <>
      <p className="gm-sec">{a.autoSec}</p>
      <div className="gm-card">
        <p className="gm-hint">{a.autoHint}</p>
        <div className="gm-chips" role="radiogroup" aria-label={a.autoSec}>
          {(["OFF", "DRAFT", "PUBLISH"] as const).map((m) => (
            <button key={m} type="button" role="radio" className="gm-chip" aria-checked={mode === m} aria-pressed={mode === m} disabled={pending} onClick={() => setMode(m)}>
              {a.autoModes[m]}
            </button>
          ))}
        </div>
        {mode === "PUBLISH" && !paid && <p className="gm-note warn">{a.autoPaidOnly}</p>}
        <div className="gm-field" style={{ marginTop: 10 }}>
          <label htmlFor={`${uid}-n`}>{a.autoPerDay}</label>
          <select id={`${uid}-n`} className="gm-input" value={perDay} disabled={pending} onChange={(e) => setPerDay(Number(e.target.value))}>
            {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <button type="button" className="gm-btn" style={{ marginTop: 10 }} disabled={pending} onClick={() => run(() => save({ autoMode: mode, autoPerDay: perDay }))}>
          {a.save}
        </button>
        <SaveMessage message={message} />
        {lastDraft && (
          <div className="gm-post" style={{ marginTop: 12 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lastDraft.thumb} alt="" className="gm-thumb" loading="lazy" />
            <div style={{ minWidth: 0, flex: 1 }}>
              <small className="gm-time">{a.autoLast} · <span className="gm-ltr">{lastDraft.at.slice(0, 10)}</span></small>
              <p style={{ whiteSpace: "pre-line" }}>{Array.from(lastDraft.caption).slice(0, 140).join("")}</p>
              <a href="/app/publish?auto=1" className="gm-link">{a.autoOpen}</a>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** Section "کۆمێنت". */
export function CommentsSection({ settings, save }: { settings: StoreSettings; save: Save }) {
  const uid = useId();
  const a = useT().automation;
  const { pending, message, run } = useSaver();
  const [likeComments, setLikeComments] = useState(settings.likeComments);
  const [autoHideSpam, setAutoHideSpam] = useState(settings.autoHideSpam);
  const [expiryDays, setExpiryDays] = useState(String(settings.expiryDays));
  const [stopBefore, setStopBefore] = useState(settings.stopBefore);

  return (
    <>
      <p className="gm-sec">{a.commentsSec}</p>
      <div className="gm-card">
        <SwitchRow label={a.likeComments} hint={a.likeHint} checked={likeComments} disabled={pending} onToggle={() => setLikeComments((v) => !v)} />
        <SwitchRow label={a.hideSpam} checked={autoHideSpam} disabled={pending} onToggle={() => setAutoHideSpam((v) => !v)} />
        <div className="gm-stack" style={{ marginTop: 10 }}>
          <div className="gm-field">
            <label htmlFor={`${uid}-days`}>{a.expiryDays}</label>
            <input id={`${uid}-days`} className="gm-input gm-ltr" type="number" inputMode="numeric" min={1} max={365} value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} />
          </div>
          <div className="gm-field">
            <label htmlFor={`${uid}-stop`}>{a.stopBefore}</label>
            <input id={`${uid}-stop`} className="gm-input gm-ltr" type="date" value={stopBefore} onChange={(e) => setStopBefore(e.target.value)} />
          </div>
          <div>
            <button type="button" className="gm-btn" disabled={pending} onClick={() => run(() => save({ likeComments, autoHideSpam, expiryDays: Number(expiryDays), stopBefore }))}>
              {a.save}
            </button>
            <SaveMessage message={message} />
          </div>
        </div>
      </div>
    </>
  );
}

/** Smart replies: the assistant writes the first message and the answers in the owner's own words, within guards that live on the server. */
export function SmartRepliesSection({ settings, save, usage, noticeLocked }: { settings: StoreSettings; save: Save; usage: Usage; noticeLocked: boolean }) {
  const uid = useId();
  const a = useT().automation;
  const { pending, message, run } = useSaver();
  const [on, setOn] = useState(settings.aiReplies);
  const [brief, setBrief] = useState(settings.aiBrief);
  const [notice, setNotice] = useState(settings.aiNotice);

  return (
    <>
      <p className="gm-sec">{a.smartSec}</p>
      <div className="gm-card gm-stack">
        <SwitchRow label={a.smartSwitch} hint={a.smartHint} checked={on} disabled={pending} onToggle={() => setOn((v) => !v)} />
        <div className="gm-field">
          <label htmlFor={`${uid}-brief`}>{a.smartBrief}</label>
          <textarea
            id={`${uid}-brief`}
            className="gm-textarea"
            style={{ minHeight: 190 }}
            value={brief}
            maxLength={SMART_BRIEF_MAX}
            placeholder={a.smartPlaceholder}
            onChange={(e) => setBrief(e.target.value)}
          />
          <p className="gm-hint">{a.smartBriefHint}</p>
          {/* A long text pasted in is cut by the box without a word: the count and the warning say so. */}
          <p className="gm-hint" role={brief.length >= SMART_BRIEF_MAX ? "alert" : undefined}>{a.smartBriefCount(brief.length, SMART_BRIEF_MAX)}</p>
        </div>
        <SwitchRow label={a.aiNotice} hint={noticeLocked ? a.aiNoticeLocked : a.aiNoticeHint} checked={noticeLocked || notice} disabled={pending || noticeLocked} onToggle={() => setNotice((v) => !v)} />
        <div>
          <button type="button" className="gm-btn" disabled={pending} onClick={() => run(() => save({ aiReplies: on, aiBrief: brief, ...(noticeLocked ? {} : { aiNotice: notice }) }))}>
            {a.save}
          </button>
          <SaveMessage message={message} />
        </div>
        {!usage.smartTrial && <p className="gm-hint">{usage.byCredit ? a.smartUsedCredit(usage.smartUsed) : a.smartUsage(usage.smartUsed, usage.smartLimit)}</p>}
      </div>
    </>
  );
}
