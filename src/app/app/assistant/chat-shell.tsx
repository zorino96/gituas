"use client";

// The frame of the chat routes: a sidebar at the inline-start (a drawer on a phone), a slim header, and the screen in the
// main column. It stays mounted while the person moves between chats, so the history list does not blink. The sidebar
// holds the chat history, the classic screens, Settings, the language and support; anything a chat cannot do lives there.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { Check, ChevronDown, CreditCard, LifeBuoy, LogOut, Menu, MessageCircle, Pencil, Pin, PinOff, Search, Settings, SquarePen, Trash2, UsersRound, X, Ellipsis, type LucideIcon } from "lucide-react";

import type { ChatErrorCode, ChatKind, ThreadSummary } from "@/lib/chat/types";
import { useLang, useT } from "@/lib/i18n/client";
import { LANGS, type Lang } from "@/lib/i18n/lang";
import { classicHref, rememberFace } from "../face";
import { setLangAction } from "../lang-actions";
import { Pending, useSections } from "../nav";
import { PushToggle } from "./push-toggle";
import { ApprovalsInbox } from "./chat-approvals";
import { ChatAccounts, lazyAccountsApi, type AccountsApi } from "./chat-accounts";
import { groupThreads, menuTarget, upsertThread, type GroupKey } from "./chat-model";
import { activeThreadId, headerTitleAfterRefresh, listForWorkspace, TITLE_REFRESH_MS } from "./chat-frame-model";
import "../chat.css";
import { useZone } from "../zone-context";

type Fail = { ok: false; code: ChatErrorCode };

/** One entry of the sidebar's list of the workspace's other screens. */
export interface ChatSection {
  href: string;
  label: string;
  Icon: LucideIcon;
}

/** What the frame needs from the server. In the app these are the server actions of chat-actions.ts; the dev preview brings its own. */
export interface ChatApi {
  /** `workspaceId` is the workspace the frame was opened for: the answer is "workspace" when the session has moved to another one. */
  list(input?: { q?: string; workspaceId?: string }): Promise<{ ok: true; threads: ThreadSummary[] } | Fail>;
  rename(input: { id: string; title: string }): Promise<{ ok: boolean }>;
  pin(input: { id: string; pinned: boolean }): Promise<{ ok: boolean }>;
  remove(input: { id: string }): Promise<{ ok: boolean }>;
  /** The Accounts sheet and card (choose which connected account the chat works with, connect another). Left out: the app's own server actions. */
  accounts?: AccountsApi;
}

export interface ChatShellValue {
  /** A chat was created or renamed: it shows in the history at once. */
  upsertThread(thread: ThreadSummary): void;
  /** A chat just had a message: it moves to the top of Today. */
  touch(id: string): void;
  /** Goes up by one each time the person asks for a new chat; a screen that stays mounted starts over when it changes. */
  newChatSignal: number;
  /** The title the header shows ("" = a new chat, null = not known yet). */
  setTitle(title: string | null): void;
  /** Which kind of workspace this frame serves: the screen takes its shortcuts, its links and its review switch from it. */
  kind: ChatKind;
  /** Where chats live; a new chat gets its address from here. */
  hrefs: ChatHrefs;
  /** Reads the history again about `ms` from now (a new chat's better title is written a few seconds after its first answer). */
  refreshLater(threadId: string, ms?: number): void;
  /** The workspace this frame was opened for (null: no frame, as in a test). A screen made for another workspace must not act. */
  workspaceId: string | null;
  /** The server said this tab's workspace is no longer the one the person is working in (they switched in another tab). */
  stale: boolean;
  /** Where the Accounts sheet and the chat's accounts card ask for the connected accounts and save a choice. */
  accounts: AccountsApi;
}

/** Where a new chat and a stored chat live. The dev preview points them at itself. */
export interface ChatHrefs {
  newChat: string;
  thread: (id: string) => string;
}
const APP_HREFS: ChatHrefs = { newChat: "/app/assistant", thread: (id) => `/app/assistant/${id}` };

