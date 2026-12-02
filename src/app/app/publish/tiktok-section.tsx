"use client";

import { useState } from "react";

import type { Dict } from "@/lib/i18n/ckb";
import type { TikTokContext } from "../actions";

/** What the person chooses for one TikTok post. `privacy` starts empty on purpose: TikTok requires that the person picks it. */
export interface TikTokForm {
  privacy: string | null;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: boolean;
  yourBrand: boolean;
  branded: boolean;
}

export const EMPTY_TIKTOK_FORM: TikTokForm = {
  privacy: null,
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  commercial: false,
  yourBrand: false,
  branded: false,
};

/** The TikTok choices as state; shared by the publish screen and the personal TikTok link page. */
export function useTikTokForm() {
  const [form, setForm] = useState<TikTokForm>(EMPTY_TIKTOK_FORM);
  const set = <K extends keyof TikTokForm>(key: K, value: TikTokForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const reset = () => setForm(EMPTY_TIKTOK_FORM);
  return { form, set, reset };
}

/**
 * The audited TikTok elements, all of them: the creator's name and picture, the privacy choice (no default), the Comment / Duet /
 * Stitch switches the creator allows, the commercial-content disclosure and the Music Usage Confirmation line.
 * Used by the publish screen and by the MCP TikTok link page, so both show TikTok exactly the same.
 */
export function TikTokFields({
  t,
  tt,
  error,
  isVideo,
  form,
  set,
}: {
  t: Dict;
  tt: TikTokContext | null;
  error: string | null;
  isVideo: boolean;
  form: TikTokForm;
  set: <K extends keyof TikTokForm>(key: K, value: TikTokForm[K]) => void;
}) {
  const { privacy, allowComment, allowDuet, allowStitch, commercial, yourBrand, branded } = form;
  return (
    <div className="gm-tt">
      {error && <p className="gm-err" style={{ marginTop: 0 }}>{error}</p>}
      {!tt && !error && <p className="gm-sub" style={{ margin: 0 }}>{t.publish.ttLoading}</p>}
      {tt && (
        <>
          <div className="gm-row">
            {tt.avatarUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tt.avatarUrl} alt="" className="gm-avatar" />
            )}
            <div>
              <div className="gm-time">{t.publish.ttPostingTo}</div>
              <div className="gm-who">{tt.nickname ?? t.publish.ttAccount}</div>
            </div>
          </div>

          <p className="gm-sec">{isVideo ? t.publish.ttWhoVideo : t.publish.ttWhoPost}</p>
          <div role="radiogroup" aria-label={isVideo ? t.publish.ttWhoVideo : t.publish.ttWhoPost}>
            {tt.privacyOptions.map((opt) => {
              // TikTok: branded content cannot be private, so "Only me" is greyed out while it is ticked.
              const off = branded && opt === "SELF_ONLY";
              return (
                <label key={opt} className="gm-radio" title={off ? t.publish.blockTtBranded : undefined} style={off ? { opacity: 0.5 } : undefined}>
                  <input type="radio" name="tt-privacy" value={opt} checked={privacy === opt} disabled={off} onChange={() => set("privacy", opt)} />
                  {(t.privacy as Record<string, string>)[opt] ?? opt}
                </label>
              );
            })}
          </div>
          {!privacy && <p className="gm-hint">{t.publish.ttPickOne}</p>}

          <p className="gm-sec">{t.publish.ttAllow}</p>
          {(
            [
              [t.publish.ttComment, allowComment, "allowComment", tt.commentDisabled],
              ["Duet", allowDuet, "allowDuet", tt.duetDisabled],
              ["Stitch", allowStitch, "allowStitch", tt.stitchDisabled],
            ] as const
          )
            // Duet and Stitch exist only for videos; a photo post offers comments alone.
            .filter(([, , key]) => isVideo || key === "allowComment")
            .map(([label, value, key, lockedOff]) => (
              <div key={label} className="gm-target">
                <div>
                  <p>{label}</p>
                  {lockedOff && <small>{t.publish.ttDisabled}</small>}
                </div>
                <button
                  type="button"
                  role="switch"
                  className="gm-knob"
                  aria-checked={value && !lockedOff}
                  aria-label={label}
                  disabled={lockedOff}
                  onClick={() => set(key, !value)}
                >
                  <i />
                </button>
              </div>
            ))}

          <p className="gm-sec">{t.publish.ttCommercialSec}</p>
          <div className="gm-target">
            <div>
              <p>{isVideo ? t.publish.ttAdVideo : t.publish.ttAdPost}</p>
              <small>{t.publish.ttAdHint}</small>
            </div>
            <button
              type="button"
              role="switch"
              className="gm-knob"
              aria-checked={commercial}
              aria-label={t.publish.ttCommercialSec}
              onClick={() => {
                const v = !commercial;
                set("commercial", v);
                if (!v) {
                  set("yourBrand", false);
                  set("branded", false);
                }
              }}
            >
              <i />
            </button>
          </div>
          {commercial && (
            <div style={{ paddingInlineStart: 4 }}>
              <label className="gm-radio" style={{ alignItems: "flex-start" }}>
                <input type="checkbox" checked={yourBrand} onChange={(e) => set("yourBrand", e.target.checked)} />
                <span>
                  <b>{t.publish.ttYourBrand}</b>
                  {/* With both ticked TikTok shows only "Paid partnership", so only that label is promised. */}
                  {!branded && (
                    <>
                      <br />
                      <small className="gm-time">{t.publish.ttYourBrandHint}</small>
                    </>
                  )}
                </span>
              </label>
              <label
                className="gm-radio"
                style={{ alignItems: "flex-start", ...(privacy === "SELF_ONLY" ? { opacity: 0.5 } : {}) }}
                title={privacy === "SELF_ONLY" ? t.publish.blockTtBranded : undefined}
              >
                <input type="checkbox" checked={branded} disabled={privacy === "SELF_ONLY" && !branded} onChange={(e) => set("branded", e.target.checked)} />
                <span>
                  <b>{t.publish.ttBranded}</b>
                  <br />
                  <small className="gm-time">{t.publish.ttBrandedHint}</small>
                </span>
              </label>
            </div>
          )}

          <p className="gm-hint" style={{ marginTop: 12 }}>
            {t.publish.ttConsentPre}{" "}
            {branded && (
              <>
                <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer" className="gm-link">
                  Branded Content Policy
                </a>{" "}
                {t.publish.ttAnd}{" "}
              </>
            )}
            <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer" className="gm-link">
              Music Usage Confirmation
            </a>
            {t.publish.ttConsentPost}
          </p>
        </>
      )}
    </div>
  );
}
