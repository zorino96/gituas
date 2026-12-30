"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { useLang, useT } from "@/lib/i18n/client";
import type { WaTemplate } from "@/lib/whatsapp/cloud";
import { isBsuid } from "@/lib/whatsapp/ids";
import type { WaThreadAd } from "@/lib/whatsapp/referral";
import { waMediaCopy } from "@/lib/i18n/wa-media";
import { SCREENS_FIX_WORDS } from "@/lib/i18n/screens-fix-words";
import { waTemplateCopy } from "@/lib/i18n/wa-template";
import { renderTemplate } from "@/lib/whatsapp/template-rules";
import { inputFromComponents, richEditable } from "@/lib/whatsapp/template-create-rules";
import { waRichCopy } from "@/lib/i18n/wa-template-rich";
import type { TemplateNews } from "@/lib/whatsapp/template-events";
import { ago } from "../format";
import { TemplateBuilder } from "./template-builder";
import { OrderNotices } from "./order-notices";
import { IceBreakers } from "./ice-breakers";
import { PaymentWarning } from "./payment-warning";
import { PhoneImport, type PhoneImportView } from "./phone-import";
import type { NoticeRow } from "@/lib/orders/notice";
import type { NoticeSettings } from "@/lib/orders/notice-rules";
import { WaMediaBar, type WaAttachment } from "./media-bar";
import {
  connectWhatsAppAction,
  connectWhatsAppTokenAction,
  createWhatsAppTemplateAction,
  deleteWhatsAppTemplateAction,
  disconnectWhatsAppAction,
  requestContactInfoAction,
  saveShopLocationAction,
  sendShopLocationAction,
  sendWhatsAppAction,
  sendWhatsAppButtonsAction,
  sendWhatsAppMediaAction,
  sendWhatsAppTemplateAction,
  type Result,
} from "./actions";

export interface WaLine {
  id: string;
  from: "them" | "bot" | "you";
  text: string;
  at: string;
  /** The photo, video, file or sticker the buyer sent (our stored copy). */
  media?: { type: "image" | "video" | "document" | "sticker"; url: string };
}

export interface WaChat {
  /** The buyer's WhatsApp id: their phone digits, or their business-scoped user id when WhatsApp hides the number. */
  id: string;
  name: string | null;
  lines: WaLine[];
  lastInboundAt: string | null;
  /** The Click-to-WhatsApp ad the chat started from, when the buyer tapped one. */
  ad?: WaThreadAd | null;
}

/** "Came from an ad" and the ad's headline, when there is one. */
function AdChip({ ad, label }: { ad: WaThreadAd; label: string }) {
  return (
    <span className="gm-time" dir="auto">
      {ad.headline ? `${label} · ${ad.headline}` : label}
    </span>
  );
}

type FbLoginResponse = { authResponse?: { code?: string } | null };
type FbSdk = { init(o: object): void; login(cb: (r: FbLoginResponse) => void, o: object): void };
declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const DAY = 86_400_000;
const LANGS = ["ar", "en_US", "en", "tr", "fa"] as const;
const CATEGORIES = ["UTILITY", "MARKETING"] as const;

function loadFb(appId: string, version: string): Promise<FbSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB!);
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js";
    s.async = true;
    s.defer = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("sdk"));
    document.body.appendChild(s);
  });
}

function Note({ r }: { r: { ok: boolean; text: string } | null }) {
  return r ? <p className={r.ok ? "gm-ok" : "gm-err"}>{r.text}</p> : null;
}

/** What a buyer sent, from our stored copy: the picture, the video, or a link to the file. Sized to fit a phone screen. */
function LineMedia({ media, openFile }: { media: NonNullable<WaLine["media"]>; openFile: string }) {
  const box = { display: "block", maxWidth: "100%", maxHeight: 280, borderRadius: 8, marginTop: 6 } as const;
  if (media.type === "image" || media.type === "sticker") {
    return (
      <a href={media.url} target="_blank" rel="noopener noreferrer">
        <img src={media.url} alt="" loading="lazy" style={media.type === "sticker" ? { ...box, maxHeight: 140 } : box} />
      </a>
    );
  }
  if (media.type === "video") return <video src={media.url} controls preload="metadata" playsInline style={box} />;
  return (
    <a href={media.url} target="_blank" rel="noopener noreferrer" className="gm-btn quiet small" style={{ marginTop: 6 }}>
      {openFile}
    </a>
  );
}

