"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramInboxWords } from "@/lib/i18n/telegram-inbox";
import { loadTelegramThread, loadTelegramThreads, type TgLine, type TgThread } from "./inbox-actions";
import { Thread } from "./thread";

export function Inbox({ storeId, threads: first }: { storeId: string; threads: TgThread[] }) {
  const lang = useLang();
  const w = telegramWords(lang);
  const iw = telegramInboxWords(lang);
  const [threads, setThreads] = useState(first);
  const [open, setOpen] = useState<{ chatId: string; name: string | null; lines: TgLine[] } | null>(null);
  const [query, setQuery] = useState("");
  // The words the list on screen was searched with (the box can hold newer, unsent words).
  const [searched, setSearched] = useState("");
  const [pending, start] = useTransition();

  function show(t: TgThread) {
    start(async () => setOpen({ chatId: t.chatId, name: t.name, lines: await loadTelegramThread(storeId, t.chatId) }));
  }

  function search(words: string) {
    start(async () => {
      setThreads(await loadTelegramThreads(storeId, { search: words }));
      setSearched(words.trim());
    });
  }

  // After a reply or a control: the thread gains its new lines and the list its new order and chips.
  function refresh() {
    if (!open) return;
    const cur = open;
    start(async () => {
      const [lines, list] = await Promise.all([loadTelegramThread(storeId, cur.chatId), loadTelegramThreads(storeId, { search: searched })]);
      setOpen({ ...cur, lines });
      setThreads(list);
    });
  }

  if (!threads.length && !searched) return <p className="gm-hint">{w.emptyInbox}</p>;
  const current = open ? threads.find((t) => t.chatId === open.chatId) : undefined;
  return (
    <div>
      <form
        className="gm-row"
        style={{ gap: 8, margin: "8px 0" }}
        onSubmit={(e) => {
          e.preventDefault();
          search(query);
        }}
      >
        <input
          className="gm-input"
          dir="auto"
          maxLength={80}
          aria-label={iw.searchLabel}
          placeholder={iw.searchPlaceholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" className="gm-btn small" disabled={pending}>{iw.searchButton}</button>
        {searched ? (
          <button
            type="button"
            className="gm-btn quiet small"
            disabled={pending}
            onClick={() => {
              setQuery("");
              search("");
            }}
          >
            {iw.clearSearch}
          </button>
        ) : null}
      </form>
      {!threads.length ? <p className="gm-hint">{iw.noResults}</p> : null}
      {threads.map((t) => (
        <button key={t.chatId} type="button" className="gm-conv gm-card" onClick={() => show(t)} disabled={pending}>
          <b dir="auto">{t.name ?? t.handle ?? t.chatId}</b>{" "}
          {t.unread > 0 ? <span className="gm-badge">{iw.unread} {t.unread}</span> : null}{" "}
          {t.needsYou ? <span className="gm-badge warn">{w.needsYou}</span> : null}{" "}
          {t.ownerBlocked ? <span className="gm-badge warn">{iw.blockedByYou}</span> : null}
          <div className="gm-hint" dir="auto">{t.lastText.slice(0, 120)}</div>
        </button>
      ))}
      {open ? <Thread key={open.chatId} chatId={open.chatId} name={open.name} lines={open.lines} info={current} onSent={refresh} /> : null}
    </div>
  );
}
