"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramProfileWords } from "@/lib/i18n/telegram-profile";
import type { BotCommand } from "@/lib/telegram/api-profile";
import { TG_COMMANDS_MAX, TG_DESC_MAX, TG_NAME_MAX, TG_SHORT_MAX } from "@/lib/telegram/rules";
import type { ProfileLang, SaveField } from "@/lib/telegram/profile";
import { upload } from "@/lib/upload-client";
import { Ltr } from "./ltr";
import {
  applyDefaultsAction,
  loadProfileAction,
  saveProfileAction,
  saveWelcomeAction,
  setPhotoAction,
  type ProfileData,
} from "./profile-actions";

const LANGS: ProfileLang[] = ["", "ar", "en"];
type Texts = Record<ProfileLang, string>;
type Cmds = Record<ProfileLang, BotCommand[]>;
type Draft = { name: Texts; short: Texts; description: Texts; commands: Cmds };

const count = (s: string) => [...s].length;
// Outside the component: the name of an uploaded file is not part of what renders.
const stamp = () => Date.now();

function fieldValue<T>(f: { ok: true; value: T } | { ok: false }, empty: T): T {
  return f.ok ? f.value : empty;
}

function draftOf(data: ProfileData): Draft {
  const pick = <T,>(per: Record<ProfileLang, { ok: true; value: T } | { ok: false; code: string; message: string }>, empty: T): Record<ProfileLang, T> => ({
    "": fieldValue(per[""], empty),
    ar: fieldValue(per.ar, empty),
    en: fieldValue(per.en, empty),
  });
  const p = data.profile;
  return {
    name: pick(p.name, ""),
    short: pick(p.short, ""),
    description: pick(p.description, ""),
    commands: pick<BotCommand[]>(p.commands, []),
  };
}

/** Only what changed since the last read, so unchanged fields cost no Telegram call. */
function patchOf(base: Draft, now: Draft) {
  const patch: { name: Partial<Texts>; short: Partial<Texts>; description: Partial<Texts>; commands: Partial<Cmds> } = { name: {}, short: {}, description: {}, commands: {} };
  for (const l of LANGS) {
    for (const k of ["name", "short", "description"] as const) if (now[k][l] !== base[k][l]) patch[k][l] = now[k][l];
    if (JSON.stringify(now.commands[l]) !== JSON.stringify(base.commands[l])) patch.commands[l] = now.commands[l];
  }
  return patch;
}

