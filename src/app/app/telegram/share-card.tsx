"use client";

import { useEffect, useState } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramProfileWords } from "@/lib/i18n/telegram-profile";
import { loadShareAction, type ShareData } from "./profile-actions";

function CopyButton({ text, copy, copied }: { text: string; copy: string; copied: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="gm-btn quiet small"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1800);
        });
      }}
    >
      {done ? copied : copy}
    </button>
  );
}

/** The bot link, a link per product with its starts, and the QR picture. Loads its own data. */
export function ShareCard() {
  const w = telegramProfileWords(useLang()).share;
  const [data, setData] = useState<ShareData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadShareAction().then((r) => {
      if (!live) return;
      if (r.ok) setData(r);
      else setError(r.error === "off" ? w.loadFailed : r.error);
    });
    return () => {
      live = false;
    };
  }, [w.loadFailed]);

  if (error) return <div className="gm-card"><h2>{w.title}</h2><p className="gm-err">{error}</p></div>;
  if (!data) return <div className="gm-card"><h2>{w.title}</h2><p className="gm-hint">{w.loading}</p></div>;

  return (
    <div className="gm-card">
      <h2>{w.title}</h2>
      <p className="gm-hint">{w.intro}</p>

      <div className="gm-field">
        <label>{w.botLink}</label>
        <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <bdi dir="ltr" className="gm-text" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{data.link}</bdi>
          <CopyButton text={data.link} copy={w.copy} copied={w.copied} />
          <a className="gm-btn quiet small" href={data.link} target="_blank" rel="noopener noreferrer">{w.open}</a>
        </div>
        <p className="gm-hint">{w.startsTotal(data.starts)}</p>
      </div>

      <h3>{w.products}</h3>
      {data.products.length === 0 ? (
        <p className="gm-hint">{w.noProducts}</p>
      ) : (
        data.products.map((p) => (
          <div key={p.id} className="gm-row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
            <span className="gm-text" dir="auto" style={{ minWidth: 120 }}>{p.name}</span>
            <bdi dir="ltr" className="gm-hint" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{p.link}</bdi>
            <span className="gm-hint">{w.starts(p.starts)}</span>
            <CopyButton text={p.link} copy={w.copy} copied={w.copied} />
          </div>
        ))
      )}

      {data.qr.path && (
        <>
          <h3>{w.qrTitle}</h3>
          <p className="gm-hint">{w.qrHint}</p>
          <svg viewBox={`0 0 ${data.qr.size} ${data.qr.size}`} role="img" aria-label={w.qrAlt} width={200} height={200} style={{ background: "#fff" }} shapeRendering="crispEdges">
            <path d={data.qr.path} fill="#000" />
          </svg>
        </>
      )}
    </div>
  );
}