/** Nothing is connected before the person ticked "I own these accounts or may manage them". The screen draws that box. */
interface Authority {
  ack: boolean;
  /** Pressed without the tick: point at the box. */
  onNeedAck: () => void;
}

/** The Embedded Signup button. Also drawn by the chat's Accounts card; `onDone` runs once the number is connected. */
export function Connect({ sdk, ack, onNeedAck, onDone }: Authority & { sdk: { appId: string; configId: string; version: string } | null; onDone?: () => void }) {
  const t = useT().wa;
  const [coexist, setCoexist] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const fb = useRef<FbSdk | null>(null);
  const signup = useRef<{ wabaId: string; phoneNumberId: string } | null>(null);
  const metaStop = useRef<string | null>(null);
  const stopText = () => (metaStop.current ? `${t.cancelled} (Meta: ${metaStop.current})` : t.cancelled);

  useEffect(() => {
    if (!sdk) return;
    // Load early: FB.login must run straight from the click or the browser blocks its pop-up.
    loadFb(sdk.appId, sdk.version).then((f) => (fb.current = f), () => setNote({ ok: false, text: t.sdkFailed }));
    const onMessage = (ev: MessageEvent) => {
      if (!/^https:\/\/(www|web)\.facebook\.com$/.test(ev.origin)) return;
      try {
        const d = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
        if (d?.type !== "WA_EMBEDDED_SIGNUP") return;
        // FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING may carry only waba_id; the server then reads the number from the account.
        if (String(d.event).startsWith("FINISH") && d.data?.waba_id) {
          signup.current = { wabaId: String(d.data.waba_id), phoneNumberId: d.data.phone_number_id ? String(d.data.phone_number_id) : "" };
        }
        // Meta reports a stop or an error with the step it happened on; keep it so the note can say why, not only "not finished".
        if (d.event === "CANCEL" || d.event === "ERROR") {
          const msg = String(d.data?.error_message ?? "").trim().slice(0, 300);
          const step = String(d.data?.current_step ?? "").trim().slice(0, 60);
          const code = String(d.data?.error_code ?? "").trim().slice(0, 20);
          const id = String(d.data?.session_id ?? "").trim().slice(0, 60);
          metaStop.current = [msg, code && `code ${code}`, step && `step: ${step}`, id && `ref: ${id}`].filter(Boolean).join(" · ") || null;
        }
      } catch {
        // other Facebook frames post non-JSON messages
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sdk, t.sdkFailed]);

  async function finish(code: string) {
    // The pop-up's session message can land just after the login callback.
    for (let i = 0; i < 20 && !signup.current; i++) await new Promise((r) => setTimeout(r, 250));
    const s = signup.current;
    if (!s) {
      setBusy(false);
      return setNote({ ok: false, text: stopText() });
    }
    const r = await connectWhatsAppAction({ code, wabaId: s.wabaId, phoneNumberId: s.phoneNumberId, coexist, ack: true });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: t.connectOk } : { ok: false, text: r.error });
    if (r.ok) onDone?.();
  }

  function start() {
    if (!ack) return onNeedAck();
    if (!sdk) return;
    if (!fb.current) return setNote({ ok: false, text: t.sdkFailed });
    signup.current = null;
    metaStop.current = null;
    setNote(null);
    setBusy(true);
    // The SDK rejects async callbacks, so this one only hands off.
    fb.current.login(
      (resp) => {
        const code = resp.authResponse?.code;
        if (!code) {
          setBusy(false);
          setNote({ ok: false, text: stopText() });
          // Meta's stop message can land just after this callback.
          setTimeout(() => setNote({ ok: false, text: stopText() }), 800);
          return;
        }
        void finish(code);
      },
      {
        config_id: sdk.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: coexist ? "whatsapp_business_app_onboarding" : "", sessionInfoVersion: "3" },
      },
    );
  }

  if (!sdk) return <p className="gm-hint">{t.notReady}</p>;
  return (
    <>
      <label className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 6 }}>
        <input type="checkbox" checked={coexist} onChange={(e) => setCoexist(e.target.checked)} style={{ marginTop: 4 }} />
        <span>{t.coexist}</span>
      </label>
      <p className="gm-hint">{t.coexistHint}</p>
      <button type="button" className="gm-btn" onClick={start} disabled={busy}>
        {busy ? t.connecting : t.connect}
      </button>
      <Note r={note} />
    </>
  );
}