export function ProfileCard() {
  const lang = useLang();
  const w = telegramProfileWords(lang);
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState<Draft | null>(null);
  const [welcome, setWelcome] = useState("");
  const [tab, setTab] = useState<ProfileLang>("");
  const [menuOn, setMenuOn] = useState(false);
  const [wantMenu, setWantMenu] = useState(false);
  const [results, setResults] = useState<Record<string, SaveField> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [photoHelp, setPhotoHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);

  function show(e: string) {
    setError(e === "off" ? w.errors.off : e);
  }

  function absorb(d: ProfileData) {
    const dr = draftOf(d);
    setData(d);
    setDraft(dr);
    setBase(structuredClone(dr));
    setWelcome(d.welcome ?? "");
    setMenuOn(d.profile.menu.ok && d.profile.menu.value === "commands");
    setWantMenu(false);
  }

  async function reload() {
    const r = await loadProfileAction();
    if (r.ok) absorb(r);
    else show(r.error);
  }

  useEffect(() => {
    let live = true;
    void loadProfileAction().then((r) => {
      if (!live) return;
      if (r.ok) absorb(r);
      else show(r.error);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error && !data) return <div className="gm-card"><h2>{w.title}</h2><p className="gm-err">{error}</p></div>;
  if (!data || !draft || !base) return <div className="gm-card"><h2>{w.title}</h2><p className="gm-hint">{w.loading}</p></div>;

  const label = (key: string) => {
    const [name, l] = key.split(":");
    const f = (w.fields as Record<string, string>)[name] ?? name;
    if (name === "welcome") return w.welcome.title;
    return l ? `${f} (${l === "ar" ? w.langTabs.ar : w.langTabs.en})` : f;
  };

  const setText = (k: "name" | "short" | "description", v: string) => setDraft({ ...draft, [k]: { ...draft[k], [tab]: v } });
  const setCmds = (list: BotCommand[]) => setDraft({ ...draft, commands: { ...draft.commands, [tab]: list } });
  const cmds = draft.commands[tab];

  function save() {
    setError(null);
    setNote(null);
    setResults(null);
    start(async () => {
      const patch = patchOf(base!, draft!);
      const r = await saveProfileAction({ ...patch, ...(wantMenu && !menuOn ? { menu: "commands" as const } : {}) });
      if (!r.ok) return show(r.error);
      setResults(r.fields);
      await reload();
    });
  }

  function fill() {
    if (!window.confirm(w.fillConfirm)) return;
    setError(null);
    setNote(null);
    start(async () => {
      const r = await applyDefaultsAction();
      if (!r.ok) return show(r.error);
      setResults(r.fields);
      await reload();
    });
  }

  function saveWelcome() {
    setError(null);
    setNote(null);
    start(async () => {
      const r = await saveWelcomeAction(welcome);
      if (!r.ok) return show(r.error);
      setNote(w.welcome.saved);
    });
  }

  async function setPicture(source: string | null) {
    setError(null);
    setNote(null);
    setPhotoHelp(false);
    const r = await setPhotoAction(source);
    if (r.ok) return setNote(source === null ? w.photo.removed : w.photo.done);
    if ("botfather" in r && r.botfather) setPhotoHelp(true);
    else show(r.error);
  }

  async function pickFile(f: File | undefined) {
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) return show(w.errors.not_image);
    setBusy(true);
    try {
      const ext = f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg";
      const blob = await upload(`merchant/${data!.tenantId}/tg-${stamp()}.${ext}`, f, { access: "public", handleUploadUrl: "/api/app/upload", contentType: f.type });
      await setPicture(blob.url);
    } catch {
      show(w.errors.failed);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  const failed = results ? Object.entries(results) : [];
  const text = (k: "name" | "short" | "description", max: number, rows?: number) => {
    const v = draft[k][tab];
    const over = count(v) > max;
    return (
      <div className="gm-field">
        <label htmlFor={`tgp-${k}`}>{w.fields[k]}</label>
        {rows ? (
          <textarea id={`tgp-${k}`} className="gm-textarea" dir="auto" rows={rows} value={v} onChange={(e) => setText(k, e.target.value)} />
        ) : (
          <input id={`tgp-${k}`} className="gm-input" dir="auto" value={v} onChange={(e) => setText(k, e.target.value)} />
        )}
        <p className={over ? "gm-err" : "gm-hint"}>{w.counter(count(v), max)}</p>
      </div>
    );
  };

  return (
    <div className="gm-card">
      <h2>{w.title}</h2>
      <p className="gm-hint">{w.intro}</p>
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="gm-btn quiet small" onClick={fill} disabled={pending}>
          {w.fillFromShop}
        </button>
        <span className="gm-hint">{w.fillHint}</span>
      </div>

      <div className="gm-row" role="tablist" style={{ gap: 6, margin: "12px 0" }}>
        {LANGS.map((l) => (
          <button key={l || "default"} type="button" role="tab" aria-selected={tab === l} className={tab === l ? "gm-btn small" : "gm-btn quiet small"} onClick={() => setTab(l)}>
            {l === "" ? w.langTabs.default : l === "ar" ? w.langTabs.ar : w.langTabs.en}
          </button>
        ))}
      </div>
      {tab === "" && <p className="gm-hint">{w.defaultLangHint}</p>}

      {text("name", TG_NAME_MAX)}
      {text("short", TG_SHORT_MAX, 2)}
      {text("description", TG_DESC_MAX, 6)}

      <h3>{w.commands.title}</h3>
      <p className="gm-hint"><Ltr text={w.commands.explain} /></p>
      {cmds.map((c, i) => (
        <div key={i} className="gm-row" style={{ gap: 8, marginBottom: 6 }}>
          <input
            className="gm-input gm-ltr"
            dir="ltr"
            style={{ maxWidth: 160 }}
            aria-label={w.commands.commandLabel}
            value={c.command}
            maxLength={32}
            onChange={(e) => setCmds(cmds.map((x, j) => (j === i ? { ...x, command: e.target.value.replace(/^\//, "").toLowerCase() } : x)))}
          />
          <input
            className="gm-input"
            dir="auto"
            style={{ flex: 1, minWidth: 0 }}
            aria-label={w.commands.descriptionLabel}
            value={c.description}
            maxLength={256}
            onChange={(e) => setCmds(cmds.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))}
          />
          <button type="button" className="gm-btn quiet small" onClick={() => setCmds(cmds.filter((_, j) => j !== i))}>
            {w.commands.remove}
          </button>
        </div>
      ))}
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="gm-btn quiet small"
          disabled={cmds.length >= TG_COMMANDS_MAX}
          onClick={() => setCmds([...cmds, { command: "", description: "" }])}
        >
          {w.commands.add}
        </button>
        <button type="button" className="gm-btn quiet small" onClick={() => setCmds(data.defaults.commands[tab])}>
          {w.commands.restoreDefaults}
        </button>
        {cmds.length >= TG_COMMANDS_MAX && <span className="gm-hint">{w.commands.full}</span>}
      </div>

      <div className="gm-field" style={{ marginTop: 12 }}>
        <label>
          <input type="checkbox" checked={menuOn || wantMenu} disabled={menuOn} onChange={(e) => setWantMenu(e.target.checked)} /> {menuOn ? w.menu.on : w.menu.label}
        </label>
        <p className="gm-hint">{w.menu.hint}</p>
      </div>

      <button type="button" className="gm-btn" onClick={save} disabled={pending}>
        {pending ? w.saving : w.save}
      </button>
      {failed.length > 0 && (
        <ul className="gm-hint" style={{ marginTop: 8 }}>
          {failed.map(([key, f]) => (
            <li key={key} className={f.ok ? "gm-ok" : "gm-err"}>
              {label(key)}: {f.ok ? w.results.ok : w.results[f.code]}
              {!f.ok && f.code === "telegram" ? ` (${f.message})` : ""}
            </li>
          ))}
        </ul>
      )}

      <h3 style={{ marginTop: 18 }}>{w.welcome.title}</h3>
      <p className="gm-hint">{w.welcome.hint}</p>
      <div className="gm-field">
        <textarea className="gm-textarea" dir="auto" rows={4} maxLength={1000} aria-label={w.welcome.title} value={welcome} onChange={(e) => setWelcome(e.target.value)} />
        <p className="gm-hint">{w.counter(count(welcome), 1000)}</p>
      </div>
      <div className="gm-bubble" dir="auto" aria-label={w.welcome.preview} style={{ marginBottom: 8, whiteSpace: "pre-wrap" }}>
        {welcome.trim() || data.defaults.welcome || w.welcome.empty}
      </div>
      <button type="button" className="gm-btn quiet" onClick={saveWelcome} disabled={pending}>
        {w.welcome.save}
      </button>

      <h3 style={{ marginTop: 18 }}>{w.photo.title}</h3>
      <p className="gm-hint">{w.photo.hint}</p>
      <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => void pickFile(e.target.files?.[0])} />
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="gm-btn quiet small" disabled={busy} onClick={() => file.current?.click()}>
          {busy ? w.photo.uploading : w.photo.upload}
        </button>
        <button type="button" className="gm-btn quiet small" disabled={busy} onClick={() => void setPicture(null)}>
          {w.photo.remove}
        </button>
      </div>
      {data.pictures.length > 0 && (
        <>
          <p className="gm-hint">{w.photo.pickTitle}</p>
          <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
            {data.pictures.map((u) => (
              <button key={u} type="button" className="gm-btn quiet small" disabled={busy} onClick={() => void setPicture(u)} style={{ padding: 2 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="gm-thumb" src={u} alt="" />
              </button>
            ))}
          </div>
        </>
      )}
      {photoHelp && <p className="gm-note warn"><Ltr text={w.photo.botfather} /></p>}

      {note ? <p className="gm-ok">{note}</p> : null}
      {error ? <p className="gm-err">{error}</p> : null}
    </div>
  );
}
