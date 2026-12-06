"use client";

import { useRef, useState, useTransition } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { waRichCopy } from "@/lib/i18n/wa-template-rich";
import { upload } from "@/lib/upload-client";
import { emptyRichInput, type RichButtonType, type RichHeader, type RichInput } from "@/lib/whatsapp/template-create-rules";
import { placeholders } from "@/lib/whatsapp/template-rules";
import { createRichWhatsAppTemplateAction, editWhatsAppTemplateAction, type Result } from "./actions";

const LANGS = ["ar", "en_US", "en", "tr", "fa"] as const;
const CATEGORIES = ["UTILITY", "MARKETING"] as const;
const SAMPLE_TYPES: Record<string, string> = { IMAGE: "image/jpeg,image/png", VIDEO: "video/mp4", DOCUMENT: "application/pdf" };

/**
 * The full template form (G-26): header (none, text, picture, video, file), body with an example for every variable, footer and buttons.
 * `edit` fills it from an existing template; then only the components change (name, language and category stay).
 */
export function TemplateBuilder({
  workspaceId,
  edit,
  onDone,
}: {
  workspaceId: string;
  edit?: { id: string; name: string; input: RichInput } | null;
  onDone?: () => void;
}) {
  const t = useT().wa;
  const rc = waRichCopy(useLang());
  const [meta, setMeta] = useState({ name: "", language: "ar", category: "UTILITY" });
  const [f, setF] = useState<RichInput>(edit?.input ?? emptyRichInput());
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");

  const vars = placeholders(f.body);
  const bodyVars = /^\d+$/.test(vars[0] ?? "1") ? [...vars].sort((a, b) => Number(a) - Number(b)) : vars;
  const headerVars = f.header === "text" ? placeholders(f.headerText) : [];
  const set = (patch: Partial<RichInput>) => setF((p) => ({ ...p, ...patch }));
  const setButton = (i: number, patch: Partial<RichInput["buttons"][number]>) => set({ buttons: f.buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const addButton = (type: RichButtonType) => set({ buttons: [...f.buttons, { type, text: "", value: "", example: "" }] });

  async function pickFile(file: File | undefined) {
    if (!file || (f.header !== "IMAGE" && f.header !== "VIDEO" && f.header !== "DOCUMENT")) return;
    setNote(null);
    setBusy(true);
    try {
      const ext = file.type === "image/png" ? "png" : file.type === "video/mp4" ? "mp4" : file.type === "application/pdf" ? "pdf" : "jpg";
      // A PDF may only go to the documents folder of the upload rules; a picture or video to the general one.
      const folder = f.header === "DOCUMENT" ? "chat-doc/" : "";
      const blob = await upload(`merchant/${workspaceId}/${folder}wa-tpl-${Date.now()}.${ext}`, file, { access: "public", handleUploadUrl: "/api/app/upload", contentType: file.type });
      set({ headerMediaUrl: blob.url });
      setFileName(file.name);
    } catch {
      setNote({ ok: false, text: rc.reasons.media_failed });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const submit = () =>
    start(async () => {
      const r: Result = edit ? await editWhatsAppTemplateAction(edit.id, f) : await createRichWhatsAppTemplateAction({ ...meta, form: f });
      if (r.ok) {
        setNote({ ok: true, text: edit ? rc.saved : rc.submitted });
        if (!edit) {
          setF(emptyRichInput());
          setMeta({ ...meta, name: "" });
          setFileName("");
        }
        onDone?.();
      } else setNote({ ok: false, text: r.error });
    });

  const ready = f.body.trim() !== "" && (edit || meta.name.trim() !== "");

  return (
    <div className="gm-card">
      {edit ? <p className="gm-note" dir="auto">{rc.editing(edit.name)}</p> : <p className="gm-hint">{rc.richHint}</p>}

      {!edit && (
        <>
          <div className="gm-field">
            <label htmlFor="rt-name">{t.tplName}</label>
            <input id="rt-name" className="gm-input gm-ltr" dir="ltr" placeholder="order_ready" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
          </div>
          <div className="gm-row" style={{ gap: 10, flexWrap: "wrap" }}>
            <div className="gm-field" style={{ flex: 1, minWidth: 160 }}>
              <label htmlFor="rt-lang">{t.tplLanguage}</label>
              <select id="rt-lang" className="gm-input" value={meta.language} onChange={(e) => setMeta({ ...meta, language: e.target.value })}>
                {LANGS.map((l) => (
                  <option key={l} value={l}>{t.languages[l]}</option>
                ))}
              </select>
            </div>
            <div className="gm-field" style={{ flex: 1, minWidth: 160 }}>
              <label htmlFor="rt-cat">{t.tplCategory}</label>
              <select id="rt-cat" className="gm-input" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{t.categories[c]}</option>
                ))}
              </select>
            </div>
          </div>
        </>
      )}

      <div className="gm-field">
        <label htmlFor="rt-header">{rc.headerLabel}</label>
        <select id="rt-header" className="gm-input" value={f.header} onChange={(e) => { set({ header: e.target.value as RichHeader, headerMediaUrl: "" }); setFileName(""); }}>
          {(["none", "text", "IMAGE", "VIDEO", "DOCUMENT"] as const).map((h) => (
            <option key={h} value={h}>{rc.header[h]}</option>
          ))}
        </select>
      </div>
      {f.header === "text" && (
        <>
          <div className="gm-field">
            <label htmlFor="rt-htext">{rc.headerTextLabel}</label>
            <input id="rt-htext" className="gm-input" dir="auto" maxLength={60} value={f.headerText} onChange={(e) => set({ headerText: e.target.value })} />
          </div>
          {headerVars.length > 0 && (
            <div className="gm-field">
              <label htmlFor="rt-hex">{rc.exampleFor(headerVars[0])}</label>
              <input id="rt-hex" className="gm-input" dir="auto" maxLength={200} value={f.headerExample} onChange={(e) => set({ headerExample: e.target.value })} />
            </div>
          )}
        </>
      )}
      {(f.header === "IMAGE" || f.header === "VIDEO" || f.header === "DOCUMENT") && (
        <div className="gm-field">
          <label>{rc.sampleLabel}</label>
          <input ref={fileRef} type="file" hidden accept={SAMPLE_TYPES[f.header]} onChange={(e) => void pickFile(e.target.files?.[0])} />
          <div className="gm-row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="gm-btn quiet small" disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? rc.uploading : rc.pickSample}
            </button>
            {f.headerMediaUrl ? <span className="gm-text" dir="auto">{fileName || "✓"}</span> : null}
          </div>
          <p className="gm-hint">{rc.sampleHint[f.header]}</p>
        </div>
      )}

      <div className="gm-field">
        <label htmlFor="rt-body">{t.tplBody}</label>
        <textarea id="rt-body" className="gm-textarea" dir="auto" rows={5} maxLength={1024} value={f.body} onChange={(e) => set({ body: e.target.value })} />
        <p className="gm-hint">{rc.bodyHint}</p>
      </div>
      {bodyVars.map((v) => (
        <div className="gm-field" key={v}>
          <label htmlFor={`rt-ex-${v}`}>{rc.exampleFor(v)}</label>
          <input id={`rt-ex-${v}`} className="gm-input" dir="auto" maxLength={200} value={f.examples[v] ?? ""} onChange={(e) => set({ examples: { ...f.examples, [v]: e.target.value } })} />
        </div>
      ))}

      <div className="gm-field">
        <label htmlFor="rt-footer">{rc.footerLabel}</label>
        <input id="rt-footer" className="gm-input" dir="auto" maxLength={60} value={f.footer} onChange={(e) => set({ footer: e.target.value })} />
      </div>

      <p className="gm-sec">{rc.buttonsSec}</p>
      {f.buttons.map((b, i) => (
        <div key={i} className="gm-target" style={{ display: "block" }}>
          <div className="gm-field">
            <label htmlFor={`rt-bt-${i}`}>{b.type === "quick_reply" ? rc.addQuick.replace("+ ", "") : b.type === "url" ? rc.addLink.replace("+ ", "") : rc.addPhone.replace("+ ", "")}: {rc.buttonText}</label>
            <input id={`rt-bt-${i}`} className="gm-input" dir="auto" maxLength={25} value={b.text} onChange={(e) => setButton(i, { text: e.target.value })} />
          </div>
          {b.type !== "quick_reply" && (
            <div className="gm-field">
              <label htmlFor={`rt-bv-${i}`}>{b.type === "url" ? rc.linkValue : rc.phoneValue}</label>
              <input id={`rt-bv-${i}`} className="gm-input gm-ltr" dir="ltr" inputMode={b.type === "phone" ? "tel" : "url"} value={b.value} onChange={(e) => setButton(i, { value: e.target.value })} />
            </div>
          )}
          {b.type === "url" && b.value.trim().endsWith("{{1}}") && (
            <div className="gm-field">
              <label htmlFor={`rt-be-${i}`}>{rc.linkExample}</label>
              <input id={`rt-be-${i}`} className="gm-input gm-ltr" dir="ltr" inputMode="url" value={b.example} onChange={(e) => setButton(i, { example: e.target.value })} />
            </div>
          )}
          <button type="button" className="gm-btn quiet small" onClick={() => set({ buttons: f.buttons.filter((_, j) => j !== i) })}>
            {rc.removeButton}
          </button>
        </div>
      ))}
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
        <button type="button" className="gm-btn quiet small" disabled={f.buttons.length >= 10} onClick={() => addButton("quick_reply")}>{rc.addQuick}</button>
        <button type="button" className="gm-btn quiet small" disabled={f.buttons.filter((b) => b.type === "url").length >= 2} onClick={() => addButton("url")}>{rc.addLink}</button>
        <button type="button" className="gm-btn quiet small" disabled={f.buttons.some((b) => b.type === "phone")} onClick={() => addButton("phone")}>{rc.addPhone}</button>
      </div>

      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="gm-btn" disabled={pending || busy || !ready} onClick={submit}>
          {pending ? t.creating : edit ? rc.save : rc.submit}
        </button>
        {edit && onDone ? (
          <button type="button" className="gm-btn quiet" disabled={pending} onClick={onDone}>{rc.cancel}</button>
        ) : null}
      </div>
      {note ? <p className={note.ok ? "gm-ok" : "gm-err"}>{note.text}</p> : null}
    </div>
  );
}