/** Connect a number already set up in Meta (its test number, or WhatsApp Manager) with an access token. */
export function ManualConnect({ ack, onNeedAck, onDone }: Authority & { onDone?: () => void }) {
  const t = useT().wa;
  const [f, setF] = useState({ phoneNumberId: "", wabaId: "", token: "" });
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <details style={{ marginTop: 14 }}>
      <summary className="gm-hint" style={{ cursor: "pointer" }}>{t.manualSec}</summary>
      <p className="gm-hint">{t.manualHint}</p>
      <div className="gm-field">
        <label htmlFor="wa-pnid">{t.manualPhoneId}</label>
        <input id="wa-pnid" className="gm-input gm-ltr" dir="ltr" inputMode="numeric" value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} />
      </div>
      <div className="gm-field">
        <label htmlFor="wa-waba">{t.manualWabaId}</label>
        <input id="wa-waba" className="gm-input gm-ltr" dir="ltr" inputMode="numeric" value={f.wabaId} onChange={(e) => setF({ ...f, wabaId: e.target.value })} />
      </div>
      <div className="gm-field">
        <label htmlFor="wa-token">{t.manualToken}</label>
        <input id="wa-token" className="gm-input gm-ltr" dir="ltr" type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} />
      </div>
      <button
        type="button"
        className="gm-btn quiet"
        disabled={pending || !f.phoneNumberId || !f.wabaId || !f.token}
        onClick={() => {
          if (!ack) return onNeedAck();
          start(async () => {
            const r = await connectWhatsAppTokenAction({ ...f, ack: true });
            setNote(r.ok ? { ok: true, text: t.connectOk } : { ok: false, text: r.error });
            if (r.ok) {
              setF({ phoneNumberId: "", wabaId: "", token: "" });
              onDone?.();
            }
          });
        }}
      >
        {pending ? t.connecting : t.manualConnect}
      </button>
      <Note r={note} />
    </details>
  );
}

/** The WhatsApp page's two ways to connect, under the same ownership box the other Connect buttons have. */
export function PageConnect({ sdk }: { sdk: { appId: string; configId: string; version: string } | null }) {
  const s = useT().settings;
  const [ack, setAck] = useState(false);
  const [needAck, setNeedAck] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      setAck(window.localStorage.getItem("gm_authority_ack") === "1");
    } catch {
      /* the box starts empty */
    }
  }, []);
  const onNeedAck = () => {
    setNeedAck(true);
    box.current?.focus();
  };
  return (
    <>
      <label className="gm-row" style={{ gap: 8, alignItems: "flex-start", marginBottom: 10 }}>
        <input
          ref={box}
          type="checkbox"
          checked={ack}
          style={{ marginTop: 4 }}
          onChange={(e) => {
            setAck(e.target.checked);
            try {
              window.localStorage.setItem("gm_authority_ack", e.target.checked ? "1" : "0");
            } catch {
              /* not remembered */
            }
          }}
        />
        <small className="gm-hint">{s.authorityAck}</small>
      </label>
      {needAck && !ack && <p className="gm-err" role="alert">{s.authorityNeeded}</p>}
      <Connect sdk={sdk} ack={ack} onNeedAck={onNeedAck} />
      <ManualConnect ack={ack} onNeedAck={onNeedAck} />
    </>
  );
}

/** The shop pin buyers get as a map location (what the WhatsApp screen shows). */
export interface ShopPinView {
  lat: number;
  lng: number;
  place: string | null;
}

