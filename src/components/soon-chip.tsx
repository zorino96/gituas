"use client";

import { useLang } from "@/lib/i18n/client";
import { SOON_TEXT } from "@/lib/platform/coming-soon";

/** A disabled "coming soon" stand-in for a connect button, in the person's language (the words of the coming-soon list). */
export function TikTokSoonChip({ block = false }: { block?: boolean }) {
  const text = SOON_TEXT.tiktok_connect[useLang()];
  return (
    <span className={`gm-btn small quiet${block ? " block" : ""}`} role="status" aria-disabled="true" data-soon="tiktok" style={{ opacity: 0.7, cursor: "default", whiteSpace: "normal", textAlign: "start" }}>
      {text.soon}
    </span>
  );
}