const NOOP: ChatShellValue = {
  upsertThread: () => undefined,
  touch: () => undefined,
  newChatSignal: 0,
  setTitle: () => undefined,
  kind: "shop",
  hrefs: APP_HREFS,
  refreshLater: () => undefined,
  workspaceId: null,
  stale: false,
  accounts: lazyAccountsApi,
};
const Ctx = createContext<ChatShellValue>(NOOP);
export const useChatShell = (): ChatShellValue => useContext(Ctx);

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", notify);
      return () => m.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * A phone's keyboard covers the bottom of the page: the frame is shrunk to the part that is still visible, so the composer stays
 * above the keys (Android and iOS both report that part through the visual viewport).
 */
function useKeyboardFit(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!vv || !el) return;
    const apply = () => {
      const covered = window.innerHeight - vv.height;
      const keyboard = covered > 120 && vv.scale <= 1.01;
      el.classList.toggle("kb", keyboard);
      if (keyboard) {
        el.style.setProperty("--ch-h", `${Math.round(vv.height)}px`);
        el.style.transform = `translateY(${Math.round(vv.offsetTop)}px)`;
      } else {
        el.style.removeProperty("--ch-h");
        el.style.transform = "";
      }
    };
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    return () => {
      vv.removeEventListener("resize", apply);
      vv.removeEventListener("scroll", apply);
      el.classList.remove("kb");
      el.style.removeProperty("--ch-h");
      el.style.transform = "";
    };
  }, [ref]);
}

/**
 * "This screen belongs to another workspace you were in. Reload the page." with the button that does it. Drawn by the frame once a call
 * answers "workspace", and by the screen in place of its composer when its page and its frame were made for different workspaces.
 */
export function ReloadNote() {
  const c = useT().chat;
  return (
    <div className="ch-error" role="alert" style={{ margin: "10px 14px" }}>
      <p>{c.errors.workspace}</p>
      <div className="ch-error-actions">
        <button type="button" className="gm-btn quiet small" onClick={() => window.location.reload()}>
          {c.screen.reload}
        </button>
      </div>
    </div>
  );
}

// The list the last visit saw, so coming back from a classic screen does not start from an empty sidebar. Per tab, per workspace.
let cache: { workspaceId: string; threads: ThreadSummary[] } | null = null;

