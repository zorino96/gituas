"use client";

import { useState, useTransition } from "react";

import type { Lang } from "@/lib/i18n/lang";
import { num } from "@/lib/i18n/num";
import { SCREENS_FIX_WORDS } from "@/lib/i18n/screens-fix-words";
import { OWN_LINKS_WORDS } from "@/lib/i18n/own-links-words";
import { addOwnLinkAction, removeOwnLinkAction, type OwnLinksResult } from "./actions";

/** The list, and for an owner or admin the one field that adds to it. `add` only fills the field: the button is what saves. */
export function LinksClient({ lang, workspaceId, canChange, initial, add, max, entryMax }: { lang: Lang; workspaceId: string; canChange: boolean; initial: string[]; add: string; max: number; entryMax: number }) {
  const t = OWN_LINKS_WORDS[lang];
  const [items, setItems] = useState(initial);
  const [value, setValue] = useState(add);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  // Said as soon as it is pasted; the server refuses it too.
  const tooLong = value.trim().length > entryMax ? SCREENS_FIX_WORDS[lang].linkTooLong(lang === "en" ? String(entryMax) : num(entryMax)) : null;

  function run(action: Promise<OwnLinksResult>, after: () => void) {
    start(async () => {
      const r = await action.catch((): OwnLinksResult => ({ ok: false, code: "failed" }));
      if (!r.ok) {
        setMessage({ ok: false, text: t[r.code] });
        return;
      }
      setItems(r.items);
      after();
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    run(addOwnLinkAction(workspaceId, value), () => {
      setValue("");
      setMessage({ ok: true, text: t.saved });
    });
  }

  return (
    <>
      {canChange ? (
        <div className="gm-card">
          <form onSubmit={submit} noValidate style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {value.trim() !== "" && (
              <div>
                <p className="gm-hint" style={{ margin: "0 0 6px" }}>{t.check}</p>
                <p dir="ltr" style={{ margin: 0, fontSize: 20, fontWeight: 700, overflowWrap: "anywhere", textAlign: "left" }}>{value.trim()}</p>
              </div>
            )}
            <p className="gm-note warn" style={{ margin: 0 }}>{t.warn}</p>
            <div className="gm-field">
              <label htmlFor="own-link">{t.label}</label>
              <input id="own-link" className="gm-input gm-ltr" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://" autoComplete="off" autoCapitalize="none" spellCheck={false} />
              {tooLong && <p className="gm-err" role="alert">{tooLong}</p>}
            </div>
            <div>
              <button type="submit" className="gm-btn" disabled={pending || !value.trim() || !!tooLong}>{t.add}</button>
            </div>
            {message && <p className={message.ok ? "gm-ok" : "gm-err"} role="status">{message.text}</p>}
          </form>
        </div>
      ) : (
        <p className="gm-note">{t.forbidden}</p>
      )}

      <p className="gm-sec">{t.list} <bdi dir="ltr">{items.length} / {max}</bdi></p>
      {items.length === 0 ? (
        <p className="gm-hint">{t.empty}</p>
      ) : (
        items.map((item) => (
          <div className="gm-card gm-row" key={item} style={{ justifyContent: "space-between" }}>
            <bdi dir="ltr" style={{ overflowWrap: "anywhere", minWidth: 0 }}>{item}</bdi>
            {canChange && (
              <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => { setMessage(null); run(removeOwnLinkAction(workspaceId, item), () => undefined); }}>
                {t.remove}
              </button>
            )}
          </div>
        ))
      )}
    </>
  );
}
