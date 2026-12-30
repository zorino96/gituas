"use client";

import { useRef, useState, useTransition } from "react";
import { MapPin, Paperclip, X } from "lucide-react";

import { useLang } from "@/lib/i18n/client";
import { uploadReason } from "@/lib/i18n/screens-fix-words";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramSendWords } from "@/lib/i18n/telegram-send";
import type { ReplyKind } from "@/lib/shop/quick-replies";
import { TG_CAPTION_MAX, TG_FILE_UPLOAD_MAX, TG_PHOTO_UPLOAD_MAX } from "@/lib/telegram/rules";
import { upload } from "@/lib/upload-client";
import { pickedReplies, QuickRepliesBar } from "../messages/quick-replies-bar";
import { sendTelegramButtonsAction, sendTelegramLocationAction, sendTelegramMediaAction, telegramMediaFolderAction, type TgMediaSendResult } from "./media-actions";

const MB = 1024 * 1024;
// The upload route takes these types only; a PDF or text file goes to the folder the chat documents use (small, apart from posting media).
const IMAGES = ["image/jpeg", "image/png", "image/webp"];
const VIDEOS = ["video/mp4", "video/quicktime"];
const DOCS = ["application/pdf", "text/plain"];
const DOC_MAX = 12 * MB;

type Attachment = { url: string; kind: "image" | "video" | "document"; name: string; src: string };

/**
 * Under the reply box: attach a picture, video or file, add quick-reply and link buttons, or send the shop location.
 * Nothing goes out until the owner presses a send button. A file is uploaded at once, straight to our storage.
 */
export function MediaBar({ chatId, onSent }: { chatId: string; onSent: () => void }) {
  const lang = useLang();
  const w = telegramWords(lang);
  const sw = telegramSendWords(lang);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Attachment | null>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<ReplyKind[]>([]);
  const [linkTitle, setLinkTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  const quickReplies = pickedReplies(picked, lang);
  const links = linkTitle.trim() || linkUrl.trim() ? [{ title: linkTitle, url: linkUrl }] : [];
  const hasButtons = quickReplies.length > 0 || links.length > 0;

  async function pick(f: File | undefined) {
    if (!f) return;
    setError(null);
    setDone(false);
    const kind = IMAGES.includes(f.type) ? "image" : VIDEOS.includes(f.type) ? "video" : DOCS.includes(f.type) ? "document" : null;
    if (!kind) return setError(sw.errors.badType);
    const max = kind === "image" ? TG_PHOTO_UPLOAD_MAX : kind === "video" ? TG_FILE_UPLOAD_MAX : DOC_MAX;
    if (f.size > max) return setError(sw.errors.tooBig(Math.round(max / MB)));
    setBusy(true);
    try {
      const folder = await telegramMediaFolderAction();
      if (!folder.ok) return setError(folder.error === "off" ? w.errors.off : folder.error);
      const ext = f.type === "application/pdf" ? "pdf" : f.type === "text/plain" ? "txt" : f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : f.type === "video/quicktime" ? "mov" : kind === "video" ? "mp4" : "jpg";
      const path = `${folder.prefix}${kind === "document" ? "chat-doc/" : ""}tg-${Date.now()}.${ext}`;
      const blob = await upload(path, f, { access: "public", handleUploadUrl: "/api/app/upload", contentType: f.type });
      setFile({ url: blob.url, kind, name: f.name, src: kind === "image" ? URL.createObjectURL(f) : "" });
    } catch (e) {
      setError(uploadReason(e, lang) ?? sw.errors.uploadFailed);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  function finish(r: TgMediaSendResult, clear: boolean) {
    if (r.ok) {
      if (clear) {
        setFile(null);
        setText("");
        setPicked([]);
        setLinkTitle("");
        setLinkUrl("");
      }
      setDone(true);
      onSent();
    } else setError(r.error === "off" ? w.errors.off : r.error);
  }

  function sendFile() {
    if (!file) return;
    setError(null);
    setDone(false);
    start(async () => finish(await sendTelegramMediaAction(chatId, { kind: file.kind, url: file.url, caption: text, quickReplies, links }), true));
  }

  function sendButtons() {
    setError(null);
    setDone(false);
    start(async () => finish(await sendTelegramButtonsAction(chatId, text, { quickReplies, links }), true));
  }

  function sendPin() {
    setError(null);
    setDone(false);
    start(async () => finish(await sendTelegramLocationAction(chatId), false));
  }

  const off = pending || busy;
  return (
    <div style={{ margin: "12px 0" }}>
      <input ref={input} type="file" hidden accept={[...IMAGES, ...VIDEOS, ...DOCS].join(",")} onChange={(e) => void pick(e.target.files?.[0])} />
      {file ? (
        <div className="gm-row" style={{ gap: 10 }}>
          {file.src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="gm-thumb" src={file.src} alt="" />
          ) : null}
          <span className="gm-text" dir="auto" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {file.name}
          </span>
          <button type="button" className="gm-btn quiet small" onClick={() => setFile(null)} disabled={off}>
            <X size={14} aria-hidden="true" />
            {sw.remove}
          </button>
        </div>
      ) : (
        <button type="button" className="gm-btn quiet small" onClick={() => input.current?.click()} disabled={off}>
          <Paperclip size={14} aria-hidden="true" />
          {busy ? sw.uploading : sw.attach}
        </button>
      )}
      <p className="gm-hint" style={{ marginTop: 6 }}>{sw.hint}</p>
      <div className="gm-field">
        <label className="gm-label" htmlFor={`tg-cap-${chatId}`}>{sw.captionLabel}</label>
        <textarea
          id={`tg-cap-${chatId}`}
          className="gm-input"
          dir="auto"
          rows={2}
          maxLength={file ? TG_CAPTION_MAX : 4096}
          placeholder={sw.captionPlaceholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <QuickRepliesBar picked={picked} onChange={setPicked} />
      <div className="gm-field" style={{ marginTop: 10 }}>
        <input className="gm-input" dir="auto" maxLength={64} aria-label={sw.linkTitleLabel} placeholder={sw.linkTitleLabel} value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} />
        <input className="gm-input" dir="ltr" inputMode="url" aria-label={sw.linkUrlLabel} placeholder="https://" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
      </div>
      <p className="gm-hint">{sw.buttonsHint}</p>
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        {file ? (
          <button type="button" className="gm-btn small" onClick={sendFile} disabled={off}>
            {pending ? sw.sending : sw.sendFile}
          </button>
        ) : (
          <button type="button" className="gm-btn small" onClick={sendButtons} disabled={off || !hasButtons}>
            {pending ? sw.sending : sw.sendButtons}
          </button>
        )}
        <button type="button" className="gm-btn quiet small" onClick={sendPin} disabled={off}>
          <MapPin size={14} aria-hidden="true" />
          {sw.sendLocation}
        </button>
      </div>
      {done ? <p className="gm-ok">{sw.sent}</p> : null}
      {error ? <p className="gm-err">{error}</p> : null}
    </div>
  );
}
