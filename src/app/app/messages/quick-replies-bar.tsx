"use client";

import { MessageSquareQuote } from "lucide-react";

import { useLang } from "@/lib/i18n/client";
import { payloadFor, REPLY_KINDS, REPLY_WORDS, type QuickReplyInput, type ReplyKind } from "@/lib/shop/quick-replies";

const WORDS = {
  ckb: { label: "دوگمەی خێرا", hint: "کڕیار وەک دوگمە دەیبینێت؛ کاتێک دەستی لێ دەدات، پرسیارەکەی دەگاتە نامەکانت." },
  ar: { label: "أزرار الرد السريع", hint: "تظهر للمشتري كأزرار؛ عند الضغط عليها يصلك سؤاله مباشرة." },
  en: { label: "Quick replies", hint: "The buyer sees these as buttons; a tap comes back as their question." },
} as const;

/** What the picked buttons send: the Send API's quick_replies (the server cuts titles to 20 characters). */
export function pickedReplies(picked: readonly ReplyKind[], lang: "ckb" | "ar" | "en"): QuickReplyInput[] {
  return REPLY_KINDS.filter((k) => picked.includes(k)).map((k) => ({ title: REPLY_WORDS[lang][k].title, payload: payloadFor(k, lang) }));
}

/** Tap-to-answer buttons the owner can add to the next manual message. Instagram and Messenger only. */
export function QuickRepliesBar({ picked, onChange }: { picked: ReplyKind[]; onChange: (next: ReplyKind[]) => void }) {
  const lang = useLang();
  const w = WORDS[lang];
  return (
    <div style={{ marginTop: 10 }}>
      <p className="gm-hint" style={{ marginBottom: 6 }}>
        <MessageSquareQuote size={13} aria-hidden="true" style={{ verticalAlign: "-2px", marginInlineEnd: 4 }} />
        {w.label} — {w.hint}
      </p>
      <div className="gm-chips" role="group" aria-label={w.label}>
        {REPLY_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className="gm-chip"
            aria-pressed={picked.includes(k)}
            onClick={() => onChange(picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k])}
          >
            {REPLY_WORDS[lang][k].title}
          </button>
        ))}
      </div>
    </div>
  );
}
