"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, RefreshCw } from "lucide-react";

import type { MConversation, Platform } from "@/lib/merchant/types";
import { useLang, useT } from "@/lib/i18n/client";
import { INBOX_MORE_WORDS } from "@/lib/i18n/inbox-more-words";
import { BOT_FIX } from "@/lib/i18n/bot-fix-words";
import { sendMessageAction } from "../actions";
import { sendMessageMediaAction } from "./media-action";
import { MediaBar, type DmAttachment } from "./media-bar";
import { chatKey, isLocal, mergeConversations, mergeMessages } from "./merge";
import { moreConversationsAction, olderMessagesAction } from "./more-action";
import { dmMediaCopy } from "@/lib/i18n/dm-media";
import { ReplyComposer } from "../reply-composer";
import { pickedReplies, QuickRepliesBar } from "./quick-replies-bar";
import type { ReplyKind } from "@/lib/shop/quick-replies";
import { ago, friendlyError } from "../format";

type Cursors = Partial<Record<Platform, string>>;
/** "Bring all" stops by itself after this many more chats; pressed again, it goes on. */
const BRING_ALL_MAX = 300;
/** Messages the first read gives a chat: with fewer there is nothing older. */
const FIRST_MESSAGES = 8;

/** By participant id: an open order, why the assistant left the chat to the owner, and why the bot did not answer. */
type Marks = Record<string, { order: boolean; flag?: string; silent?: string }>;
function marksOf(chats: MConversation[], orderBuyers?: string[], flags?: Record<string, string>, silent?: Record<string, string>): Marks {
  const out: Marks = {};
  for (const { participantId: id } of chats) if (id) out[id] = { order: !!orderBuyers?.includes(id), flag: flags?.[id], silent: silent?.[id] };
  return out;
}

