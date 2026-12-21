"use client";

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { loadTelegramThread, loadTelegramThreads, type TgLine, type TgThread } from "./inbox-actions";
import { Thread } from "./thread";

export function Inbox({ storeId, threads: first }: { storeId: string; threads: TgThread[] }) {
  const w = telegramWords(useLang());
  const [threads, setThreads] = useState(first);
  const [open, setOpen] = useState<{ chatId: string; name: string | null; lines: TgLine[] } | null>(null);
  const [pending, start] = useTransition();

  function show(t: TgThread) {
    start(async () => setOpen({ chatId: t.chatId, name: t.name, lines: await loadTelegramThread(storeId, t.chatId) }));
  }

  // After a reply: the thread gains the owner's line and the list its new order.
  function refresh() {
    if (!open) return;
    const cur = open;
    start(async () => {
      const [lines, list] = await Promise.all([loadTelegramThread(storeId, cur.chatId), loadTelegramThreads(storeId)]);
      setOpen({ ...cur, lines });
      setThreads(list);
    });
  }

  if (!threads.length) return <p className="gm-hint">{w.emptyInbox}</p>;
  return (
    <div>
      {threads.map((t) => (
        <button key={t.chatId} type="button" className="gm-conv gm-card" onClick={() => show(t)} disabled={pending}>
          <b dir="auto">{t.name ?? t.chatId}</b> {t.needsYou ? <span className="gm-badge warn">{w.needsYou}</span> : null}
          <div className="gm-hint" dir="auto">{t.lastText.slice(0, 120)}</div>
        </button>
      ))}
      {open ? <Thread key={open.chatId} chatId={open.chatId} name={open.name} lines={open.lines} onSent={refresh} /> : null}
    </div>
  );
}
