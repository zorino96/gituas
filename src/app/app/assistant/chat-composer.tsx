"use client";

// The box at the bottom: quick buttons (they run without AI), the files waiting to be sent, the text, and Send or Stop.
// Enter sends, Shift+Enter breaks the line; pictures can be pasted or dropped (the screen handles drops).

import { useLayoutEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import { ArrowUp, Camera, FolderOpen, Image as ImageIcon, Mic, Paperclip, Square, Video, X } from "lucide-react";

import { QUICK_IDS } from "@/lib/chat/types";
import { useT } from "@/lib/i18n/client";
import { AUTO_MODEL } from "@/lib/ai/auto";
import { modelBlocks, type PickerModel } from "./chat-model";
import { ACCEPT, MAX_FILES, pastedFiles, SOURCES, type Source } from "./chat-files";
import type { ChatUploads } from "./use-chat-uploads";
import { useVoiceInput } from "./use-voice-input";

export const MAX_CHARS = 4_000;

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  onQuick,
  quickIds = QUICK_IDS,
  showReview = true,
  streaming,
  textBlocked,
  uploads,
  review,
  onReview,
  remaining,
  fieldRef,
  modelPicker,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** A shortcut was pressed. The ids are the workspace's own; the server checks them again. */
  onQuick: (id: string) => void;
  /** The shortcut buttons to show, in order. The shop's by default. */
  quickIds?: readonly string[];
  /** The "let Gituas review my idea first" switch: it only matters for the shop's pictures and videos. */
  showReview?: boolean;
  streaming: boolean;
  /** The day's (or month's) chat turns are used: the quick buttons still work, typed messages do not. Holds the words to show. */
  textBlocked: string | null;
  uploads: ChatUploads;
  review: boolean;
  onReview: (v: boolean) => void;
  remaining: { day: number; month: number } | null;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /**
   * The model choice for this chat. Left out: nothing is drawn (no OpenRouter key, the dev preview). Every model is listed;
   * picking a locked one changes nothing and sets `upgrade` (the plan it needs), which draws a note with a link to the plans.
   */
  modelPicker?: { models: PickerModel[]; value: string | null; upgrade: NonNullable<PickerModel["needs"]> | null; onPick: (id: string | null) => void };
}) {
  const all = useT();
  const c = all.chat.composer;
  // Read by id: some shortcuts are not in the shop's typed list.
  const q: Record<string, { label: string } | undefined> = all.chat.quick;
  const picker = useRef<HTMLInputElement>(null);
  const sheetInputs = useRef<Partial<Record<Source, HTMLInputElement | null>>>({});
  const [sheet, setSheet] = useState(false);
  const takeFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    setSheet(false);
    if (picked.length) void uploads.add(picked);
  };
  const sources: { id: Source; label: string; Icon: typeof Camera }[] = [
    { id: "photo", label: all.assistant.upload.sheet.photo, Icon: Camera },
    { id: "video", label: all.assistant.upload.sheet.video, Icon: Video },
    { id: "gallery", label: all.assistant.upload.sheet.gallery, Icon: ImageIcon },
    { id: "files", label: all.assistant.upload.sheet.files, Icon: FolderOpen },
  ];
  // The words come into the box for editing; they are never sent by themselves.
  const heard = (text: string) => {
    onChange(value.trim() ? `${value.trim()} ${text}`.slice(0, MAX_CHARS) : text.slice(0, MAX_CHARS));
    fieldRef.current?.focus();
  };
  const voice = useVoiceInput(heard);
  const recording = voice.state === "recording";
  const busy = streaming || uploads.uploading;
  const canSend = !busy && !textBlocked && value.trim().length > 0;

  // The box grows with its text up to a few lines; empty, it is the one line the style gives it.
  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.value) el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value, fieldRef]);

  return (
    <form
      className="ch-composer-wrap"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSend();
      }}
    >
      <div className="ch-quick" role="group" aria-label={c.quickGroup} title={c.quickHint}>
        {quickIds.map((id) => (
          <button key={id} type="button" className="ch-chip" disabled={busy} onClick={() => onQuick(id)}>
            {q[id]?.label ?? id}
          </button>
        ))}
      </div>

      <div className="ch-composer">
        {uploads.files.length > 0 && (
          <div className="ch-tray">
            {uploads.files.map((f) => (
              <span key={f.id} className="ch-tray-file">
                {f.kind === "document" ? (
                  <span className="ch-doc">{f.name}</span>
                ) : f.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt={f.name} />
                ) : (
                  <video src={f.url} muted playsInline preload="metadata" aria-label={f.name} />
                )}
                <button type="button" aria-label={`${all.assistant.removeFile}: ${f.name}`} disabled={streaming} onClick={() => uploads.remove(f.id)}>
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={fieldRef}
          className="ch-input"
          // Empty, the box follows the page (a right-to-left screen starts at the right); with words in it, their own direction decides.
          dir={value ? "auto" : undefined}
          rows={1}
          aria-label={c.label}
          aria-describedby="ch-hint"
          placeholder={c.placeholder}
          maxLength={MAX_CHARS}
          value={value}
          enterKeyHint="send"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter breaks the line; the key that confirms a word on a phone's keyboard does neither.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              if (canSend) onSend();
            }
          }}
          onPaste={(e) => {
            // Text on the clipboard is pasted as text, even when the same copy brought a picture along (cells from a sheet).
            const pasted = pastedFiles(Array.from(e.clipboardData.files), e.clipboardData.getData("text/plain"));
            if (pasted.length === 0) return;
            e.preventDefault();
            void uploads.add(pasted);
          }}
        />
        <span id="ch-hint" className="ch-sr">
          {c.hint}
        </span>
        <div className="ch-bar">
          <button
            type="button"
            className="ch-iconbtn"
            aria-label={uploads.uploading ? all.assistant.upload.uploading : all.assistant.attach}
            title={all.assistant.attach}
            disabled={busy || uploads.files.length >= MAX_FILES}
            aria-expanded={sheet}
            onClick={() => {
              // A phone gets the small sheet (camera, gallery, files); a desktop keeps the one plain picker.
              const phone = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
              if (phone) setSheet((v) => !v);
              else picker.current?.click();
            }}
          >
            <Paperclip size={19} aria-hidden="true" />
          </button>
          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept={ACCEPT}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (picked.length) void uploads.add(picked);
            }}
          />
          {sources.map(({ id }) => (
            <input
              key={id}
              ref={(el) => {
                sheetInputs.current[id] = el;
              }}
              type="file"
              hidden
              multiple={id === "gallery" || id === "files"}
              accept={SOURCES[id].accept}
              capture={SOURCES[id].capture}
              onChange={takeFiles}
            />
          ))}
          {sheet && (
            <div className="ch-attach-sheet" role="menu">
              {sources.map(({ id, label, Icon }) => (
                <button key={id} type="button" role="menuitem" className="ch-attach-item" onClick={() => sheetInputs.current[id]?.click()}>
                  <Icon size={20} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className={`ch-iconbtn${recording ? " ch-rec" : ""}`}
            aria-label={recording ? c.voice.stop : c.voice.start}
            title={recording ? c.voice.stop : c.voice.start}
            aria-pressed={recording}
            disabled={streaming || voice.state === "sending"}
            onClick={() => (recording ? voice.stop() : void voice.start())}
          >
            {recording ? <Square size={16} fill="currentColor" aria-hidden="true" /> : <Mic size={19} aria-hidden="true" />}
          </button>
          {modelPicker && (
            <select
              className="ch-model"
              aria-label={c.model.label}
              title={c.model.label}
              value={modelPicker.value ?? ""}
              disabled={streaming}
              onChange={(e) => modelPicker.onPick(e.target.value || null)}
            >
              <option value="">{c.model.standard}</option>
              <option value={AUTO_MODEL}>{c.model.auto}</option>
              {modelPicker.models.map((m) => {
                // A locked model stays enabled: picking it explains the plan it needs (a disabled option cannot be picked at all).
                const blocked = !m.needs && modelBlocks(m, uploads.files);
                const badges = [c.model.cost[m.cost], m.image ? c.model.image : "", m.file ? c.model.pdf : "", m.needs ? c.model.needs(c.model.plan[m.needs]) : ""].filter(Boolean).join(" · ");
                return (
                  <option key={m.id} value={m.id} disabled={blocked && m.id !== modelPicker.value}>
                    {`${m.label} · ${badges}${blocked ? ` · ${c.model.cannotRead}` : ""}`}
                  </option>
                );
              })}
            </select>
          )}
          {showReview && (
            <label className="ch-review" title={all.publish.ai.reviewHelp}>
              <input type="checkbox" checked={review} disabled={streaming} onChange={(e) => onReview(e.target.checked)} />
              <span>{all.publish.ai.reviewLabel}</span>
            </label>
          )}
          {streaming ? (
            <button type="button" className="ch-send stop" aria-label={c.stop} title={c.stop} onClick={onStop}>
              <Square size={14} fill="currentColor" aria-hidden="true" />
            </button>
          ) : (
            <button type="submit" className="ch-send" aria-label={c.send} title={c.send} disabled={!canSend}>
              <ArrowUp size={19} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {uploads.uploading && (
        <p className="ch-foot" role="status">
          {all.assistant.upload.uploading}
        </p>
      )}
      {recording && (
        <p className="ch-foot" role="status">
          {c.voice.recording(voice.seconds)}
        </p>
      )}
      {voice.state === "sending" && (
        <p className="ch-foot" role="status">
          {c.voice.reading}
        </p>
      )}
      {voice.error && (
        <p className="ch-foot err" role="alert">
          {c.voice[voice.error]}
        </p>
      )}
      {uploads.error && (
        <p className="ch-foot err" role="alert">
          {uploads.error}
        </p>
      )}
      {modelPicker?.upgrade && (
        <p className="ch-foot warn" role="status">
          {c.model.upgrade(c.model.plan[modelPicker.upgrade])} <a href="/app/billing">{c.model.upgradeLink}</a>
        </p>
      )}
      {modelPicker && uploads.files.length > 0 && (() => {
        const cur = modelPicker.models.find((m) => m.id === modelPicker.value);
        return cur && modelBlocks(cur, uploads.files) ? (
          <p className="ch-foot warn" role="status">
            {c.model.cannotReadFiles}
          </p>
        ) : null;
      })()}
      {textBlocked ? (
        <p className="ch-foot warn" role="status">
          {textBlocked}
        </p>
      ) : (
        remaining && (
          // No daily count for a shop: its day number is the month's, so only the month is said.
          <p className="ch-foot left">{remaining.day >= remaining.month ? c.leftMonth(remaining.month) : c.left(remaining.day, remaining.month)}</p>
        )
      )}
    </form>
  );
}
