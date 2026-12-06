"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { useLang } from "@/lib/i18n/client";
import { LANGS } from "@/lib/i18n/lang";
import { setLangAction, setMcpLangAction } from "./lang-actions";

/**
 * Kurdish / Arabic / English, for the pages people see before they sign in.
 * `mcp` is for the pages an AI app sends a person to: the choice then lasts only for that visit and the saved shop language stays as it was.
 */
export function LangSwitch({ mcp = false }: { mcp?: boolean } = {}) {
  const current = useLang();
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <nav className="gm-langs" aria-label="Language">
      {LANGS.map((o) => (
        <button
          key={o.lang}
          type="button"
          className="gm-chip"
          aria-pressed={current === o.lang}
          disabled={pending}
          onClick={() => {
            if (o.lang === current) return;
            start(async () => {
              await (mcp ? setMcpLangAction : setLangAction)(o.lang);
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