export function ChatFrame({
  api,
  workspace,
  workspaceId,
  studio,
  video,
  support,
  slim = false,
  onLang,
  hrefs = APP_HREFS,
  brand,
  sections,
  settings,
  face = true,
  headEnd,
  sideTop,
  sideNote,
  mcp = true,
  children,
}: {
  api: ChatApi;
  workspace: string;
  workspaceId: string;
  studio: boolean;
  video: boolean;
  support: { url: string; display: string };
  /** CHAT_ONLY: the foot also holds Plan & billing and Sign out (the classic frame is not at hand). */
  slim?: boolean;
  /** The language switch; the app's own sets the cookie and refreshes, the dev preview changes its address. */
  onLang?: (lang: Lang) => void;
  hrefs?: ChatHrefs;
  /** The sidebar's brand block (its mark and name); the shop's own when left out. */
  brand?: ReactNode;
  /** The other screens of the workspace, for the sidebar's list; the shop's sections when left out. */
  sections?: ChatSection[];
  /** The Settings link at the foot of the sidebar; the shop's when left out. */
  settings?: { href: string; label: string };
  /** Whether being here is remembered as the app's face (the shop opens on it next time). */
  face?: boolean;
  /** Something at the inline-end of the header (a guide link). */
  headEnd?: ReactNode;
  /** Something under the brand (a workspace switcher). */
  sideTop?: ReactNode;
  /** A note at the top of the foot (a trial note). */
  sideNote?: ReactNode;
  /** "Your AI app" in the sidebar (off only where the server's AI-app side is off). */
  mcp?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const c = t.chat;
  const path = usePathname();
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>(cache?.workspaceId === workspaceId ? cache.threads : []);
  const [load, setLoad] = useState<"loading" | "ready" | "error">(cache?.workspaceId === workspaceId ? "ready" : "loading");
  const [open, setOpen] = useState(false);
  // The Accounts sheet (choose or connect an account without leaving the chat).
  const [accountsOpen, setAccountsOpen] = useState(false);
  const accountsButton = useRef<HTMLButtonElement>(null);
  const accountsClose = useRef<HTMLButtonElement>(null);
  const [signal, setSignal] = useState(0);
  // Set when a call says the session's workspace is not the one this frame was opened for (the person switched in another tab).
  const [stale, setStale] = useState(false);
  // null until the screen says which chat it is, so a first paint never shows the wrong name.
  const [title, setTitle] = useState<string | null>(null);
  const desktop = useMedia("(min-width: 960px)");
  const activeId = activeThreadId(path, hrefs.thread);
  // What the timers below need to know when they fire, not when they were set.
  const live = useRef({ activeId });
  live.current = { activeId };
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  // Closing the drawer by Escape, its X or the shade puts the keyboard back on the menu button; a link inside it moves on instead.
  const restoreFocus = useRef(false);
  const closeDrawer = useCallback(() => {
    restoreFocus.current = true;
    setOpen(false);
  }, []);
  useEffect(() => {
    if (!open && restoreFocus.current) menuButton.current?.focus();
    restoreFocus.current = false;
  }, [open]);

  useKeyboardFit(frame);
  useEffect(() => {
    if (face) rememberFace("chat");
  }, [face]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  // The drawer is for phones: a wide window shows the sidebar for good, and a link inside the drawer closes it.
  useEffect(() => {
    if (desktop) setOpen(false);
  }, [desktop]);
  useEffect(() => setOpen(false), [path]);
  // Swipe from the screen edge opens the drawer, swipe back closes it (phone only; the buttons still work).
  useEffect(() => {
    const el = frame.current;
    if (!el || desktop) return;
    let x0 = 0, y0 = 0, edge = false, live = false;
    const rtl = () => getComputedStyle(el).direction === "rtl";
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      x0 = t.clientX; y0 = t.clientY; live = e.touches.length === 1;
      const fromStart = rtl() ? window.innerWidth - t.clientX : t.clientX;
      edge = fromStart <= 24;
    };
    const up = (e: TouchEvent) => {
      if (!live) return;
      live = false;
      const t = e.changedTouches[0];
      const dx = (t.clientX - x0) * (rtl() ? -1 : 1);
      if (Math.abs(dx) < 60 || Math.abs(t.clientY - y0) > Math.abs(dx) * 0.6) return;
      if (dx > 0 && edge && !open) setOpen(true);
      else if (dx < 0 && open) setOpen(false);
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchend", up, { passive: true });
    return () => { el.removeEventListener("touchstart", down); el.removeEventListener("touchend", up); };
  }, [desktop, open]);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeDrawer]);

  // The Accounts sheet closes like the drawer: Escape, its X or the shade put the keyboard back on its button; a link inside it moves on.
  const restoreAccountsFocus = useRef(false);
  const closeAccounts = useCallback(() => {
    restoreAccountsFocus.current = true;
    setAccountsOpen(false);
  }, []);
  useEffect(() => {
    if (!accountsOpen && restoreAccountsFocus.current) accountsButton.current?.focus();
    restoreAccountsFocus.current = false;
  }, [accountsOpen]);
  useEffect(() => setAccountsOpen(false), [path]);
  useEffect(() => {
    if (!accountsOpen) return;
    accountsClose.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAccounts();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accountsOpen, closeAccounts]);

  // Every history read names the workspace the frame was opened for; "workspace" in answer means the tab is out of date.
  const frameApi = useMemo<ChatApi>(() => ({ ...api, list: listForWorkspace(api.list, workspaceId, () => setStale(true)) }), [api, workspaceId]);

  const refresh = useCallback(async (): Promise<ThreadSummary[] | null> => {
    try {
      const r = await frameApi.list();
      if (!r.ok) {
        setLoad((s) => (s === "ready" ? s : "error"));
        return null;
      }
      cache = { workspaceId, threads: r.threads };
      setThreads(r.threads);
      setLoad("ready");
      return r.threads;
    } catch {
      setLoad((s) => (s === "ready" ? s : "error"));
      return null;
    }
  }, [frameApi, workspaceId]);
  useEffect(() => void refresh(), [refresh]);
  // Chats made on another device or tab show up when the person comes back to this one (at most every half minute).
  useEffect(() => {
    let last = Date.now();
    const again = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      void refresh();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [refresh]);

  const remember = useCallback(
    (next: (list: ThreadSummary[]) => ThreadSummary[]) => {
      setThreads((list) => {
        const out = next(list);
        cache = { workspaceId, threads: out };
        return out;
      });
    },
    [workspaceId],
  );

  // While any chat runs the list is read again every 6 s (only with the tab visible); idle lists never poll.
  const anyRunning = threads.some((x) => x.status === "RUNNING");
  const waiting = threads.filter((x) => x.status === "NEEDS_APPROVAL").length;
  useEffect(() => {
    if (!anyRunning) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 6_000);
    return () => window.clearInterval(id);
  }, [anyRunning, refresh]);

  // Once, a few seconds after a new chat's first answer: the better title the server wrote is drawn in the history and, when that chat
  // is still the one open, in the header (a list read that fails changes nothing; the list is also read again when the window is focused).
  const refreshLater = useCallback(
    (threadId: string, ms: number = TITLE_REFRESH_MS) => {
      const timer = setTimeout(async () => {
        timers.current.delete(timer);
        const list = await refresh();
        if (list) setTitle((current) => headerTitleAfterRefresh(current, list, threadId, live.current.activeId));
      }, ms);
      timers.current.add(timer);
    },
    [refresh],
  );

  const accountsApi = api.accounts ?? lazyAccountsApi;
  const value = useMemo<ChatShellValue>(
    () => ({
      upsertThread: (thread) => remember((list) => upsertThread(list, thread)),
      touch: (id) => remember((list) => list.map((x) => (x.id === id ? { ...x, lastMessageAt: new Date().toISOString() } : x))),
      newChatSignal: signal,
      setTitle,
      kind: "shop",
      hrefs,
      refreshLater,
      workspaceId,
      stale,
      accounts: accountsApi,
    }),
    [remember, signal, hrefs, refreshLater, workspaceId, stale, accountsApi],
  );

  const newChat = () => {
    setSignal((n) => n + 1);
    setOpen(false);
  };

  return (
    <Ctx.Provider value={value}>
      <div className="ch-frame" ref={frame}>
        {open && !desktop && <div className="ch-scrim" onClick={closeDrawer} aria-hidden="true" />}
        <Sidebar
          open={open}
          modal={open && !desktop}
          inert={accountsOpen}
          onClose={closeDrawer}
          closeRef={closeButton}
          api={frameApi}
          threads={threads}
          workspaceId={workspaceId}
          refreshList={() => void refresh()}
          load={load}
          retry={() => {
            setLoad("loading");
            void refresh();
          }}
          activeId={activeId}
          setThreads={remember}
          onNewChat={newChat}
          hrefs={hrefs}
          goNew={() => router.push(hrefs.newChat)}
          workspace={workspace}
          studio={studio}
          video={video}
          support={support}
          slim={slim}
          onLang={onLang}
          brand={brand}
          sections={sections}
          settings={settings}
          sideTop={sideTop}
          sideNote={sideNote}
          mcp={mcp}
        />
        <main className="ch-main" inert={(open && !desktop) || accountsOpen}>
          <header className="ch-head">
            <button
              ref={menuButton}
              type="button"
              className="ch-iconbtn ch-only-phone"
              aria-label={c.frame.openList}
              aria-expanded={open}
              aria-controls="ch-side"
              onClick={() => setOpen(true)}
            >
              <Menu size={20} aria-hidden="true" />
              {waiting > 0 && (
                <span className="ch-badge" aria-label={c.sidebar.approvals.title}>
                  {waiting}
                </span>
              )}
            </button>
            <h1 className="ch-head-title" dir="auto">
              {title === null ? "" : title || c.newChat}
            </h1>
            <button
              ref={accountsButton}
              type="button"
              className="ch-accbtn"
              aria-label={c.accounts.open}
              title={c.accounts.open}
              aria-haspopup="dialog"
              aria-expanded={accountsOpen}
              onClick={() => setAccountsOpen(true)}
            >
              <UsersRound size={19} aria-hidden="true" />
              <span>{c.accounts.open}</span>
            </button>
            <Link href={hrefs.newChat} className="ch-iconbtn ch-only-phone" aria-label={c.newChat} title={c.newChat} onClick={newChat}>
              <SquarePen size={19} aria-hidden="true" />
            </Link>
            {headEnd}
          </header>
          {stale && <ReloadNote />}
          {children}
        </main>
        {accountsOpen && (
          <>
            <div className="ch-sheet-scrim" onClick={closeAccounts} aria-hidden="true" />
            <div className="ch-sheet" role="dialog" aria-modal="true" aria-labelledby="ch-accounts-title">
              <div className="ch-sheet-head">
                <h2 id="ch-accounts-title">{c.accounts.title}</h2>
                <button ref={accountsClose} type="button" className="ch-iconbtn" aria-label={c.accounts.close} onClick={closeAccounts}>
                  <X size={19} aria-hidden="true" />
                </button>
              </div>
              <div className="ch-sheet-body">
                <ChatAccounts api={accountsApi} workspaceId={workspaceId} />
              </div>
            </div>
          </>
        )}
      </div>
    </Ctx.Provider>
  );
}