/** The shop's map pin: paste a Google Maps link or the coordinates. Removing it clears the pin. */
function ShopLocation({ pin }: { pin: ShopPinView | null }) {
  const all = useT();
  const t = all.wa;
  const [location, setLocation] = useState("");
  const [place, setPlace] = useState(pin?.place ?? "");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <p className="gm-sec">{t.shopLocSec}</p>
      <div className="gm-card">
        <p className="gm-hint">{t.shopLocHint}</p>
        <p className="gm-hint" dir="auto">
          {pin ? (
            <>
              {t.shopLocCurrent}: <bdi className="gm-ltr" dir="ltr">{pin.lat.toFixed(6)}, {pin.lng.toFixed(6)}</bdi>
              {pin.place ? ` · ${pin.place}` : ""}
            </>
          ) : (
            t.shopLocNone
          )}
        </p>
        <label className="gm-hint" htmlFor="wa-shop-loc">{t.shopLocInput}</label>
        <input id="wa-shop-loc" className="gm-input gm-ltr" dir="ltr" value={location} placeholder="36.19, 44.01" style={{ display: "block", width: "100%", marginBottom: 6 }} onChange={(e) => setLocation(e.target.value)} />
        <label className="gm-hint" htmlFor="wa-shop-place">{t.shopLocPlace}</label>
        <input id="wa-shop-place" className="gm-input" dir="auto" maxLength={100} value={place} style={{ display: "block", width: "100%", marginBottom: 6 }} onChange={(e) => setPlace(e.target.value)} />
        <button
          type="button"
          className="gm-btn"
          disabled={pending || !location.trim()}
          onClick={() =>
            start(async () => {
              const r = await saveShopLocationAction({ location, place });
              setNote(r.ok ? { ok: true, text: t.shopLocSaved } : { ok: false, text: r.error });
              if (r.ok) setLocation("");
            })
          }
        >
          {t.shopLocSave}
        </button>
        {pin ? (
          <button
            type="button"
            className="gm-btn quiet"
            style={{ marginInlineStart: 8 }}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await saveShopLocationAction({ location: "", place: "" });
                setNote(r.ok ? { ok: true, text: t.shopLocCleared } : { ok: false, text: r.error });
                if (r.ok) setPlace("");
              })
            }
          >
            {t.shopLocClear}
          </button>
        ) : null}
        <Note r={note} />
      </div>
    </>
  );
}

