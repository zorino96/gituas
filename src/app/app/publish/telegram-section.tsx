"use client";

// The Telegram part of the Publish page: the channel row with its picker, and the post options.
// Drawn only when the page was given `telegramChannels` (the Telegram flag is on for this workspace).

import { useState } from "react";
import Link from "next/link";

import type { Dict } from "@/lib/i18n/ckb";
import type { PublishWords } from "@/lib/i18n/telegram-publish";
import { MAX_TG_CHANNELS, TG_ALBUM_MAX, TG_CAPTION_MAX, TG_FILE_UPLOAD_MAX, TG_TEXT_MAX } from "@/lib/telegram/rules";

/** A channel as the composer lists it (a TelegramChat row of the shop). */
export interface TgChannelView {
  id: string;
  name: string;
  canPost: boolean;
}

/** What the person chooses for one Telegram post; the server reads `linkPreview === false` only. */
export interface TgForm {
  silent: boolean;
  protect: boolean;
  pin: boolean;
  noPreview: boolean;
  split: boolean;
}

export const EMPTY_TG_FORM: TgForm = { silent: false, protect: false, pin: false, noPreview: false, split: false };

export function useTelegramForm() {
  const [form, setForm] = useState<TgForm>(EMPTY_TG_FORM);
  const set = <K extends keyof TgForm>(key: K, value: TgForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const reset = () => setForm(EMPTY_TG_FORM);
  return { form, set, reset };
}

/** The `telegram` field of the publish payload: the five switches, nothing else. */
export function telegramPayload(form: TgForm) {
  return { silent: form.silent, protect: form.protect, pin: form.pin, linkPreview: !form.noPreview, splitCaption: form.split };
}

/** The channels a post goes to when the page opens: the first one the bot can post in. */
export function defaultChannels(channels: readonly TgChannelView[]): string[] {
  return channels.filter((c) => c.canPost).slice(0, 1).map((c) => c.id);
}

/** The ids with `id` added or taken away; a post goes to at most MAX_TG_CHANNELS channels (the server holds the same line). */
export function toggleChannel(sel: readonly string[], id: string): string[] {
  if (sel.includes(id)) return sel.filter((x) => x !== id);
  return sel.length >= MAX_TG_CHANNELS ? [...sel] : [...sel, id];
}

const MB = 1024 * 1024;

/**
 * What Telegram would refuse for this post, in the person's words (the server says the same in English, telegramProblem).
 * A text is never cut: the sentence says what to do. Sizes are the files as picked; a picture's size is the server's to judge.
 */
export function telegramComposerProblems(
  input: { caption: string; count: number; split: boolean; videoBytes: readonly number[] },
  w: PublishWords,
): string[] {
  const out: string[] = [];
  const len = input.caption.trim().length;
  if (input.count > TG_ALBUM_MAX) out.push(w.problems.albumMax(TG_ALBUM_MAX, input.count));
  const big = input.videoBytes.find((b) => b > TG_FILE_UPLOAD_MAX);
  if (big !== undefined) out.push(w.problems.videoBig(Math.round(TG_FILE_UPLOAD_MAX / MB), Math.round(big / MB)));
  if (input.count === 0) {
    if (len > TG_TEXT_MAX) out.push(w.problems.textLong(len, TG_TEXT_MAX));
  } else if (input.split) {
    if (len > TG_TEXT_MAX) out.push(w.problems.splitLong(len, TG_TEXT_MAX));
  } else if (len > TG_CAPTION_MAX) out.push(w.problems.captionLong(len, TG_CAPTION_MAX));
  return out;
}

/** The longest text the post can carry as it is set now (4096 alone or split, 1024 under a file). */
export function telegramTextMax(count: number, split: boolean): number {
  return count > 0 && !split ? TG_CAPTION_MAX : TG_TEXT_MAX;
}

/** The Telegram row of the "where" card, with the channel picker under it. */
export function TelegramRow({
  t,
  w,
  channels,
  account,
  on,
  storyBlocked,
  selected,
  onToggle,
  onPick,
}: {
  t: Dict;
  w: PublishWords;
  channels: readonly TgChannelView[];
  /** The name shown under the title; null when no channel can be posted to. */
  account: string | null;
  on: boolean;
  storyBlocked: boolean;
  selected: readonly string[];
  onToggle: () => void;
  onPick: (id: string) => void;
}) {
  const disabled = !account || storyBlocked;
  return (
    <>
      <div className="gm-target">
        <div>
          <p>{w.name}</p>
          <small>
            {storyBlocked ? (
              w.storyNo
            ) : !account ? (
              <>
                {channels.length ? w.notAdmin : w.noChannel}{" "}
                <Link href="/app/telegram" className="gm-link">{w.addChannel}</Link>
              </>
            ) : (
              <span dir="auto">{account}</span>
            )}
          </small>
        </div>
        <button type="button" role="switch" className="gm-knob" aria-checked={on && !disabled} aria-label={w.name} disabled={disabled} onClick={onToggle}>
          <i />
        </button>
      </div>
      {on && !disabled && channels.length > 1 && (
        <div className="gm-stack" style={{ gap: 2, paddingInlineStart: 14, marginBottom: 8 }}>
          <small className="gm-hint" style={{ margin: 0 }}>{w.pickChannels}</small>
          {channels.map((c) => (
            <label key={c.id} className="gm-radio" style={{ padding: "4px 0" }}>
              <input type="checkbox" name="acc-TG" checked={selected.includes(c.id)} disabled={!c.canPost} onChange={() => onPick(c.id)} />
              <span dir="auto">{c.name}</span>
              {!c.canPost && <small className="gm-hint" style={{ margin: 0 }}>{w.notAdmin}</small>}
            </label>
          ))}
          {selected.length >= 2 && <small className="gm-note warn" style={{ margin: "4px 0 0" }}>{t.publish.sameContentWarn(selected.length, w.name)}</small>}
          {channels.length > MAX_TG_CHANNELS && <small className="gm-hint" style={{ margin: 0 }}>{w.maxChannels(MAX_TG_CHANNELS)}</small>}
        </div>
      )}
    </>
  );
}

/** The post options and the live limits, shown while Telegram is switched on. */
export function TelegramFields({
  w,
  form,
  set,
  textLength,
  count,
  problems,
}: {
  w: PublishWords;
  form: TgForm;
  set: <K extends keyof TgForm>(key: K, value: TgForm[K]) => void;
  textLength: number;
  count: number;
  problems: readonly string[];
}) {
  const row = (key: keyof TgForm, label: string, hint: string) => (
    <label className="gm-check" style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 8 }}>
      <input type="checkbox" checked={form[key]} onChange={(e) => set(key, e.target.checked)} />
      <span>
        {label}
        <small className="gm-hint" style={{ display: "block", margin: 0 }}>{hint}</small>
      </span>
    </label>
  );
  return (
    <div className="gm-tt">
      <p className="gm-sec" style={{ marginTop: 0 }}>{w.options.title}</p>
      {row("silent", w.options.silent, w.options.silentHint)}
      {row("protect", w.options.protect, w.options.protectHint)}
      {row("pin", w.options.pin, w.options.pinHint)}
      {row("noPreview", w.options.noPreview, w.options.noPreviewHint)}
      {count > 0 && row("split", w.options.split, w.options.splitHint)}
      <small className={`gm-time ${problems.length ? "gm-err" : ""}`} style={{ display: "block", marginTop: 8 }}>
        {w.counter(textLength, telegramTextMax(count, form.split))}
      </small>
      <small className="gm-hint" style={{ display: "block", margin: "4px 0 0" }}>{w.limits}</small>
      {problems.map((p) => (
        <small key={p} className="gm-err" style={{ display: "block", margin: "4px 0 0" }}>{p}</small>
      ))}
    </div>
  );
}
