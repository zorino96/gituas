"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { sendTelegramReplyAction, type TgLine } from "./inbox-actions";
import { MediaBar } from "./media-bar";

const MAX_TEXT = 4096;

export function Thread({ chatId, name, lines, onSent }: { chatId: string; name: string | null; lines: TgLine[]; onSent: () => void }) {
  const w = telegramWords(useLang());
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resting, setResting] = useState(false);
  const [pending, start] = useTransition();

  function send() {
    setError(null);
    start(async () => {
      const r = await sendTelegramReplyAction(chatId, text);
      if (r.ok) {
        setText("");
        setResting(true);
        onSent();
      } else setError(r.error === "off" ? w.errors.off : r.error);
    });
  }

  return (
    <div className="gm-card">
      <h3>{name ?? chatId}</h3>
      {lines.map((l) => (
        <div key={l.id} className={`gm-bubble ${l.from === "them" ? "them" : "us"}`} dir="auto">
          {l.media ? (
            // Only addresses of our own storage reach here (inboxMedia checks them).
            l.media.type === "video" ? (
              <video src={l.media.url} controls preload="none" style={{ maxWidth: "100%" }} />
            ) : l.media.type === "document" ? (
              <a href={l.media.url} target="_blank" rel="noopener noreferrer">{l.text}</a>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={l.media.url} alt="" style={{ maxWidth: "100%", borderRadius: 8 }} />
            )
          ) : null}
          {l.media?.type === "document" ? null : l.text}
        </div>
      ))}
      <div className="gm-field">
        <textarea
          className="gm-input"
          dir="auto"
          rows={3}
          maxLength={MAX_TEXT}
          placeholder={w.replyPlaceholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <button type="button" className="gm-btn" onClick={send} disabled={pending || !text.trim()}>
        {pending ? w.sending : w.send}
      </button>
      <MediaBar
        chatId={chatId}
        onSent={() => {
          setResting(true);
          onSent();
        }}
      />
      {resting ? <p className="gm-ok">{w.sent} {w.botResting}</p> : <p className="gm-hint">{w.botResting}</p>}
      {error ? <p className="gm-err">{error}</p> : null}
    </div>
  );
}