export function Chat({ chat, onBack, hasPin, workspaceId }: { chat: WaChat; onBack: () => void; hasPin: boolean; workspaceId: string }) {
  const all = useT();
  const t = all.wa;
  const lang = useLang();
  const media = waMediaCopy(lang);
  const [attached, setAttached] = useState<WaAttachment | null>(null);
  const [text, setText] = useState("");
  const [buttons, setButtons] = useState<string[]>(["", "", ""]);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const titles = buttons.map((b) => b.trim()).filter(Boolean);
  const open = !!chat.lastInboundAt && Date.now() - Date.parse(chat.lastInboundAt) < DAY;
  const hidden = isBsuid(chat.id);

  return (
    <div>
      <div className="gm-row" style={{ marginBottom: 12 }}>
        <button type="button" className="gm-btn quiet small" onClick={onBack} aria-label={t.back}>
          <ArrowRight size={15} aria-hidden="true" />
        </button>
        <div>
          <div className="gm-who" dir="auto">{chat.name ?? (hidden ? t.hiddenNumber : `+${chat.id}`)}</div>
          {hidden ? <span className="gm-time">{t.hiddenNumberHint}</span> : <span className="gm-time gm-ltr" dir="ltr">+{chat.id}</span>}
          {chat.ad ? <div><AdChip ad={chat.ad} label={t.fromAd} /></div> : null}
        </div>
      </div>
      <div className="gm-card">
        {chat.lines.map((l) => (
          <div key={l.id} className={`gm-bubble ${l.from === "them" ? "them" : "us"}`} dir="auto">
            {l.text}
            {l.media ? <LineMedia media={l.media} openFile={t.openFile} /> : null}
            <div className="gm-time" style={{ marginTop: 3 }}>
              {l.from === "bot" ? `${t.bot} · ` : l.from === "you" ? `${t.you} · ` : ""}
              {ago(l.at, all)}
            </div>
          </div>
        ))}
      </div>
      {open ? (
        <div className="gm-card">
          <textarea className="gm-textarea" dir="auto" rows={3} value={text} placeholder={t.replyPlaceholder} onChange={(e) => setText(e.target.value)} />
          <details style={{ margin: "8px 0" }}>
            <summary className="gm-hint" style={{ cursor: "pointer" }}>{t.buttonsToggle}</summary>
            <p className="gm-hint">{t.buttonsHint}</p>
            {buttons.map((b, i) => (
              <input
                key={i}
                className="gm-input"
                dir="auto"
                maxLength={20}
                value={b}
                placeholder={t.buttonPlaceholder(i + 1)}
                style={{ display: "block", width: "100%", marginBottom: 6 }}
                onChange={(e) => setButtons((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
              />
            ))}
          </details>
          <WaMediaBar workspaceId={workspaceId} value={attached} onChange={setAttached} disabled={pending} />
          {attached && titles.length ? <p className="gm-note warn" role="note">{SCREENS_FIX_WORDS[lang].buttonsNotWithFile}</p> : null}
          {attached ? (
            <button
              type="button"
              className="gm-btn"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await sendWhatsAppMediaAction(chat.id, attached.url, text);
                  setNote(r.ok ? { ok: true, text: media.sent } : { ok: false, text: r.error });
                  if (r.ok) {
                    setText("");
                    setAttached(null);
                  }
                })
              }
            >
              {pending ? media.sendingMedia : media.sendMedia}
            </button>
          ) : (
          <button
            type="button"
            className="gm-btn"
            disabled={pending || !text.trim()}
            onClick={() =>
              start(async () => {
                const r = titles.length ? await sendWhatsAppButtonsAction(chat.id, text, titles.map((title) => ({ title }))) : await sendWhatsAppAction(chat.id, text);
                setNote(r.ok ? { ok: true, text: t.sent } : { ok: false, text: r.error });
                if (r.ok) {
                  setText("");
                  setButtons(["", "", ""]);
                }
              })
            }
          >
            {pending ? t.sending : titles.length ? t.sendWithButtons : t.send}
          </button>
          )}
          {hasPin ? (
            <button
              type="button"
              className="gm-btn quiet"
              style={{ marginInlineStart: 8 }}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await sendShopLocationAction(chat.id);
                  setNote(r.ok ? { ok: true, text: t.sendLocationSent } : { ok: false, text: r.error });
                })
              }
            >
              {t.sendLocation}
            </button>
          ) : null}
          {hidden ? (
            <button
              type="button"
              className="gm-btn quiet"
              style={{ marginInlineStart: 8 }}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await requestContactInfoAction(chat.id);
                  setNote(r.ok ? { ok: true, text: t.askPhoneSent } : { ok: false, text: r.error });
                })
              }
            >
              {t.askPhone}
            </button>
          ) : null}
          <Note r={note} />
        </div>
      ) : (
        <p className="gm-note">{t.outsideWindow}</p>
      )}
    </div>
  );
}

