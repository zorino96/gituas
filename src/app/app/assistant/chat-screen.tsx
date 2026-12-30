"use client";

// The chat itself: the conversation, the empty state, the composer, and everything that happens between the two and the
// server (the stream of a turn, the Confirm and Cancel of a card, catching up when the page was away). The pure parts
// are in chat-model.ts and chat-stream.ts; the frame around this screen (sidebar, header) is chat-shell.tsx.

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { ArrowDown, MessageCircle, Sparkles } from "lucide-react";

import { QUICK_IDS, type ChatAttachment, type ChatErrorCode, type ChatEvent, type ChatRequest, type MessageDto, type QuickId, type RunDto, type ThreadSummary } from "@/lib/chat/types";
import { useT } from "@/lib/i18n/client";
import {
  chatReducer,
  codeFromResponse,
  catchUpDelay,
  hasRunning,
  initialChatState,
  keptUserMessages,
  nextCatchUp,
  offersContact,
  retryPlan,
  TMP_PREFIX,
  type ChatModelsDto,
  type PickerModel,
  pickResult,
  type ModelPicker,
  type ScreenErrorCode,
  type SentTurn,
} from "./chat-model";
import { readEvents } from "./chat-stream";
import { httpTransport, type ChatTransport } from "./chat-transport";
import { Composer, MAX_CHARS } from "./chat-composer";
import { emptyExamples, visibleQuickIds, workspaceMismatch } from "./chat-frame-model";
import type { BotOff } from "@/lib/shop/bot-start";
import { connectFirstMode, type FirstScreenConnections } from "@/lib/chat/connect-first";
import { ConnectCard, ConnectErrorNotice } from "./chat-connect";
import { BotStart } from "./bot-start";
import { ConnectFirst } from "./connect-first";
import { MessageView } from "./chat-messages";
import { useOwnerType } from "../owner-type-context";
import { ReloadNote, useChatShell } from "./chat-shell";
import { isUploadable, useChatUploads, type PutFile } from "./use-chat-uploads";

type GetThread = (input: { id: string; /** The workspace this screen was opened for. */ workspaceId?: string }) => Promise<
  { ok: true; thread: ThreadSummary; messages: MessageDto[]; remaining: { day: number; month: number }; /** A turn of this chat is still running on the server. */ busy: boolean } | { ok: false; code: ChatErrorCode }
>;

export interface ChatScreenProps {
  workspaceId: string;
  /** The stored chat this screen shows; null for a new chat. */
  thread: ThreadSummary | null;
  initialMessages: MessageDto[];
  remaining: { day: number; month: number } | null;
  support: { url: string; display: string };
  /** A new chat in a shop with nothing connected offers the connect buttons. */
  connections?: FirstScreenConnections;
  /** An account is connected but automatic replies were never switched on: the chat asks to turn them on. */
  botOff?: BotOff | null;
  /** One quiet card of the page's, on a new chat that shows no other card asking for something. */
  note?: React.ReactNode;
  justConnected?: boolean;
  /** What a connect did not give (connect/gap-notes.tsx), said beside the connect buttons of a new chat. */
  gapNotes?: React.ReactNode;
  /** The ?error= code an OAuth callback came back with (shown as one safe sentence). */
  connectError?: string;
  /** Reads the chat again from the server: after a Stop, a lost connection, or a page that was closed while a card ran. */
  getThread?: GetThread;
  /** The model picker's server side (shop only). Left out, or off on the server (no OpenRouter key): no picker is drawn. */
  models?: ModelPicker;
  /** The chat was opened while a turn of it was still running on the server (a reload mid-answer): the screen waits for the answer. */
  busy?: boolean;
  transport?: ChatTransport;
  /** The dev preview brings its own upload. */
  put?: PutFile;
  /** The address a new chat takes once the server gave it an id; null leaves the address alone (the dev preview). Left out, the frame's. */
  urlFor?: ((id: string) => string) | null;
  /** The shortcut buttons, in order. Left out: the shop's six. */
  quickIds?: readonly string[];
  /**
   * The weekly note is switched on (BUSINESS_PROFILE_ENABLED, read by the server page: this screen runs in the browser and cannot read it).
   * Left out or false, the "Weekly note" button is not drawn, so a shop that has not got the feature never sees a button that leads nowhere.
   */
  coachOn?: boolean;
  /** Whether the plan has AI pictures and AI videos (an example for something it has not is not offered). Left out: not known, all are offered. */
  mediaInPlan?: { pictures: boolean; videos: boolean };
  /** The "review my idea first" switch. Left out: shown. */
  showReview?: boolean;
}

