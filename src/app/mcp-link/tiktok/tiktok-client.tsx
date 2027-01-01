"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";

import type { TikTokContext } from "@/app/app/actions";
import type { AccountRef } from "@/app/app/data";
import { friendlyError, kuDateTime } from "@/app/app/format";
import { TikTokFields, useTikTokForm } from "@/app/app/publish/tiktok-section";
import { useLang, useT } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { CAPTION_LIMITS } from "@/lib/merchant/caption";
import { tiktokProblems } from "@/lib/merchant/tiktok-rules";
import { tiktokLinkContextAction, tiktokLinkPostAction, tiktokLinkStatusAction } from "./actions";

/**
 * The same TikTok section as the publish screen (creator, privacy with no default, switches, commercial content, music line),
 * then the person's own Post button. Nothing is posted until they press it.
 */
export function TikTokLinkClient({
  token,
  accounts,
  caption: prepared,
  mediaUrl,
  mediaUrls,
  isVideo,
  when,
  zone,
  autoAddMusic,
  coverMs,
}: {
  token: string;
  /** The workspace's connected TikTok accounts. With two or more the person chooses one; none is chosen for them. */
  accounts: AccountRef[];
  caption: string;
  mediaUrl: string;
  /** Two or more photos, in order: a TikTok photo post (then `isVideo` is false). Missing for a single picture or video. */
  mediaUrls?: string[];
  isVideo: boolean;
  when: string | null;
  /** The workspace's time zone: `when` is shown on its clock. */
  zone?: string;
  /** Set by the AI app for a photo post: recommended music is (or is not) added. Shown, so nothing is hidden from the creator. */
  autoAddMusic?: boolean;
  /** Set by the AI app for a video: the cover frame, in milliseconds. Shown. */
  coverMs?: number;
}) {
  const t = useT();
  const router = useRouter();
  const words = mcpWords(useLang());
  const { form, set, reset } = useTikTokForm();
  const [accountId, setAccountId] = useState<string | undefined>(undefined);
  const needAccount = accounts.length > 1 && !accountId;
  const [caption, setCaption] = useState(prepared);
  const [tt, setTt] = useState<TikTokContext | null>(null);
  const [ttError, setTtError] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const [posting, startPost] = useTransition();

  // TikTok's settings belong to one creator: loaded for the chosen account, again when the choice changes. The cleanup drops a
  // slow answer for an earlier choice.
  useEffect(() => {
    if (needAccount) return;
    let cancelled = false;
    tiktokLinkContextAction(token, accountId).then((r) => {
      if (cancelled) return;
      if (r.ok) setTt(r.ctx);
      else setTtError(r.error === "invalid" ? words.back.invalid : friendlyError(r.error, t));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, accountId]);

  function chooseAccount(id: string) {
    setAccountId(id);
    setTt(null);
    setTtError(null);
    setError(null);
    // The choices were made for the other creator: none of them carries over.
    reset();
  }

  // A video's length is checked against what the creator may post.
  useEffect(() => {
    if (!isVideo) return;
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => setDurationSec(Number.isFinite(v.duration) ? v.duration : undefined);
    v.src = mediaUrl;
  }, [isVideo, mediaUrl]);

  const issues = useMemo(
    () => (tt ? tiktokProblems({ ...form, durationSec }, { privacyOptions: tt.privacyOptions, maxDurationSec: tt.maxDurationSec }) : []),
    [tt, form, durationSec],
  );
  const blockers: string[] = [];
  if (needAccount) blockers.push(t.publish.blockPickAccount);
  else if (!tt) blockers.push(t.publish.blockTtInfo);
  if (issues.includes("privacy")) blockers.push(isVideo ? t.publish.blockTtPrivacyVideo : t.publish.blockTtPrivacyPost);
  if (issues.includes("commercial")) blockers.push(t.publish.blockTtCommercial);
  if (issues.includes("branded-private")) blockers.push(t.publish.blockTtBranded);
  if (issues.includes("duration")) blockers.push(t.publish.blockTtDuration);
  if ([...caption].length > CAPTION_LIMITS.TT) blockers.push(t.publish.blockCaptionLong);

  function pollStatus(tenantId: string, publishId: string, accountId?: string, attempt = 0) {
    setStatus("PROCESSING");
    tiktokLinkStatusAction(tenantId, publishId, accountId).then((s) => {
      if (!s.ok) return setStatus(`ERROR:${s.error}`);
      if (s.status === "PUBLISH_COMPLETE") return setStatus("PUBLISH_COMPLETE");
      if (s.status === "FAILED") return setStatus(`ERROR:${s.failReason ?? "failed"}`);
      if (attempt < 24) setTimeout(() => pollStatus(tenantId, publishId, accountId, attempt + 1), 5000);
      else setStatus("SLOW");
    });
  }

  function post() {
    setError(null);
    startPost(async () => {
      const r = await tiktokLinkPostAction(token, { caption, durationSec, tiktok: form, accountId });
      if (r.ok) {
        // The link is used up: its token leaves the address bar.
        window.history.replaceState(null, "", window.location.pathname);
        setUsed(true);
        if (r.publishId) pollStatus(r.tenantId, r.publishId, r.accountId);
        else setStatus("SLOW");
        return;
      }
      // The accounts changed since the page opened (one was added or disconnected): the list is read again.
      if (r.error === "account") {
        setAccountId(undefined);
        setTt(null);
        reset();
        router.refresh();
      }
      if (r.used) {
        window.history.replaceState(null, "", window.location.pathname);
        setUsed(true);
      }
      setError(r.error === "invalid" ? words.back.invalid : r.error === "account" ? t.publish.blockPickAccount : friendlyError(r.error, t));
    });
  }

  if (used) {
    const failed = status?.startsWith("ERROR:") || error;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {failed ? (
          <>
            <p className="gm-err" style={{ margin: 0 }}>{error ?? t.publish.ttRejected(friendlyError(status!.slice(6), t))}</p>
            <p style={{ margin: 0 }}>{words.link.tiktokFailed}</p>
          </>
        ) : (
          <>
            <p className="gm-ok" style={{ margin: 0 }}>
              {status === "PUBLISH_COMPLETE"
                ? t.publish.ttPosted
                : status === "SLOW"
                  ? isVideo
                    ? t.publish.ttSlowVideo
                    : t.publish.ttSlowPost
                  : isVideo
                    ? t.publish.ttBusyVideo
                    : t.publish.ttBusyPost}
            </p>
            <p style={{ margin: 0 }}>{words.link.tiktokSent}</p>
          </>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {mediaUrls && mediaUrls.length > 1 ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(88px, 1fr))", gap: 6 }}>
          {mediaUrls.map((u, n) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={`${n}-${u}`} src={u} alt="" style={{ width: "100%", aspectRatio: "1 / 1", objectFit: "cover", borderRadius: 8 }} />
          ))}
        </div>
      ) : isVideo ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video src={mediaUrl} controls playsInline preload="metadata" style={{ width: "100%", maxHeight: 320, borderRadius: 12, background: "#000" }} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={mediaUrl} alt="" style={{ width: "100%", maxHeight: 320, objectFit: "contain", borderRadius: 12 }} />
      )}

      <div className="gm-field">
        <label htmlFor="tt-caption">{words.link.tiktokCaption}</label>
        <textarea id="tt-caption" className="gm-input" dir="auto" rows={4} value={caption} onChange={(e) => setCaption(e.target.value)} />
      </div>

      {when && <p className="gm-hint" style={{ margin: 0 }}>{words.link.tiktokPlanned(kuDateTime(when, t, zone))}</p>}
      {!isVideo && autoAddMusic !== undefined && <p className="gm-hint" style={{ margin: 0 }}>{words.link.tiktokMusic(autoAddMusic)}</p>}
      {isVideo && coverMs !== undefined && <p className="gm-hint" style={{ margin: 0 }}>{words.link.tiktokCover(coverMs / 1000)}</p>}

      {accounts.length > 1 && (
        <div role="radiogroup" aria-labelledby="tt-account">
          <p id="tt-account" className="gm-sec" style={{ margin: "0 0 4px" }}>{t.publish.pickOneAccount}</p>
          {accounts.map((a) => (
            <label key={a.id} className="gm-radio">
              <input type="radio" name="tt-account" checked={accountId === a.id} disabled={posting} onChange={() => chooseAccount(a.id)} />
              {/* TikTok's stored picture addresses run out after some hours: then the name stands alone. */}
              {a.avatarUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.avatarUrl} alt="" className="gm-avatar" onError={(e) => { e.currentTarget.style.display = "none"; }} />
              )}
              <span dir="auto" style={{ minWidth: 0, overflowWrap: "anywhere" }}>{a.name}</span>
            </label>
          ))}
        </div>
      )}

      {!needAccount && <TikTokFields t={t} tt={tt} error={ttError} isVideo={isVideo} form={form} set={set} />}

      {blockers.length > 0 && (tt || needAccount) && (
        <ul className="gm-hint" style={{ margin: 0, paddingInlineStart: 18 }}>
          {blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
      {error && <p className="gm-err" style={{ margin: 0 }}>{error}</p>}
      <button type="button" className="gm-btn block" onClick={post} disabled={blockers.length > 0 || posting}>
        {posting ? words.link.tiktokPosting : words.link.tiktokPost}
      </button>
    </div>
  );
}