function Templates({ templates, canConfigure, news, workspaceId }: { templates: WaTemplate[] | null; canConfigure: boolean; news: Record<string, TemplateNews>; workspaceId: string }) {
  const t = useT().wa;
  const rc = waRichCopy(useLang());
  const [editing, setEditing] = useState<WaTemplate | null>(null);
  const [rowNote, setRowNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ name: "", language: "ar", category: "UTILITY", body: "" });
  const [send, setSend] = useState({ to: "", pick: "" });
  const [values, setValues] = useState<string[]>([]);
  const tplCopy = waTemplateCopy(useLang());
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendNote, setSendNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const approved = (templates ?? []).filter((x) => x.status === "APPROVED");
  const picked = approved.find((x) => `${x.name}|${x.language}` === send.pick) ?? null;
  const vars = picked?.vars ?? [];
  const filled = vars.length === 0 || vars.every((_, i) => (values[i] ?? "").trim() !== "");
  const run = (fn: () => Promise<Result>, ok: string, set: typeof setNote, after?: () => void) =>
    start(async () => {
      const r = await fn();
      set(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error });
      if (r.ok) after?.();
    });

  return (
    <>
      <p className="gm-sec">{t.templatesSec}</p>
      <p className="gm-hint">{t.templatesHint}</p>
      <div className="gm-card">
        {templates === null ? (
          <p className="gm-err">{t.templatesFailed}</p>
        ) : templates.length === 0 ? (
          <p className="gm-sub">{t.noTemplates}</p>
        ) : (
          templates.map((x) => (
            <div key={x.id} className="gm-target">
              <div>
                <p className="gm-ltr" dir="ltr" style={{ display: "inline-block" }}>
                  {x.name} <small>({x.language})</small>
                </p>{" "}
                <span className={`gm-badge ${x.status === "APPROVED" ? "" : x.status === "REJECTED" ? "warn" : "ghost"}`}>{t.status[x.status] ?? x.status}</span>
                <small style={{ display: "block" }} dir="auto">{x.body}</small>
                {(() => {
                  // What Meta reported by webhook (G-26): why it was rejected, its quality, a category change.
                  const n = news[`${x.name}|${x.language.replace(/-/g, "_").toLowerCase()}`];
                  const why = x.status === "REJECTED" && n?.status?.reason ? n.status.reason : null;
                  return (
                    <>
                      {why ? <small className="gm-err" style={{ display: "block" }} dir="auto">{rc.rejectedWhy(why)}</small> : null}
                      {n?.quality ? <small style={{ display: "block" }} dir="auto">{rc.qualityLabel}: {rc.quality[n.quality.value] ?? n.quality.value}</small> : null}
                      {n?.category?.previous ? <small style={{ display: "block" }} dir="auto">{rc.categoryMoved(n.category.previous, n.category.value)}</small> : null}
                    </>
                  );
                })()}
                {canConfigure && (
                  <div className="gm-row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    {["APPROVED", "REJECTED", "PAUSED"].includes(x.status) && richEditable(x.components, x.category) ? (
                      <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => { setRowNote(null); setEditing(x); }}>
                        {rc.edit}
                      </button>
                    ) : null}
                    {x.status !== "DISABLED" ? (
                      <button
                        type="button"
                        className="gm-btn quiet small"
                        disabled={pending}
                        onClick={() => {
                          if (window.confirm(rc.removeConfirm(x.name))) run(() => deleteWhatsAppTemplateAction(x.id), rc.removed, setRowNote);
                        }}
                      >
                        {rc.remove}
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <Note r={rowNote} />
      {canConfigure && editing ? (
        <>
          <p className="gm-sec">{rc.edit}</p>
          <TemplateBuilder key={editing.id} workspaceId={workspaceId} edit={{ id: editing.id, name: editing.name, input: inputFromComponents(editing.components) }} onDone={() => setEditing(null)} />
        </>
      ) : null}

      <p className="gm-sec">{t.sendTplSec}</p>
      <div className="gm-card">
        {approved.length === 0 ? (
          <p className="gm-sub">{t.noApproved}</p>
        ) : (
          <>
            <div className="gm-field">
              <label htmlFor="wa-to">{t.sendTplTo}</label>
              <input id="wa-to" className="gm-input gm-ltr" dir="ltr" inputMode="tel" placeholder="0750 123 4567" value={send.to} onChange={(e) => setSend({ ...send, to: e.target.value })} />
            </div>
            <div className="gm-field">
              <label htmlFor="wa-pick">{t.sendTplPick}</label>
              <select id="wa-pick" className="gm-input" value={send.pick} onChange={(e) => { setSend({ ...send, pick: e.target.value }); setValues([]); }}>
                <option value="">—</option>
                {approved.map((x) => (
                  <option key={x.id} value={`${x.name}|${x.language}`}>
                    {x.name} ({x.language})
                  </option>
                ))}
              </select>
            </div>
            {picked && !picked.sendable ? <p className="gm-note warn">{tplCopy.notSendable[picked.why ?? "component"] ?? tplCopy.errors.unsupported}</p> : null}
            {picked && picked.sendable && vars.length > 0 ? (
              <>
                <p className="gm-sec">{tplCopy.valuesSec}</p>
                {vars.map((v, i) => (
                  <div className="gm-field" key={v}>
                    <label htmlFor={`wa-var-${i}`}>{tplCopy.valueFor(v)}</label>
                    <input
                      id={`wa-var-${i}`}
                      className="gm-input"
                      dir="auto"
                      maxLength={512}
                      value={values[i] ?? ""}
                      onChange={(e) => setValues(vars.map((_, j) => (j === i ? e.target.value : (values[j] ?? ""))))}
                    />
                  </div>
                ))}
                <p className="gm-hint">{tplCopy.preview}</p>
                <p className="gm-note" dir="auto" style={{ whiteSpace: "pre-wrap" }}>
                  {renderTemplate({ bodyText: picked.body, vars: picked.vars }, vars.map((_, i) => values[i] ?? ""))}
                </p>
              </>
            ) : null}
            <button
              type="button"
              className="gm-btn"
              disabled={pending || !send.to.trim() || !send.pick || !picked?.sendable || !filled}
              onClick={() => {
                const [name, language] = send.pick.split("|");
                run(() => sendWhatsAppTemplateAction(send.to, name, language, vars.map((_, i) => values[i] ?? "")), t.sent, setSendNote, () => setValues([]));
              }}
            >
              {pending ? t.sending : t.send}
            </button>
          </>
        )}
        <Note r={sendNote} />
      </div>

      {canConfigure && (
        <>
          <p className="gm-sec">{t.newTemplate}</p>
          <div className="gm-card">
            <div className="gm-field">
              <label htmlFor="tpl-name">{t.tplName}</label>
              <input id="tpl-name" className="gm-input gm-ltr" dir="ltr" placeholder="order_ready" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="gm-row" style={{ gap: 10, flexWrap: "wrap" }}>
              <div className="gm-field" style={{ flex: 1, minWidth: 160 }}>
                <label htmlFor="tpl-lang">{t.tplLanguage}</label>
                <select id="tpl-lang" className="gm-input" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
                  {LANGS.map((l) => (
                    <option key={l} value={l}>
                      {t.languages[l]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="gm-field" style={{ flex: 1, minWidth: 160 }}>
                <label htmlFor="tpl-cat">{t.tplCategory}</label>
                <select id="tpl-cat" className="gm-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t.categories[c]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="gm-field">
              <label htmlFor="tpl-body">{t.tplBody}</label>
              <textarea id="tpl-body" className="gm-textarea" dir="auto" rows={4} maxLength={1024} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            </div>
            <button
              type="button"
              className="gm-btn"
              disabled={pending || !form.name.trim() || !form.body.trim()}
              onClick={() => run(() => createWhatsAppTemplateAction(form), t.created, setNote, () => setForm({ ...form, name: "", body: "" }))}
            >
              {pending ? t.creating : t.create}
            </button>
            <Note r={note} />
          </div>

          <p className="gm-sec">{rc.richSec}</p>
          <TemplateBuilder workspaceId={workspaceId} />
        </>
      )}
    </>
  );
}

export function WhatsAppClient({
  connected,
  canConfigure,
  sdk,
  chats,
  templates,
  templateNews = {},
  shopPin,
  workspaceId,
  orderNotices,
  recentNotices = [],
  phoneImport = null,
  total = 0,
  olderHref = null,
}: {
  connected: { phone: string; name: string } | null;
  canConfigure: boolean;
  sdk: { appId: string; configId: string; version: string } | null;
  chats: WaChat[];
  templates: WaTemplate[] | null;
  /** The newest webhook news per template (rejection reason, quality, category change). */
  templateNews?: Record<string, TemplateNews>;
  shopPin: ShopPinView | null;
  workspaceId: string;
  /** G-27: the saved automatic order notice settings and the newest notices. */
  orderNotices?: NoticeSettings;
  recentNotices?: NoticeRow[];
  /** G-30: what the WhatsApp Business app shared (null when the card cannot be read). */
  phoneImport?: PhoneImportView | null;
  /** Every buyer who ever wrote, and where the older chats are. */
  total?: number;
  olderHref?: string | null;
}) {
  const all = useT();
  const t = all.wa;
  const fw = SCREENS_FIX_WORDS[useLang()];
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const open = chats.find((c) => c.id === openId) ?? null;

  if (open) return <div className="gm-narrow"><Chat chat={open} hasPin={!!shopPin} workspaceId={workspaceId} onBack={() => setOpenId(null)} /></div>;

  return (
    <div className="gm-narrow">
      <h2 className="gm-title kufi">{t.title}</h2>
      <p className="gm-hint">{t.intro}</p>
      {connected && canConfigure ? <PaymentWarning /> : null}

      <p className="gm-sec">{t.connectSec}</p>
      <div className="gm-card">
        {connected ? (
          <div className="gm-target">
            <div>
              <p>
                <bdi className="gm-ltr" dir="ltr">{connected.phone}</bdi> <span className="gm-badge">{t.connected}</span>
              </p>
              <small dir="auto">{connected.name ? `${connected.name} · ` : ""}{t.connectedHint}</small>
            </div>
            {canConfigure && (
              <button
                type="button"
                className="gm-btn small quiet"
                disabled={pending}
                onClick={() => {
                  if (!window.confirm(all.chat.accounts.waConfirm)) return;
                  start(async () => {
                    const r = await disconnectWhatsAppAction().catch(() => null);
                    if (!r?.ok) window.alert(all.chat.accounts.waFailed);
                  });
                }}
              >
                {t.disconnect}
              </button>
            )}
          </div>
        ) : canConfigure ? (
          <PageConnect sdk={sdk} />
        ) : (
          <p className="gm-sub">{t.errors.notConnected}</p>
        )}
      </div>

      {connected && canConfigure ? <ShopLocation pin={shopPin} /> : null}

      {connected && canConfigure ? <IceBreakers /> : null}

      {connected && phoneImport && phoneImport.chats + phoneImport.contacts > 0 ? <PhoneImport data={phoneImport} /> : null}

      {connected && (
        <>
          <p className="gm-sec">{t.chatsSec}</p>
          {chats.length === 0 ? (
            <div className="gm-empty">{total > 0 ? fw.noRecentChats : t.noChats}</div>
          ) : (
            <div className="gm-stack">
              {chats.map((c) => {
                const last = c.lines[c.lines.length - 1];
                return (
                  <button key={c.id} type="button" className="gm-card gm-conv" onClick={() => setOpenId(c.id)}>
                    <div className="gm-between">
                      <span className="gm-who" dir="auto">{c.name ?? (isBsuid(c.id) ? t.hiddenNumber : `+${c.id}`)}</span>
                      <span className="gm-time">{ago(last.at, all)}</span>
                    </div>
                    {c.ad ? <AdChip ad={c.ad} label={t.fromAd} /> : null}
                    <p className="gm-text" dir="auto" style={{ color: "var(--muted)", margin: "4px 0 0" }}>
                      {last.from === "them" ? "" : `${last.from === "bot" ? t.bot : t.you}: `}
                      {last.text}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
          {total > chats.length ? (
            <div style={{ margin: "8px 0" }}>
              <p className="gm-hint">{fw.chatsShown(all.fmt.num(chats.length), all.fmt.num(total))}</p>
              {olderHref ? <Link className="gm-btn quiet small" href={olderHref} scroll={false}>{fw.chatsMore}</Link> : null}
            </div>
          ) : null}
          <Templates templates={templates} canConfigure={canConfigure} news={templateNews} workspaceId={workspaceId} />
          {orderNotices ? <OrderNotices settings={orderNotices} templates={templates} recent={recentNotices} canConfigure={canConfigure} /> : null}
        </>
      )}
    </div>
  );
}