const REVIEW_KEY = "gm-ai-review";

/** The time, in the browser only. It ticks while a card waits for its Confirm, so "5 min left" stays true. */
function useNow(active: boolean): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** A keyboard pops up on a phone when a field gets focus: only a window with a mouse is focused for the person. */
const focusIfDesktop = (el: HTMLElement | null) => {
  if (el && window.matchMedia("(pointer: fine)").matches) el.focus();
};

export function ChatScreen({
  workspaceId,
  thread,
  initialMessages,
  remaining,
  support,
  connections,
  botOff,
  note,
  gapNotes,
  justConnected = false,
  connectError,
  getThread,
  models,
  busy: openedBusy = false,
  transport = httpTransport,
  put,
  urlFor,
  quickIds: ownQuickIds,
  coachOn = false,
  mediaInPlan,
  showReview: ownShowReview,
}: ChatScreenProps) {
  const all = useT();
  const t = all.chat;
  const shell = useChatShell();
  const { setTitle, upsertThread, touch, refreshLater } = shell;
  const threadUrl = urlFor === undefined ? shell.hrefs.thread : urlFor;
  // Someone who earns from content (a creator) is not given the shortcuts and examples of a seller.
  const creator = useOwnerType() === "creator";
  const quickIds = visibleQuickIds(ownQuickIds ?? QUICK_IDS, { coachOn, creator });
  const showReview = ownShowReview ?? true;
  const [state, dispatch] = useReducer(chatReducer, undefined, () => initialChatState({ threadId: thread?.id ?? null, title: thread?.title ?? "", messages: initialMessages, remaining }));
  const [input, setInput] = useState("");
  const [modelsDto, setModelsDto] = useState<ChatModelsDto | null>(null);
  // The plan a locked model asked for (the note under the box): cleared by the next pick of a usable model.
  const [upgrade, setUpgrade] = useState<NonNullable<PickerModel["needs"]> | null>(null);
  // The model chosen for a chat that has no thread yet: it goes with the first message.
  const modelChoice = useRef<string | null>(null);
  modelChoice.current = modelsDto?.current ?? null;
  const threadIdForModels = state.threadId;
  useEffect(() => {
    if (!models) return;
    let live = true;
    models.load({ id: threadIdForModels }).then((d) => live && setModelsDto(d)).catch(() => live && setModelsDto(null));
    return () => {
      live = false;
    };
  }, [models, threadIdForModels]);
  const [review, setReview] = useState(true);
  const [deciding, setDeciding] = useState<Record<string, "confirm" | "cancel">>({});
  const [decideErrors, setDecideErrors] = useState<Record<string, string>>({});
  const [dropping, setDropping] = useState(false);
  const [atEnd, setAtEnd] = useState(true);
  // Catching up with the server: after a Stop, a lost connection, or a reload while the answer was still being written.
  const [needSync, setNeedSync] = useState(false);
  const [stopped, setStopped] = useState(false);
  // This tab belongs to another workspace than the one the session is in now (the person switched in another tab): nothing is sent from it.
  const [wsGone, setWsGone] = useState(false);
  // The server's first paint cannot know where the end of the conversation is: it is shown once the screen has scrolled there.
  const [placed, setPlaced] = useState(false);
  const uploads = useChatUploads(workspaceId, put);
  const field = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  // Follows the end of the conversation; an empty chat starts at its top (the greeting, and the connect card above it).
  const stick = useRef(initialMessages.length > 0);
  const programmaticAt = useRef(0);
  const dragDepth = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // Two quick presses of Enter (before the screen has drawn the first) must not send two turns.
  const sendingRef = useRef(false);
  // The last thing the person sent, so Retry can send it again when the turn failed after the server had already kept the message.
  const lastSent = useRef<SentTurn | null>(null);
  // How many messages of the person's own the server must hold once the one just sent has arrived (0 = nothing is expected).
  const expectUsers = useRef(0);
  // Each turn and each "new chat" gets a number; what a turn that was left behind still delivers is ignored.
  const epoch = useRef(0);
  const liveThread = useRef<string | null>(thread?.id ?? null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const decidingRef = useRef(deciding);
  decidingRef.current = deciding;
  const uploadsRef = useRef(uploads);
  uploadsRef.current = uploads;

  // The frame (brand, switcher, history) comes from the layout and stays while the page changes: if the page was drawn for another
  // workspace than the frame, or the server answered "workspace", this screen only offers the reload.
  const ownStale = workspaceMismatch(shell.workspaceId, workspaceId) || wsGone || state.error?.code === "workspace";
  const blocked = ownStale || shell.stale;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;

  const waitingCard = state.messages.some((m) => m.runs.some((r) => r.status === "PROPOSED"));
  const now = useNow(waitingCard);
  const empty = state.messages.length === 0;
  // Nothing connected ("none"), or only TikTok/YouTube ("meta"): the "Connect your page first" step is shown, in every chat.
  const firstMode = connectFirstMode(connections);
  // Ours waits for the start card and for a first connection, so it is never beside a card that asks for something first. The
  // offer of TikTok and YouTube stays under it: nothing is taken from the screen.
  const aiNote = note && !botOff && !justConnected && !firstMode && (!connections || (connections.facebook && connections.instagram)) ? note : null;

  // ---- remembered switch, header title, focus ----
  useEffect(() => {
    try {
      if (window.localStorage.getItem(REVIEW_KEY) === "0") setReview(false);
    } catch {
      /* the switch starts on */
    }
  }, []);
  // A chat opened while its answer was still being written (the page was reloaded mid-turn): wait for the answer.
  useEffect(() => {
    if (getThread && openedBusy) setNeedSync(true);
    // only when the screen opens
  }, []);
  useEffect(() => {
    setTitle(state.title);
    return () => setTitle(null);
  }, [state.title, setTitle]);
  useEffect(() => {
    if (empty) focusIfDesktop(field.current);
    // only when the screen opens
  }, []);
  useEffect(
    () => () => {
      epoch.current++;
      abortRef.current?.abort();
    },
    [],
  );

  // A turn that failed before the server kept the message gives the words (and files) back to the box.
  useEffect(() => {
    if (!state.restore) return;
    setInput(state.restore.text);
    uploadsRef.current.restore(state.restore.attachments);
    dispatch({ type: "restored" });
    focusIfDesktop(field.current);
  }, [state.restore]);

  // ---- scrolling: follow the end while the person is at the end; leave them alone when they scrolled up ----
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) {
      programmaticAt.current = performance.now();
      el.scrollTop = el.scrollHeight;
    }
    setPlaced(true);
  }, []);
  useEffect(() => {
    const el = scroller.current;
    const inner = column.current;
    if (!el || !inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!stick.current) return;
      // Always to the end, also under an answer taller than the window (owner, 2026-12-18: on a phone nearly every answer is, and
      // stopping at its top left the latest lines and buttons out of sight).
      programmaticAt.current = performance.now();
      el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    // The window itself shrinking (a phone's keyboard, the box growing to several lines) hides the end too.
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    setAtEnd(near);
    // Only the person's own scrolling decides whether the screen keeps following; its own moves do not.
    if (performance.now() - programmaticAt.current > 150) stick.current = near;
  };
  const jumpToEnd = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    programmaticAt.current = performance.now();
    el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    field.current?.focus();
  };

  // ---- new chat from the sidebar while this screen stays mounted ----
  const firstSignal = useRef(shell.newChatSignal);
  useEffect(() => {
    if (shell.newChatSignal === firstSignal.current) return;
    firstSignal.current = shell.newChatSignal;
    epoch.current++;
    abortRef.current?.abort();
    liveThread.current = null;
    lastSent.current = null;
    expectUsers.current = 0;
    dispatch({ type: "reset" });
    setInput("");
    uploadsRef.current.clear();
    setDeciding({});
    setDecideErrors({});
    setNeedSync(false);
    setStopped(false);
    stick.current = true;
    focusIfDesktop(field.current);
  }, [shell.newChatSignal]);

  // ---- catching up with the server ----
  const running = hasRunning(state.messages);
  const busyDeciding = Object.keys(deciding).length > 0;
  // A turn saves a message for every tool step and the closing answer last, so "the last message is the assistant's" is not the end:
  // the server says when the turn is over (busy), and the screen asks until it does, then shows everything (chat-model.ts: nextCatchUp).
  // A card that is running is asked after too, until it has finished.
  useEffect(() => {
    const id = state.threadId;
    if (!getThread || !id || state.streaming || busyDeciding || (!needSync && !running)) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    let looks = 0;
    const look = async () => {
      let r: Awaited<ReturnType<GetThread>> | null = null;
      try {
        r = await getThread({ id, workspaceId });
      } catch {
        /* the next look asks again */
      }
      if (!alive) return;
      // The chat is gone (deleted in another tab) or no longer this person's: nothing to wait for.
      if (r && !r.ok) {
        if (r.code === "workspace") setWsGone(true);
        setNeedSync(false);
        return;
      }
      // The message just sent may not have reached the server yet (then "not busy" only means "not started").
      const landing = !!r && keptUserMessages(r.messages) < expectUsers.current;
      if (r && !landing) expectUsers.current = 0;
      const step = nextCatchUp(r && { busy: r.busy, landing }, Date.now() - started);
      if (r) dispatch({ type: "sync", messages: r.messages, remaining: r.remaining, done: step === "done" });
      if (step === "done") setNeedSync(false);
      // Stop when the turn is over and no card is still working, or when it has taken too long.
      if (step === "giveUp") return setNeedSync(false);
      if (step === "done" && r && !hasRunning(r.messages)) return;
      timer = setTimeout(() => void look(), catchUpDelay(++looks));
    };
    timer = setTimeout(() => void look(), catchUpDelay(0));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [getThread, workspaceId, state.threadId, state.streaming, busyDeciding, needSync, running]);

  // ---- sending ----
  const send = useCallback(
    // `files`: send exactly these (Retry sending the last message again); else the files waiting in the tray.
    async (opts: { text: string; quick?: string; files?: ChatAttachment[] }) => {
      if (stateRef.current.streaming || sendingRef.current || blockedRef.current) return;
      const text = opts.text.trim().slice(0, MAX_CHARS);
      if (!text) return;
      sendingRef.current = true;
      const attachments = opts.quick ? [] : opts.files ?? uploadsRef.current.files;
      // types.ts still types a shortcut as the shop's list; the server checks the id (isQuickId).
      const quick = opts.quick as QuickId | undefined;
      lastSent.current = { text, ...(quick ? { quick } : {}), files: attachments };
      expectUsers.current = keptUserMessages(stateRef.current.messages) + 1;
      const mine = ++epoch.current;
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      dispatch({ type: "begin", tmp: { id: `${TMP_PREFIX}${Date.now()}`, text, attachments, quick: !!opts.quick, createdAt: new Date().toISOString() } });
      if (!opts.quick && !opts.files) {
        setInput("");
        uploadsRef.current.clear();
      }
      stick.current = true;
      setNeedSync(false);
      setStopped(false);
      const req: ChatRequest = {
        ...(liveThread.current ? { threadId: liveThread.current } : {}),
        text,
        ...(attachments.length ? { attachments } : {}),
        review,
        ...(quick ? { quick } : {}),
        ...(!liveThread.current && !quick && modelChoice.current ? { model: modelChoice.current } : {}),
        workspaceId,
      };

      // A new chat is titled by the AI a few seconds after its first answer: the history is read once more then.
      let newChat = false;
      const handle = (ev: ChatEvent) => {
        if (epoch.current !== mine) return;
        dispatch({ type: "event", event: ev });
        if (ev.t === "thread") {
          liveThread.current = ev.id;
          if (ev.isNew) {
            newChat = true;
            upsertThread({ id: ev.id, title: ev.title, pinned: false, lastMessageAt: new Date().toISOString() });
            // The new chat gets its own address without leaving this screen (a page change would cut the stream).
            if (threadUrl) window.history.replaceState(null, "", threadUrl(ev.id));
          } else touch(ev.id);
        } else if (ev.t === "error" && ev.code === "not_found") {
          // The chat was deleted (in another tab): the next message starts a new one.
          liveThread.current = null;
        } else if (ev.t === "done") {
          if (liveThread.current) {
            touch(liveThread.current);
            if (newChat) refreshLater(liveThread.current);
          }
          newChat = false;
          focusIfDesktop(field.current);
        }
      };

      try {
        const res = await transport.send(req, ctrl.signal);
        if (!res.ok || !res.body) {
          let body: unknown = null;
          try {
            body = await res.json();
          } catch {
            /* not JSON */
          }
          if (epoch.current === mine) dispatch({ type: "fail", code: res.ok ? "internal" : codeFromResponse(res.status, body) });
          return;
        }
        const end = await readEvents(res.body, handle, ctrl.signal);
        if (end === "ended" && epoch.current === mine) {
          dispatch({ type: "fail", code: "network" });
          // The server may have kept the message and be finishing the turn.
          setNeedSync(true);
        }
      } catch {
        if (epoch.current !== mine) return;
        if (ctrl.signal.aborted) {
          dispatch({ type: "abort" });
          setStopped(true);
          setNeedSync(true);
        } else {
          dispatch({ type: "fail", code: "network" });
          setNeedSync(true);
        }
      } finally {
        sendingRef.current = false;
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    },
    [review, workspaceId, transport, threadUrl, upsertThread, touch, refreshLater],
  );

  const decide = useCallback(
    async (run: RunDto, action: "confirm" | "cancel", pick?: { model: string; always: boolean }) => {
      if (decidingRef.current[run.id]) return;
      if (blockedRef.current) {
        setDecideErrors((e) => ({ ...e, [run.id]: t.errors.workspace }));
        return;
      }
      setDeciding((d) => ({ ...d, [run.id]: action }));
      setDecideErrors(({ [run.id]: _gone, ...rest }) => rest);
      try {
        // The switch as it is now: it decides whether a picture or a video gets its idea reviewed (and rewritten) first.
        const r = await transport.decide(run.id, { action, workspaceId, review, ...(pick ? { model: pick.model, ...(pick.always ? { always: true } : {}) } : {}) });
        if (r.ok) {
          dispatch({ type: "event", event: { t: "run", run: r.run } });
          if (r.message) dispatch({ type: "event", event: { t: "message", message: r.message } });
          if (liveThread.current) touch(liveThread.current);
        } else {
          if (r.run) dispatch({ type: "event", event: { t: "run", run: r.run } });
          // A card that was decided already (in another tab, or by a double press) shows its own state; there is nothing to say about it.
          // The wording for a message that was not sent ("badrequest") is never put under a card.
          if (r.code === "workspace") setWsGone(true);
          if (!r.run || r.run.status === "PROPOSED") {
            const text = r.code === "badrequest" ? t.runs.decideFailed : (t.errors[r.code] ?? t.runs.decideFailed);
            setDecideErrors((e) => ({ ...e, [run.id]: text }));
          }
        }
      } catch {
        // The answer did not come back: the card may have run. The server's view settles it.
        setDecideErrors((e) => ({ ...e, [run.id]: t.runs.unknown }));
        setNeedSync(true);
      } finally {
        setDeciding(({ [run.id]: _done, ...rest }) => rest);
      }
    },
    [transport, workspaceId, touch, t, review],
  );

  // "Confirm all": the waiting cards of one answer, one after the other (each is decided, run and checked on its own).
  const decideAll = useCallback(
    async (runs: RunDto[]) => {
      for (const r of runs) await decide(r, "confirm");
    },
    [decide],
  );

  const sendTyped = () => void send({ text: input });
  // "Fix it" is offered on the newest answer that holds cards (the closing message of the turn comes after it and has none).
  const lastWithRuns = state.messages.reduce((at, m, i) => (m.role === "assistant" && m.runs.length > 0 ? i : at), -1);
  // "Fix it" on a card whose read-back found a problem: the same as the person asking for it in words.
  const fix = (run: RunDto) => void send({ text: t.runs.fixPrompt(run.title) });
  // Retry: the words in the box, else the last message again (the box is empty when the turn failed after the server kept the message).
  const retry = () => {
    const plan = retryPlan(input, lastSent.current);
    if (!plan) return;
    if (plan.again) void send({ text: plan.text, ...(plan.quick ? { quick: plan.quick } : {}), files: plan.files });
    else sendTyped();
  };
  const stop = () => abortRef.current?.abort();

  // ---- drag and drop of pictures ----
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const dragProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDropping(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropping(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDropping(false);
      const dropped = Array.from(e.dataTransfer.files);
      const usable = dropped.filter(isUploadable);
      if (usable.length) void uploads.add(usable);
      else if (dropped.length) uploads.setError(all.assistant.upload.badType);
    },
  };

  const { error } = state;
  const limit = state.remaining;
  const textBlocked = limit ? (limit.month <= 0 ? t.errors.limit_month : limit.day <= 0 ? t.composer.lastOnes : null) : null;
  const quickLabels: Record<string, { label: string } | undefined> = t.quick;
  const waiting = state.streaming || (needSync && !stopped);
  // While the screen is still waiting for a turn the server may be finishing, only the words in the box can be sent again.
  const retryable = !!error && ["network", "unavailable", "internal", "busy", "busy_workspace"].includes(error.code) && !!retryPlan(input, needSync ? null : lastSent.current);
  const wantsContact = !!error && (error.contact || offersContact(error.code));

  return (
    <div className="ch-screen" {...dragProps}>
      <div className={`ch-scroll${placed ? " placed" : ""}`} ref={scroller} onScroll={onScroll}>
        <div className="ch-col" ref={column}>
          {connectError && <ConnectErrorNotice code={connectError} />}
          {/* A chat that already has messages keeps a slim "Connect your page" bar above it while nothing is connected (the full step is the empty chat). */}
          {!empty && connections && firstMode && <ConnectFirst connections={connections} compact />}
          {!empty && botOff && workspaceId && <BotStart workspaceId={workspaceId} off={botOff} compact />}
          {empty ? (
            <div className="ch-empty">
              {botOff && workspaceId && <BotStart workspaceId={workspaceId} off={botOff} />}
              {aiNote}
              {gapNotes}
              {connections && (firstMode ? <ConnectFirst connections={connections} /> : <ConnectCard connections={connections} justConnected={justConnected} />)}
              <span className="ch-avatar big" aria-hidden="true">
                <Sparkles size={24} />
              </span>
              <h2 className="ch-hello kufi">{t.empty.hello}</h2>
              <p className="ch-sub">{t.empty.sub}</p>
              <div className="ch-examples">
                {emptyExamples(t.empty, { creator, connectFirst: !!firstMode, media: mediaInPlan }).map(({ text: q, fill }) => (
                  <button
                    key={q}
                    type="button"
                    className="ch-example"
                    disabled={state.streaming || blocked || !!textBlocked}
                    onClick={() => {
                      if (!fill) return void send({ text: q });
                      setInput(q);
                      field.current?.focus();
                    }}
                  >
                    {q.trim()}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="ch-list" role="log" aria-label={t.title}>
              {state.messages.map((m, i) => (
                <MessageView
                  key={m.id}
                  message={m}
                  now={now}
                  deciding={deciding}
                  decideErrors={decideErrors}
                  onDecide={decide}
                  onDecideAll={decideAll}
                  onFix={i === lastWithRuns && !state.streaming && !blocked && !textBlocked ? fix : undefined}
                />
              ))}
            </div>
          )}

          <div className="ch-tail">
            {/* The live region is always in the page, so a screen reader hears the words put into it. */}
            <p className="ch-status" role="status" aria-live="polite">
              {waiting && (
                <>
                  <span className="ch-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>{state.status ?? all.assistant.thinking}</span>
                </>
              )}
            </p>
            {error && error.code !== "workspace" && (
              <div className="ch-error" role="alert">
                <p>{errorText(error.code, t.errors)}</p>
                <div className="ch-error-actions">
                  {retryable && (
                    <button type="button" className="gm-btn quiet small" onClick={retry}>
                      {t.screen.retry}
                    </button>
                  )}
                  {wantsContact && (
                    <a className="gm-btn quiet small" href={support.url} target="_blank" rel="noopener noreferrer">
                      <MessageCircle size={14} aria-hidden="true" />
                      {all.assistant.contactLabel}:{" "}
                      <bdi dir="ltr">{support.display}</bdi>
                    </a>
                  )}
                </div>
              </div>
            )}
            {stopped && needSync && !state.streaming && !error && (
              <p className="ch-quiet-line" role="status">
                {t.screen.stopped}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="ch-dock">
        <div className="ch-col">
          {!atEnd && !empty && (
            <button type="button" className="ch-jump" onClick={jumpToEnd}>
              <ArrowDown size={15} aria-hidden="true" />
              {t.screen.jumpLatest}
            </button>
          )}
          {blocked ? (
            // The frame draws the note itself when it is the one that found out; the screen draws it when only its own page is out of date.
            shell.stale ? null : <ReloadNote />
          ) : (
            <Composer
              value={input}
              onChange={setInput}
              onSend={sendTyped}
              onStop={stop}
              onQuick={(id) => void send({ text: quickLabels[id]?.label ?? id, quick: id })}
              quickIds={quickIds}
              showReview={showReview}
              streaming={state.streaming}
              textBlocked={textBlocked}
              uploads={uploads}
              review={review}
              onReview={(v) => {
                setReview(v);
                try {
                  window.localStorage.setItem(REVIEW_KEY, v ? "1" : "0");
                } catch {
                  /* not remembered */
                }
              }}
              remaining={state.remaining}
              fieldRef={field}
              modelPicker={
                modelsDto?.enabled && models
                  ? {
                      models: modelsDto.models,
                      value: modelsDto.current,
                      upgrade,
                      onPick: (id) => {
                        const r = pickResult(modelsDto.models, id);
                        if (r.kind === "upgrade") return setUpgrade(r.needs);
                        setUpgrade(null);
                        const before = modelsDto;
                        setModelsDto({ ...modelsDto, current: r.id });
                        // Before the first message there is no chat to save it on: it is sent with that message.
                        const tid = state.threadId;
                        if (tid) void models.save({ id: tid, model: r.id }).then((x) => x.ok || setModelsDto(before)).catch(() => setModelsDto(before));
                      },
                    }
                  : undefined
              }
            />
          )}
        </div>
      </div>

      {dropping && (
        <div className="ch-drop" aria-hidden="true">
          <span>{t.screen.dropHere}</span>
        </div>
      )}
    </div>
  );
}

function errorText(code: ScreenErrorCode, errors: ReturnType<typeof useT>["chat"]["errors"]): string {
  return errors[code] ?? errors.internal;
}