export function MessagesClient({
  initial,
  unreadable,
  errors,
  whatsappPath,
  connected,
  accounts,
  orderBuyers,
  flags,
  silent,
  smartOff,
  workspaceId,
  initialNext,
  initialSlow,
}: {
  initial: MConversation[];
  /** The workspace, for uploading a picture or video into a chat. Without it the picture button is not shown. */
  workspaceId?: string;
  /** Participant id → why the assistant left the chat to the owner ("unclear", "needs_you"). */
  flags?: Record<string, string>;
  /** Participant id → why the bot did not answer ("ai_limit", "no_product", "daily_cap"). */
  silent?: Record<string, string>;
  /** A shop whose Smart replies are off: the switch to press for "which product?". */
  smartOff?: string;
  /** Shop only: participant ids with an open order, shown under the Orders tab. */
  orderBuyers?: string[];
  unreadable: number;
  errors: { platform: Platform; message: string }[];
  whatsappPath: string | null;
  connected: Record<Platform, boolean>;
  /** The Page / Instagram account shown, so messages go out as that account. */
  accounts?: Partial<Record<Platform, string | undefined>>;
  /** Per platform, where the page after `initial` starts; a platform not named has no more. */
  initialNext?: Cursors;
  /** Platforms that asked to slow down while `initial` was read. */
  initialSlow?: Platform[];
}) {
  const router = useRouter();
  const t = useT();
  const who = t.messages.customer;
  const lang = useLang();
  const mediaCopy = dmMediaCopy(lang);
  const [picked, setPicked] = useState<ReplyKind[]>([]);
  const [attached, setAttached] = useState<DmAttachment | null>(null);
  const [convs, setConvs] = useState(initial);
  const [openId, setOpenId] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [waUrl, setWaUrl] = useState<string | null>(null);

  useEffect(() => setWaUrl(whatsappPath ? `${window.location.origin}${whatsappPath}` : null), [whatsappPath]);

  // Reading further back. `paged` holds the cursor of every platform read past its first page; the others follow the newest first page.
  const words = INBOX_MORE_WORDS[lang];
  const [paged, setPaged] = useState<Partial<Record<Platform, string | null>>>({});
  const next: Cursors = {};
  for (const p of ["FB", "IG"] as const) {
    const cursor = p in paged ? paged[p] : initialNext?.[p];
    if (typeof cursor === "string") next[p] = cursor;
  }
  const hasMore = Object.keys(next).length > 0;
  const [busy, setBusy] = useState<"more" | "all" | null>(null);
  const [stopping, setStopping] = useState(false);
  const stopped = useRef(false);
  const [slow, setSlow] = useState<Platform[] | null>(null);
  const [moreErrors, setMoreErrors] = useState<string[]>([]);
  const [ceiling, setCeiling] = useState(false);
  // Every chat's marks as last read, so a chat a refresh pushes off the first page keeps them. And the later pages' hidden-chat count.
  const [marks, setMarks] = useState(() => marksOf(initial, orderBuyers, flags, silent));
  const [smart, setSmart] = useState(smartOff);
  // A refresh reads the first page again (taken in while rendering, React's way for a changed prop): what was loaded further back stays.
  const [taken, setTaken] = useState(initial);
  if (taken !== initial) {
    setTaken(initial);
    setSlow(null);
    setMoreErrors([]);
    setConvs((shown) => mergeConversations(shown, initial));
    setMarks((v) => ({ ...v, ...marksOf(initial, orderBuyers, flags, silent) }));
    if (smartOff) setSmart(smartOff);
  }
  const [laterUnreadable, setLaterUnreadable] = useState(0);
  const [older, setOlder] = useState<Record<string, { after?: string; done?: boolean; busy?: boolean; error?: string }>>({});
  useEffect(() => () => void (stopped.current = true), []);

  async function loadMore(all: boolean) {
    if (busy) return;
    setBusy(all ? "all" : "more");
    setStopping(false);
    setSlow([]);
    setMoreErrors([]);
    setCeiling(false);
    stopped.current = false;
    let cursors = next;
    let list = convs;
    const stopAt = list.length + BRING_ALL_MAX;
    try {
      // The round limit ends a platform that keeps giving empty pages.
      for (let round = 0; round < 60; round++) {
        const r = await moreConversationsAction(cursors, accounts ?? {});
        if (!r.ok) {
          setMoreErrors([r.error]);
          break;
        }
        list = mergeConversations(list, r.conversations);
        setConvs((shown) => mergeConversations(shown, r.conversations));
        setMarks((v) => ({ ...v, ...marksOf(r.conversations, r.orderBuyers, r.flags, r.silent) }));
        if (r.smartOff) setSmart(r.smartOff);
        setLaterUnreadable((v) => v + r.unreadable);
        const read: Partial<Record<Platform, string | null>> = {};
        const rest: Cursors = {};
        for (const p of Object.keys(cursors) as Platform[]) {
          const cursor = r.next[p];
          if (cursor !== undefined) rest[p] = cursor;
          // A page that was refused is asked for again, so that platform has not moved on.
          if (!r.rateLimited.includes(p) && !r.errors.some((e) => e.platform === p)) read[p] = cursor ?? null;
        }
        cursors = rest;
        setPaged((v) => ({ ...v, ...read }));
        // A platform with an error line of its own needs no second note.
        setSlow(r.rateLimited.filter((p) => !r.errors.some((e) => e.platform === p)));
        setMoreErrors(r.errors.map((e) => `${t.platform[e.platform]}: ${e.message}`));
        if (!all || stopped.current || r.rateLimited.length || r.errors.length || !Object.keys(cursors).length) break;
        if (list.length >= stopAt) {
          setCeiling(true);
          break;
        }
      }
    } catch {
      setMoreErrors([words.failed]);
    }
    setBusy(null);
  }

  async function loadOlder(c: MConversation) {
    const k = chatKey(c);
    if (older[k]?.busy) return;
    const at = older[k]?.after;
    setOlder((v) => ({ ...v, [k]: { after: at, busy: true } }));
    const r = await olderMessagesAction(c.platform, c.id, at, accounts ?? {}).catch(() => ({ ok: false as const, error: words.failed, rateLimited: false }));
    if (!r.ok) {
      setOlder((v) => ({ ...v, [k]: { after: at, error: r.rateLimited ? words.slowDown(t.platform[c.platform]) : r.error } }));
      return;
    }
    setConvs((shown) => shown.map((x) => (chatKey(x) === k ? { ...x, messages: mergeMessages(r.messages, x.messages) } : x)));
    setOlder((v) => ({ ...v, [k]: { after: r.next, done: r.next === undefined } }));
  }

  const open = convs.find((c) => c.id === openId) ?? null;
  const [tab, setTab] = useState<"all" | "orders" | "needs" | "unclear">("all");
  const flagOf = (c: MConversation) => (c.participantId ? marks[c.participantId]?.flag : undefined);
  const isUnclear = (c: MConversation) => flagOf(c) === "unclear";
  const isOrder = (c: MConversation) => !!c.participantId && !!marks[c.participantId]?.order;
  const isWaiting = (c: MConversation) => c.withinWindow && c.messages.length > 0 && !c.messages[c.messages.length - 1].fromUs;
  const waiting = convs.filter(isWaiting).length;
  const unclear = convs.filter(isUnclear).length;
  const shown = tab === "orders" ? convs.filter(isOrder) : tab === "needs" ? convs.filter(isWaiting) : tab === "unclear" ? convs.filter(isUnclear) : convs;

  // A chat the bot left unanswered: why, and what to press. Gone as soon as the last message is the shop's.
  const bot = BOT_FIX[lang];
  const why = (c: MConversation) => {
    const last = c.messages[c.messages.length - 1];
    const reason = last && !last.fromUs && c.participantId ? marks[c.participantId]?.silent : undefined;
    if (!reason) return null;
    const fix =
      reason === "no_product"
        ? smart
          ? { href: `/app/automation?store=${encodeURIComponent(smart)}`, cta: bot.noProductSmart }
          : { href: "/app/products", cta: bot.noProductProducts }
        : { href: "/app/billing", cta: reason === "ai_limit" ? bot.aiLimitCta : bot.plansCta };
    return (
      <p className="gm-hint" style={{ margin: "6px 0 0" }}>
        {bot.chatWhy[reason as keyof typeof bot.chatWhy]}{" "}
        <Link href={fix.href} className="gm-link">
          {fix.cta}
        </Link>
      </p>
    );
  };

  if (open) {
    const last = [...open.messages].reverse().find((m) => !m.fromUs);
    return (
      <div>
        <div className="gm-row" style={{ marginBottom: 12 }}>
          <button type="button" className="gm-btn quiet small" onClick={() => { setOpenId(null); setAttached(null); }} aria-label={t.messages.back}>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
          <div>
            <div className="gm-who" dir="auto">{open.participantName || who}</div>
            <span className={`gm-plat ${open.platform}`}>{t.platform[open.platform]}</span>
          </div>
        </div>
        {why(open)}

        <div className="gm-card">
          {older[chatKey(open)]?.done ? (
            <p className="gm-hint">{words.noOlder(t.platform[open.platform])}</p>
          ) : (
            open.messages.filter((m) => !isLocal(m)).length >= FIRST_MESSAGES && (
              <>
                <button type="button" className="gm-btn quiet small" onClick={() => loadOlder(open)} disabled={older[chatKey(open)]?.busy}>
                  {older[chatKey(open)]?.busy ? words.loading : words.older}
                </button>
                {older[chatKey(open)]?.error && <p className="gm-note warn">{older[chatKey(open)]?.error}</p>}
              </>
            )
          )}
          {open.messages.length === 0 && <p className="gm-sub">{t.messages.noMessages}</p>}
          {open.messages.map((m) => (
            <div key={m.id} className={`gm-bubble ${m.fromUs ? "us" : "them"}`} dir="auto">
              {m.text || t.common.mediaOrFile}
              <div className="gm-time" style={{ marginTop: 3 }}>{ago(m.createdAt, t)}</div>
            </div>
          ))}
        </div>

        {open.withinWindow && open.participantId ? (
          <>
          <ReplyComposer
            incoming={last?.text ?? ""}
            kind="dm"
            waUrl={waUrl}
            maxLength={1000}
            autoFocus={false}
            canSendEmpty={!!attached}
            onSend={async (text) => {
              const account = accounts?.[open.platform];
              const now = () => new Date().toISOString();
              const add = (label: string) => setConvs((prev) => prev.map((c) => (c.id !== open.id ? c : { ...c, messages: [...c.messages, { id: `local-${Date.now()}-${c.messages.length}`, text: label, fromUs: true, createdAt: now() }] })));
              // A picture or video goes first; a text written with it follows as its own message (neither platform takes a caption).
              if (attached) {
                const m = await sendMessageMediaAction(open.platform, open.participantId!, attached.url, account);
                if (!m.ok) return m;
                add(mediaCopy.sentLabel);
                setAttached(null);
                if (!text.trim()) return m;
                const r = await sendMessageAction(open.platform, open.participantId!, text, account, pickedReplies(picked, lang));
                if (!r.ok) return { ok: false, error: `${mediaCopy.textFailed} ${r.error}` };
                setPicked([]);
                add(text.trim());
                return r;
              }
              const r = await sendMessageAction(open.platform, open.participantId!, text, account, pickedReplies(picked, lang));
              if (r.ok) {
                setPicked([]);
                add(text.trim());
              }
              return r;
            }}
          />
          {workspaceId && <MediaBar workspaceId={workspaceId} platform={open.platform} value={attached} onChange={setAttached} />}
          <QuickRepliesBar picked={picked} onChange={setPicked} />
          </>
        ) : (
          <p className="gm-note" style={{ marginTop: 10 }}>
            {t.messages.windowClosed(who)}
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="gm-between">
        <div>
          <h2 className="gm-title kufi">{t.messages.title}</h2>
          <p className="gm-sub">{t.messages.sub(waiting)}</p>
        </div>
        <button type="button" className="gm-btn quiet small" onClick={() => startRefresh(() => router.refresh())} disabled={refreshing}>
          <RefreshCw size={14} aria-hidden="true" />
          {refreshing ? "…" : t.common.refresh}
        </button>
      </div>

      {(!connected.FB || !connected.IG) && (
        <p className="gm-note" style={{ marginBottom: 12 }}>
          {!connected.FB && !connected.IG ? t.common.noneConnected : t.common.notConnected(!connected.FB ? t.messages.messenger : t.platform.IG)}{" "}
          <Link href={`/app/settings`} className="gm-link">{t.common.connectIt}</Link>
        </p>
      )}
      {errors.map((e) => (
        <p key={e.platform} className="gm-note warn" style={{ marginBottom: 12 }}>
          {t.platform[e.platform]}: {friendlyError(e.message, t)}
        </p>
      ))}

      {unreadable + laterUnreadable > 0 && (
        <p className="gm-hint" style={{ marginBottom: 10 }}>
          {t.messages.unreadable(unreadable + laterUnreadable)}
        </p>
      )}
      {orderBuyers && convs.length > 0 && (
        <div className="gm-chips" role="group" aria-label={t.messages.title} style={{ marginBottom: 14 }}>
          {(unclear > 0 ? (["all", "orders", "needs", "unclear"] as const) : (["all", "orders", "needs"] as const)).map((k) => (
            <button key={k} type="button" className="gm-chip" aria-pressed={tab === k} onClick={() => setTab(k)}>
              {t.messages.tabs[k]} ({t.fmt.num(k === "orders" ? convs.filter(isOrder).length : k === "needs" ? waiting : k === "unclear" ? unclear : convs.length)})
            </button>
          ))}
        </div>
      )}
      {convs.length === 0 ? (
        <div className="gm-empty">
          <b className="kufi">{t.messages.emptyTitle}</b>
          {t.messages.emptyShop}
        </div>
      ) : (
        <div className="gm-stack">
          {shown.map((c) => {
            const last = c.messages[c.messages.length - 1];
            const needsYou = c.withinWindow && !!last && !last.fromUs;
            return (
              <div key={`${c.platform}-${c.id}`}>
              <button type="button" className="gm-card gm-conv" style={{ width: "100%" }} onClick={() => setOpenId(c.id)}>
                <div className="gm-between">
                  <span className="gm-who" dir="auto">{c.participantName || who}</span>
                  <span className="gm-time">{ago(c.updatedAt, t)}</span>
                </div>
                <p className="gm-text" dir="auto" style={{ color: "var(--muted)", margin: "4px 0 8px" }}>
                  {last ? `${last.fromUs ? t.messages.youPrefix : ""}${last.text || t.common.mediaOrFile}` : "—"}
                </p>
                <div className="gm-row" style={{ gap: 6 }}>
                  <span className={`gm-plat ${c.platform}`}>{t.platform[c.platform]}</span>
                  {isOrder(c) && <span className="gm-badge">{t.messages.orderBadge}</span>}
                  {isUnclear(c) && <span className="gm-badge warn">{t.messages.unclearBadge}</span>}
                  {needsYou && <span className="gm-badge warn">{t.messages.needsYou}</span>}
                  {!c.withinWindow && <span className="gm-badge ghost">{t.messages.outsideWindow}</span>}
                </div>
              </button>
              {why(c)}
              </div>
            );
          })}
        </div>
      )}

      {/* Under the list in every tab: an older waiting chat is found by reading further back. */}
      <div style={{ marginTop: 14 }} aria-live="polite">
        {(slow ?? (initialSlow ?? []).filter((p) => !errors.some((e) => e.platform === p))).map((p) => (
          <p key={p} className="gm-note warn" style={{ marginBottom: 10 }}>
            {words.slowDown(t.platform[p])}
          </p>
        ))}
        {moreErrors.map((message) => (
          <p key={message} className="gm-note warn" style={{ marginBottom: 10 }}>
            {message}
          </p>
        ))}
        {busy === "all" && (
          <div className="gm-row" style={{ gap: 8 }}>
            <span className="gm-hint">{words.bringing(t.fmt.num(convs.length))}</span>
            <button type="button" className="gm-btn quiet small" onClick={() => { stopped.current = true; setStopping(true); }} disabled={stopping}>
              {words.stop}
            </button>
          </div>
        )}
        {busy !== "all" && hasMore && (
          <>
            <p className="gm-hint" style={{ marginBottom: 8 }}>
              {ceiling ? words.atCeiling(t.fmt.num(convs.length)) : words.loaded(t.fmt.num(convs.length))}
            </p>
            <div className="gm-row" style={{ gap: 8 }}>
              <button type="button" className="gm-btn quiet small" onClick={() => loadMore(false)} disabled={!!busy}>
                {busy === "more" ? words.loading : words.showMore}
              </button>
              <button type="button" className="gm-btn quiet small" onClick={() => loadMore(true)} disabled={!!busy}>
                {words.bringAll}
              </button>
            </div>
          </>
        )}
        {!busy && !hasMore && errors.length === 0 && convs.length > 0 && <p className="gm-hint">{words.allShown(t.fmt.num(convs.length))}</p>}
      </div>
    </div>
  );
}
