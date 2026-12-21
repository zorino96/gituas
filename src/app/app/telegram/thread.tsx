"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramInboxWords } from "@/lib/i18n/telegram-inbox";
import { TG_REACTIONS } from "@/lib/telegram/api-more";
import {
  blockChatAction,
  deleteOwnMessageAction,
  reactAction,
  sendTelegramReplyAction,
  sendTypingAction,
  setChatBotAction,
  type TgBotMode,
  type TgControlResult,
  type TgLine,
  type TgThread,
} from "./inbox-actions";
import { MediaBar } from "./media-bar";

const MAX_TEXT = 4096;
// Telegram shows "typing" for 5 seconds: ask again at most every 4.
const TYPING_EVERY_MS = 4000;
// The few reactions a shop uses; every one is in Telegram's allowed list (TG_REACTIONS), checked again on the server.
export const INBOX_REACTIONS = ["👍", "❤", "🔥", "👏", "🎉", "🙏", "👌", "💯"].filter((e) => TG_REACTIONS.includes(e));

export function Thread({ chatId, name, lines, info, onSent }: { chatId: string; name: string | null; lines: TgLine[]; info?: TgThread; onSent: () => void }) {
  const lang = useLang();
  const w = telegramWords(lang);
  const iw = telegramInboxWords(lang);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [resting, setResting] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const lastTyping = useRef(0);

  function send() {
    setError(null);
    setNote(null);
    start(async () => {
      const r = await sendTelegramReplyAction(chatId, text);
      if (r.ok) {
        setText("");
        setResting(true);
        onSent();
      } else setError(r.error === "off" ? w.errors.off : r.error);
    });
  }

  function control(run: () => Promise<TgControlResult>) {
    setError(null);
    setNote(null);
    start(async () => {
      const r = await run();
      if (r.ok) {
        setNote(r.message);
        setPicking(null);
        onSent();
      } else setError(r.error === "off" ? w.errors.off : r.error);
    });
  }

  const bot = (mode: TgBotMode) => control(() => setChatBotAction(chatId, mode));

  function typing(value: string) {
    setText(value);
    const now = Date.now();
    if (!value.trim() || now - lastTyping.current < TYPING_EVERY_MS) return;
    lastTyping.current = now;
    void sendTypingAction(chatId);
  }

  const blocked = !!info?.ownerBlocked;
  return (
    <div className="gm-card">
      <h3>{name ?? chatId}</h3>
      {info ? (
        <div className="gm-chips" style={{ margin: "6px 0" }}>
          {info.botState === "off" ? <span className="gm-badge warn">{iw.chatBotOff}</span> : null}
          {info.botState === "resting" && info.restUntil ? <span className="gm-badge warn">{iw.chatBotResting(new Date(info.restUntil).toLocaleTimeString(lang === "en" ? "en" : lang === "ar" ? "ar" : "ckb", { hour: "2-digit", minute: "2-digit" }))}</span> : null}
          {info.botState === "on" && !blocked ? <span className="gm-badge">{iw.chatBotOn}</span> : null}
          {blocked ? <span className="gm-badge warn">{iw.blockedByYou}</span> : null}
          {info.blockedBot ? <span className="gm-badge warn">{iw.buyerBlockedBot}</span> : null}
          {info.orderId ? (
            <Link className="gm-chip" href="/app/orders">{iw.orderTag}</Link>
          ) : null}
        </div>
      ) : null}
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap", margin: "6px 0 12px" }}>
        {info?.botState !== "on" ? <button type="button" className="gm-btn quiet small" onClick={() => bot("on")} disabled={pending || blocked}>{iw.turnBotOn}</button> : null}
        {info?.botState !== "resting" ? <button type="button" className="gm-btn quiet small" onClick={() => bot("rest")} disabled={pending || blocked}>{iw.restBot}</button> : null}
        {info?.botState !== "off" ? <button type="button" className="gm-btn quiet small" onClick={() => bot("off")} disabled={pending || blocked}>{iw.turnBotOff}</button> : null}
        <button type="button" className={blocked ? "gm-btn quiet small" : "gm-btn danger small"} onClick={() => control(() => blockChatAction(chatId, !blocked))} disabled={pending}>
          {blocked ? iw.unblock : iw.block}
        </button>
      </div>
      {lines.map((l) => (
        <div key={l.id}>
          <div className={`gm-bubble ${l.from === "them" ? "them" : "us"}`} dir="auto">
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
          {l.from === "them" ? (
            <div className="gm-row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button type="button" className="gm-btn quiet small" onClick={() => setPicking(picking === l.id ? null : l.id)} disabled={pending} aria-expanded={picking === l.id}>
                {iw.react}
              </button>
              {picking === l.id ? (
                <>
                  {INBOX_REACTIONS.map((e) => (
                    <button key={e} type="button" className="gm-chip" aria-label={e} onClick={() => control(() => reactAction(chatId, l.id, e))} disabled={pending}>{e}</button>
                  ))}
                  <button type="button" className="gm-btn quiet small" onClick={() => control(() => reactAction(chatId, l.id, null))} disabled={pending}>{iw.removeReaction}</button>
                </>
              ) : null}
            </div>
          ) : null}
          {l.own ? (
            <button type="button" className="gm-btn quiet small" onClick={() => control(() => deleteOwnMessageAction(chatId, l.id))} disabled={pending}>
              {iw.deleteOwn}
            </button>
          ) : null}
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
          onChange={(e) => typing(e.target.value)}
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
      {note ? <p className="gm-ok">{note}</p> : null}
      {error ? <p className="gm-err">{error}</p> : null}
    </div>
  );
}
