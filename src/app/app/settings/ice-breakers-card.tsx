"use client";

// Settings > Instagram: the quick questions a new chat shows (up to 4) and the persistent menu (up to 5). Both are saved to the
// connected Instagram account. Saving an empty part removes it from the account.

import { useEffect, useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { iceWords, type IceWords } from "@/lib/i18n/ice-words";
import { defaultIceBreakers, MAX_ICE_BREAKERS, MAX_MENU_ITEMS, type IceBreaker, type MenuItem, type ProfileError } from "@/lib/shop/ice-breakers";
import { loadIgProfileAction, saveIceBreakersAction, saveMenuAction } from "./ice-breakers-actions";

type IceRow = { question: string; payload: string };
type MenuRow = { type: "postback" | "web_url"; title: string; payload: string; url: string };
type Note = { section: "ice" | "menu"; ok: boolean; text: string };

const toIceRows = (items: IceBreaker[]): IceRow[] => items.map((i) => ({ question: i.question, payload: i.payload }));
const toMenuRows = (items: MenuItem[]): MenuRow[] =>
  items.map((i) => (i.type === "web_url" ? { type: "web_url", title: i.title, payload: "", url: i.url } : { type: "postback", title: i.title, payload: i.payload, url: "" }));

function refusal(w: IceWords, code: ProfileError | "platform" | "forbidden", index: number | undefined, max: number): string {
  const row = (index ?? 0) + 1;
  switch (code) {
    case "too_many":
      return w.tooMany(max);
    case "missing":
      return w.missing(row);
    case "too_long":
      return w.tooLong(row);
    case "bad_url":
      return w.badUrl(row);
    case "platform":
      return w.platform;
    default:
      return w.saveFailed;
  }
}

export function IceBreakersCard({ workspaceId }: { workspaceId: string }) {
  const lang = useLang();
  const w = iceWords(lang);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [ice, setIce] = useState<IceRow[]>([]);
  const [menu, setMenu] = useState<MenuRow[]>([]);
  const [iceOk, setIceOk] = useState(true);
  const [menuOk, setMenuOk] = useState(true);
  const [note, setNote] = useState<Note | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    loadIgProfileAction(workspaceId)
      .then((r) => {
        if (!alive) return;
        if (!r.ok) {
          setLoadFailed(true);
        } else {
          if (r.ice.ok) setIce(toIceRows(r.ice.items));
          else setIceOk(false);
          if (r.menu.ok) setMenu(toMenuRows(r.menu.items));
          else setMenuOk(false);
        }
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [workspaceId]);

  // The payload follows the question while the owner has not changed it by hand (the standard questions are "question" = "payload" text).
  const editIce = (i: number, question: string) =>
    setIce((rows) => rows.map((r, j) => (j === i ? { question, payload: r.payload === r.question ? question : r.payload } : r)));
  const editMenu = (i: number, patch: Partial<MenuRow>) =>
    setMenu((rows) =>
      rows.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r, ...patch };
        if (patch.title !== undefined && r.type === "postback" && r.payload === r.title) next.payload = patch.title;
        return next;
      }),
    );

  function submitIce(rows: IceRow[]) {
    setNote(null);
    start(async () => {
      try {
        const r = await saveIceBreakersAction(workspaceId, rows);
        if (r.ok) {
          setIce(toIceRows(r.items));
          setNote({ section: "ice", ok: true, text: r.items.length ? w.saved : w.cleared });
        } else {
          setNote({ section: "ice", ok: false, text: refusal(w, r.code, r.index, MAX_ICE_BREAKERS) });
        }
      } catch {
        setNote({ section: "ice", ok: false, text: w.saveFailed });
      }
    });
  }

  function submitMenu(rows: MenuRow[]) {
    setNote(null);
    start(async () => {
      try {
        const r = await saveMenuAction(workspaceId, rows);
        if (r.ok) {
          setMenu(toMenuRows(r.items));
          setNote({ section: "menu", ok: true, text: r.items.length ? w.saved : w.cleared });
        } else {
          setNote({ section: "menu", ok: false, text: refusal(w, r.code, r.index, MAX_MENU_ITEMS) });
        }
      } catch {
        setNote({ section: "menu", ok: false, text: w.saveFailed });
      }
    });
  }

  const noteFor = (section: Note["section"]) =>
    note?.section === section ? (
      <p className={note.ok ? "gm-ok" : "gm-err"} role={note.ok ? "status" : "alert"} style={{ margin: 0 }}>
        {note.text}
      </p>
    ) : null;

  return (
    <div className="gm-card gm-stack">
      <p className="gm-hint" style={{ margin: 0 }}>
        {w.hint}
      </p>
      {!loaded && !loadFailed && <p className="gm-hint" role="status">{w.loading}</p>}
      {loadFailed && <p className="gm-err" role="alert">{w.loadFailed}</p>}

      {loaded && !loadFailed && (
        <>
          <div className="gm-stack">
            <b className="kufi">{w.iceTitle}</b>
            <p className="gm-hint" style={{ margin: 0 }}>{w.iceHelp}</p>
            {!iceOk && <p className="gm-err" role="alert" style={{ margin: 0 }}>{w.loadFailed}</p>}
            {ice.map((row, i) => (
              <div key={i} className="gm-row">
                <label className="gm-field" style={{ flex: 1 }}>
                  <span className="gm-hint">{w.questionLabel} {i + 1}</span>
                  <input className="gm-input" value={row.question} maxLength={80} placeholder={w.qPlaceholder} onChange={(e) => editIce(i, e.target.value)} />
                </label>
                <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setIce((rows) => rows.filter((_, j) => j !== i))}>
                  {w.remove}
                </button>
              </div>
            ))}
            <div className="gm-actions">
              <button type="button" className="gm-btn quiet small" disabled={pending || ice.length >= MAX_ICE_BREAKERS} onClick={() => setIce((rows) => [...rows, { question: "", payload: "" }])}>
                {w.addRow}
              </button>
              <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setIce(toIceRows(defaultIceBreakers(lang)))}>
                {w.useStandard}
              </button>
              <button type="button" className="gm-btn small" disabled={pending} onClick={() => submitIce(ice)}>
                {w.save}
              </button>
              {ice.length > 0 && (
                <button type="button" className="gm-btn danger small" disabled={pending} onClick={() => submitIce([])}>
                  {w.clear}
                </button>
              )}
            </div>
            {noteFor("ice")}
          </div>

          <div className="gm-stack">
            <b className="kufi">{w.menuTitle}</b>
            <p className="gm-hint" style={{ margin: 0 }}>{w.menuHelp}</p>
            {!menuOk && <p className="gm-err" role="alert" style={{ margin: 0 }}>{w.loadFailed}</p>}
            {menu.map((row, i) => (
              <div key={i} className="gm-stack" style={{ borderInlineStart: "2px solid var(--line, #ddd)", paddingInlineStart: 10 }}>
                <div className="gm-row">
                  <label className="gm-field" style={{ flex: 1 }}>
                    <span className="gm-hint">{w.titleLabel} {i + 1}</span>
                    <input className="gm-input" value={row.title} maxLength={30} placeholder={w.titlePlaceholder} onChange={(e) => editMenu(i, { title: e.target.value })} />
                  </label>
                  <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setMenu((rows) => rows.filter((_, j) => j !== i))}>
                    {w.remove}
                  </button>
                </div>
                <label className="gm-field">
                  <span className="gm-hint">{w.typeLabel}</span>
                  <select className="gm-input" value={row.type} onChange={(e) => editMenu(i, { type: e.target.value as MenuRow["type"] })}>
                    <option value="postback">{w.typePostback}</option>
                    <option value="web_url">{w.typeWebUrl}</option>
                  </select>
                </label>
                {row.type === "web_url" && (
                  <label className="gm-field">
                    <span className="gm-hint">{w.urlLabel}</span>
                    <input className="gm-input gm-ltr" dir="ltr" value={row.url} maxLength={1000} placeholder={w.urlPlaceholder} onChange={(e) => editMenu(i, { url: e.target.value })} />
                  </label>
                )}
              </div>
            ))}
            <div className="gm-actions">
              <button type="button" className="gm-btn quiet small" disabled={pending || menu.length >= MAX_MENU_ITEMS} onClick={() => setMenu((rows) => [...rows, { type: "postback", title: "", payload: "", url: "" }])}>
                {w.addRow}
              </button>
              <button type="button" className="gm-btn small" disabled={pending} onClick={() => submitMenu(menu)}>
                {w.save}
              </button>
              {menu.length > 0 && (
                <button type="button" className="gm-btn danger small" disabled={pending} onClick={() => submitMenu([])}>
                  {w.clear}
                </button>
              )}
            </div>
            {noteFor("menu")}
          </div>
        </>
      )}
    </div>
  );
}