function Sidebar({
  open,
  modal,
  inert,
  onClose,
  closeRef,
  api,
  threads,
  workspaceId,
  refreshList,
  load,
  retry,
  activeId,
  setThreads,
  onNewChat,
  goNew,
  hrefs,
  workspace,
  studio,
  video,
  support,
  slim,
  onLang,
  brand,
  sections: ownSections,
  settings,
  sideTop,
  sideNote,
  mcp,
}: {
  open: boolean;
  modal: boolean;
  /** Something modal is open over the whole frame (the Accounts sheet): the sidebar is out of reach too. */
  inert: boolean;
  onClose: () => void;
  closeRef: RefObject<HTMLButtonElement | null>;
  api: ChatApi;
  threads: ThreadSummary[];
  workspaceId: string;
  refreshList: () => void;
  load: "loading" | "ready" | "error";
  retry: () => void;
  activeId: string | null;
  setThreads: (next: (list: ThreadSummary[]) => ThreadSummary[]) => void;
  onNewChat: () => void;
  goNew: () => void;
  hrefs: ChatHrefs;
  workspace: string;
  studio: boolean;
  video: boolean;
  support: { url: string; display: string };
  slim?: boolean;
  onLang?: (lang: Lang) => void;
  brand?: ReactNode;
  sections?: ChatSection[];
  settings?: { href: string; label: string };
  sideTop?: ReactNode;
  sideNote?: ReactNode;
  mcp?: boolean;
}) {
  const t = useT();
  const c = t.chat;
  const s = c.sidebar;
  const lang = useLang();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ThreadSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [classicOpen, setClassicOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const shopSections = useSections(studio, video, true, false, mcp);
  // "Your AI app" leads the sidebar. The entry that opens a new chat is the "New chat" button under it, so neither is repeated in the list.
  const aiApp = ownSections ? undefined : shopSections.find((x) => x.href === "/app/mcp");
  const sections = (ownSections ?? shopSections).filter((x) => x.href !== APP_HREFS.newChat && x.href !== hrefs.newChat && x.href !== "/app/mcp");
  // Rendered after mount: "now" decides the groups, and the server's clock is not the browser's.
  const [now, setNow] = useState<number | null>(null);
  const zone = useZone();
  useEffect(() => setNow(Date.now()), [threads]);

  // Search runs on the server (titles and words), a moment after the last key.
  const q = query.trim();
  useEffect(() => {
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const r = await api.list({ q });
        if (stale) return;
        setResults(r.ok ? r.threads : []);
      } catch {
        if (!stale) setResults([]);
      } finally {
        if (!stale) setSearching(false);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q, api]);

  const flash = (text: string) => {
    setFailed(text);
    setTimeout(() => setFailed((x) => (x === text ? null : x)), 4000);
  };

  // A change is drawn at once, in the history and in the search results, and taken back if the server says no.
  const patch = (id: string, change: Partial<ThreadSummary>) => {
    const apply = (list: ThreadSummary[]) => list.map((x) => (x.id === id ? { ...x, ...change } : x));
    setThreads(apply);
    setResults((list) => list && apply(list));
  };
  const rename = async (id: string, title: string): Promise<boolean> => {
    const old = threads.find((x) => x.id === id) ?? results?.find((x) => x.id === id);
    if (!old) return false;
    patch(id, { title });
    try {
      if ((await api.rename({ id, title })).ok) return true;
    } catch {
      /* falls through */
    }
    patch(id, { title: old.title });
    flash(s.failed);
    return false;
  };
  const pin = async (id: string, pinned: boolean) => {
    patch(id, { pinned });
    try {
      if ((await api.pin({ id, pinned })).ok) return;
    } catch {
      /* falls through */
    }
    patch(id, { pinned: !pinned });
    flash(s.failed);
  };
  const remove = async (id: string): Promise<boolean> => {
    try {
      if ((await api.remove({ id })).ok) {
        setThreads((list) => list.filter((x) => x.id !== id));
        setResults((list) => list && list.filter((x) => x.id !== id));
        if (id === activeId) {
          onNewChat();
          goNew();
        }
        return true;
      }
    } catch {
      /* falls through */
    }
    flash(s.failed);
    return false;
  };

  const groups = useMemo(() => (now === null ? [] : groupThreads(threads, now, zone)), [threads, now, zone]);
  const label = (key: GroupKey) => s.groups[key];
  const rowProps = (thread: ThreadSummary) => ({
    thread,
    active: thread.id === activeId,
    href: hrefs.thread(thread.id),
    onRename: (title: string) => rename(thread.id, title),
    onPin: () => pin(thread.id, !thread.pinned),
    onDelete: () => remove(thread.id),
  });

  return (
    <aside id="ch-side" className={`ch-side${open ? " open" : ""}`} inert={inert} {...(modal ?{ role: "dialog", "aria-modal": true, "aria-label": c.frame.chats } : {})}>
      <div className="ch-side-top">
        <div className="gm-side-brand ch-brand">
          {brand ?? (
            <>
              <span className="gm-mark" aria-hidden="true" />
              <div>
                <p className="kufi">{t.brand}</p>
                <small>{workspace}</small>
              </div>
            </>
          )}
          <button ref={closeRef} type="button" className="ch-iconbtn ch-only-phone ch-close" aria-label={c.frame.closeList} onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </div>
        {sideTop}
        {aiApp && (
          <Link href={aiApp.href} className="gm-navlink">
            <aiApp.Icon aria-hidden="true" strokeWidth={1.8} />
            {aiApp.label}
            <Pending />
          </Link>
        )}
        <Link href={hrefs.newChat} className="ch-new" onClick={onNewChat}>
          <SquarePen size={18} aria-hidden="true" />
          {c.newChat}
        </Link>
        <ApprovalsInbox
          workspaceId={workspaceId}
          signature={threads.filter((x) => x.status === "NEEDS_APPROVAL").map((x) => x.id).join(",")}
          threadHref={hrefs.thread}
          onChanged={refreshList}
        />
        <div className="ch-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder={s.searchPlaceholder}
            aria-label={s.search}
            maxLength={80}
            enterKeyHint="search"
            autoComplete="off"
          />
          {query && (
            <button type="button" className="ch-search-clear" aria-label={s.clearSearch} onClick={() => setQuery("")}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <nav className="ch-history" aria-label={c.frame.chats}>
        {failed && (
          <p className="ch-flash" role="alert">
            {failed}
          </p>
        )}
        {q ? (
          <>
            <p className="ch-group">{s.results}</p>
            {searching && results === null ? (
              <p className="ch-quiet" role="status">
                {t.common.wait}
              </p>
            ) : results && results.length > 0 ? (
              <ul className="ch-rows">
                {results.map((thread) => (
                  <Row key={thread.id} {...rowProps(thread)} />
                ))}
              </ul>
            ) : (
              <p className="ch-quiet">{s.noResults}</p>
            )}
          </>
        ) : load === "loading" ? (
          <div className="ch-skeleton" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => (
              <i key={i} style={{ inlineSize: `${58 + ((i * 17) % 36)}%` }} />
            ))}
          </div>
        ) : load === "error" && threads.length === 0 ? (
          <div className="ch-quiet">
            <p>{s.loadFailed}</p>
            <button type="button" className="gm-btn quiet small" onClick={retry}>
              {s.retry}
            </button>
          </div>
        ) : groups.length === 0 && now !== null ? (
          <p className="ch-quiet">{s.empty}</p>
        ) : (
          groups.map((g) => (
            <section key={g.key} aria-label={label(g.key)}>
              <p className="ch-group">{label(g.key)}</p>
              <ul className="ch-rows">
                {g.threads.map((thread) => (
                  <Row key={thread.id} {...rowProps(thread)} />
                ))}
              </ul>
            </section>
          ))
        )}
      </nav>

      <div className="ch-side-foot">
        {sideNote}
        <button type="button" className="gm-navlink" aria-expanded={classicOpen} aria-controls="ch-classic" onClick={() => setClassicOpen((v) => !v)}>
          <LifeBuoy aria-hidden="true" strokeWidth={1.8} />
          {s.classic}
          <ChevronDown size={16} aria-hidden="true" className={`ch-chev${classicOpen ? " up" : ""}`} />
        </button>
        {classicOpen && (
          <nav id="ch-classic" className="ch-classic" aria-label={s.classic}>
            {sections.map(({ href, label: text, Icon }) => (
              // "/app" alone would open the chat again when the chat is the face the person last used: Today carries ?ui=classic (face.ts).
              <Link key={href} href={classicHref(href, slim)} className="gm-navlink">
                <Icon aria-hidden="true" strokeWidth={1.8} />
                {text}
                <Pending />
              </Link>
            ))}
          </nav>
        )}
        <PushToggle />
        <Link href={settings?.href ?? "/app/settings"} className="gm-navlink">
          <Settings aria-hidden="true" strokeWidth={1.8} />
          {settings?.label ?? t.layout.settings}
          <Pending />
        </Link>
        {slim && (
          <Link href="/app/billing" className="gm-navlink">
            <CreditCard aria-hidden="true" strokeWidth={1.8} />
            {t.settings.billingLink}
            <Pending />
          </Link>
        )}
        <a href={support.url} target="_blank" rel="noreferrer" className="gm-navlink">
          <MessageCircle aria-hidden="true" strokeWidth={1.8} />
          <span>
            {s.support}
            <bdi dir="ltr" className="ch-support-num">
              {support.display}
            </bdi>
          </span>
        </a>
        <div className="ch-langs" role="group" aria-label={s.language}>
          {LANGS.map((o) => (
            <button
              key={o.lang}
              type="button"
              className="gm-chip"
              aria-pressed={lang === o.lang}
              onClick={async () => {
                if (o.lang === lang) return;
                if (onLang) return onLang(o.lang);
                await setLangAction(o.lang);
                router.refresh();
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
        {slim && (
          <nav className="ch-legal" aria-label={t.welcome.footer.privacy}>
            <Link href="/privacy">{t.welcome.footer.privacy}</Link>
            <Link href="/terms">{t.welcome.footer.terms}</Link>
            <Link href="/data-deletion">{t.welcome.footer.dataDeletion}</Link>
          </nav>
        )}
        {slim && (
          <button type="button" className="gm-navlink" onClick={() => signOut({ callbackUrl: "/login?next=/app" })}>
            <LogOut aria-hidden="true" strokeWidth={1.8} />
            {t.settings.signOut}
          </button>
        )}
      </div>
    </aside>
  );
}

type RowMode = "idle" | "menu" | "rename" | "delete";
/** The size the row menu is placed for (CSS: .ch-menu). */
const MENU_W = 200;
const MENU_H = 140;

function Row({
  thread,
  active,
  href,
  onRename,
  onPin,
  onDelete,
}: {
  thread: ThreadSummary;
  active: boolean;
  href: string;
  onRename: (title: string) => Promise<boolean>;
  onPin: () => Promise<void>;
  onDelete: () => Promise<boolean>;
}) {
  const s = useT().chat.sidebar;
  const [mode, setMode] = useState<RowMode>("idle");
  const [draft, setDraft] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  // The menu is placed in the window, not inside the history list: the list scrolls and would cut it off near its bottom edge.
  const [menuAt, setMenuAt] = useState<{ top: number; left: number } | null>(null);
  const root = useRef<HTMLLIElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);

  // A menu closes on a tap elsewhere or Escape.
  useEffect(() => {
    if (mode !== "menu") return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setMode("idle");
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMode("idle");
        trigger.current?.focus();
        return;
      }
      // The arrow keys, Home and End walk through the items, as a menu is expected to (only while the focus is inside it).
      if (!root.current?.contains(document.activeElement)) return;
      const to = menuTarget(e.key, Array.from(root.current.querySelectorAll<HTMLElement>('[role="menuitem"]')), document.activeElement);
      if (to) {
        e.preventDefault();
        to.focus();
      }
    };
    const close = () => setMode("idle");
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    // The menu stays where it opened: when the list scrolls or the window changes it closes instead of drifting.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [mode]);

  const openMenu = () => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === "rtl";
    const left = Math.min(Math.max(8, rtl ? r.left : r.right - MENU_W), window.innerWidth - MENU_W - 8);
    const top = r.bottom + 4 + MENU_H > window.innerHeight ? Math.max(8, r.top - 4 - MENU_H) : r.bottom + 4;
    setMenuAt({ top, left });
    setMode("menu");
  };
  useEffect(() => {
    if (mode === "rename") {
      field.current?.focus();
      field.current?.select();
    }
  }, [mode]);

  const saveName = async () => {
    const title = draft.trim().slice(0, 120);
    if (!title || title === thread.title) {
      setMode("idle");
      return;
    }
    setBusy(true);
    const ok = await onRename(title);
    setBusy(false);
    if (ok) setMode("idle");
  };

  if (mode === "rename") {
    return (
      <li ref={root} className="ch-row editing">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveName();
          }}
        >
          <input
            ref={field}
            className="ch-rename"
            dir={draft ? "auto" : undefined}
            value={draft}
            maxLength={120}
            aria-label={s.renameLabel}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setMode("idle");
            }}
          />
          <button type="submit" className="ch-iconbtn small" aria-label={s.save} disabled={busy}>
            <Check size={16} aria-hidden="true" />
          </button>
        </form>
      </li>
    );
  }

  if (mode === "delete") {
    return (
      <li ref={root} className="ch-row confirm" role="group" aria-label={s.deleteAsk}>
        <p>{s.deleteAsk}</p>
        <div>
          <button
            type="button"
            className="gm-btn danger small"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await onDelete();
              setBusy(false);
              if (!ok) setMode("idle");
            }}
          >
            {s.deleteYes}
          </button>
          <button type="button" className="gm-btn quiet small" disabled={busy} onClick={() => setMode("idle")}>
            {s.deleteNo}
          </button>
        </div>
      </li>
    );
  }

  // The open chat is already seen, so only running and waiting-for-approval show on it.
  const st = thread.status;
  const dot =
    st === "RUNNING" ? { cls: "run", label: s.status.running } : st === "NEEDS_APPROVAL" ? { cls: "ask", label: s.status.needsApproval } : st === "DONE_UNSEEN" && !active ? { cls: "done", label: s.status.done } : null;

  return (
    <li ref={root} className={`ch-row${active ? " active" : ""}`}>
      <Link href={href} prefetch={false} className="ch-row-link" aria-current={active ? "page" : undefined} dir="auto">
        {thread.pinned && <Pin size={13} aria-hidden="true" className="ch-pinned" />}
        <span>{thread.title}</span>
        {dot && <span className={`ch-dot ${dot.cls}`} role="img" aria-label={dot.label} title={dot.label} />}
      </Link>
      <button
        ref={trigger}
        type="button"
        className="ch-row-menu"
        aria-label={`${s.rowMenu}: ${thread.title}`}
        aria-haspopup="menu"
        aria-expanded={mode === "menu"}
        onClick={() => (mode === "menu" ? setMode("idle") : openMenu())}
      >
        <Ellipsis size={17} aria-hidden="true" />
      </button>
      {mode === "menu" && menuAt && (
        <div className="ch-menu" role="menu" aria-label={s.rowMenu} style={{ top: menuAt.top, left: menuAt.left }}>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setDraft(thread.title);
              setMode("rename");
            }}
          >
            <Pencil size={15} aria-hidden="true" />
            {s.rename}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMode("idle");
              void onPin();
            }}
          >
            {thread.pinned ? <PinOff size={15} aria-hidden="true" /> : <Pin size={15} aria-hidden="true" />}
            {thread.pinned ? s.unpin : s.pin}
          </button>
          <button type="button" role="menuitem" className="danger" onClick={() => setMode("delete")}>
            <Trash2 size={15} aria-hidden="true" />
            {s.delete}
          </button>
        </div>
      )}
    </li>
  );
}
