"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { LANGS, type Lang } from "@/lib/i18n/lang";
import { setPartnerLangAction } from "./lang-actions";

/** Kurdish / Arabic / English for the partner pages (the same chips as the shop's switch, without the shop's providers). */
export function PartnerLangSwitch({ lang }: { lang: Lang }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <nav className="gm-langs pt-langs" aria-label="Language">
      {LANGS.map((o) => (
        <button
          key={o.lang}
          type="button"
          className="gm-chip"
          aria-pressed={lang === o.lang}
          disabled={pending}
          onClick={() => {
            if (o.lang === lang) return;
            start(async () => {
              await setPartnerLangAction(o.lang);
              router.refresh();
            });
          }}
        >
          {o.label}
        </button>
      ))}
    </nav>
  );
}
