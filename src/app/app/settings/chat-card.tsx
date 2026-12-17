"use client";

// Settings > Chat: how the chat acts (one plain sentence: it acts at once, deleting asks first; the old three choices did nothing), and "delete all my chats".

import { useState, useTransition } from "react";

import type { Autonomy } from "@/lib/chat/types";
import { useT } from "@/lib/i18n/client";
import { deleteAllThreadsAction } from "../assistant/chat-actions";
import "../chat.css";

export interface ChatCardState {
  /** The workspace this screen was opened for: both actions below refuse a tab that was left on another workspace. */
  workspaceId: string;
  autonomy: Autonomy;
  /** Only the owner and admins may change it. */
  canSetAutonomy: boolean;
  remaining: { day: number; month: number };
  /** How much of this month's AI allowance is used, 0 to 100. Null when there is no allowance to show. */
  allowancePercent: number | null;
}

export function ChatCard({ initial }: { initial: ChatCardState }) {
  const t = useT().chat;
  const s = t.settings;
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();

  const deleteAll = () => {
    setNote(null);
    start(async () => {
      try {
        const r = await deleteAllThreadsAction({ workspaceId: initial.workspaceId });
        setNote(!r.ok ? { ok: false, text: s.deleteFailed } : r.deleted > 0 ? { ok: true, text: s.deleted(r.deleted) } : { ok: true, text: s.deleteNone });
      } catch {
        setNote({ ok: false, text: s.deleteFailed });
      } finally {
        setAsking(false);
      }
    });
  };

  return (
    <div className="gm-card ch-set">
      <div>
        <h3 className="kufi">{s.title}</h3>
        <p className="gm-hint">{s.sub}</p>
      </div>


      <p className="gm-hint" role="status">
        {initial.remaining.day >= initial.remaining.month ? t.composer.leftMonth(initial.remaining.month) : t.composer.left(initial.remaining.day, initial.remaining.month)}
        {initial.allowancePercent !== null && <> · {s.allowanceUsed(initial.allowancePercent)}</>}
      </p>
      <p className="gm-hint">{s.retention}</p>
      {note && (
        <p className={note.ok ? "gm-ok" : "gm-err"} role={note.ok ? "status" : "alert"} style={{ margin: 0 }}>
          {note.text}
        </p>
      )}

      <div className="ch-set-danger">
        <b>{s.deleteTitle}</b>
        <p className="gm-hint">{s.deleteHelp}</p>
        {asking ? (
          <>
            <p className="gm-err" role="alert" style={{ margin: 0 }}>
              {s.deleteAsk}
            </p>
            <div className="ch-set-danger-actions">
              <button type="button" className="gm-btn danger small" disabled={pending} onClick={deleteAll}>
                {s.deleteYes}
              </button>
              <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setAsking(false)}>
                {s.deleteNo}
              </button>
            </div>
          </>
        ) : (
          <div className="ch-set-danger-actions">
            <button type="button" className="gm-btn danger small" disabled={pending} onClick={() => setAsking(true)}>
              {s.deleteButton}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
