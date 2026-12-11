"use client";

// The approvals inbox at the top of the sessions list: every card that waits for Confirm, across chats, with Approve and Decline.
// Deciding uses the same endpoint as the card in the chat, so every server check (owner, workspace, expiry, once only) still applies.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import type { PendingRunItem } from "@/lib/chat/confirm";
import { useLang, useT } from "@/lib/i18n/client";
import { httpTransport } from "./chat-transport";

type Mark = "busy" | "done" | "declined" | "expired" | "failed";

/** How old a card is, in the person's language ("5 min ago"). */
export function ageText(iso: string, lang: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  return min < 60 ? rtf.format(-min, "minute") : rtf.format(-Math.round(min / 60), "hour");
}

export function ApprovalsInbox({ workspaceId, signature, threadHref, onChanged }: { workspaceId: string; signature: string; threadHref: (id: string) => string; onChanged: () => void }) {
  const s = useT().chat.sidebar.approvals;
  const lang = useLang();
  const [items, setItems] = useState<PendingRunItem[]>([]);
  const [marks, setMarks] = useState<Record<string, Mark>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/chat/runs?workspaceId=${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      const json = (await res.json()) as { ok?: boolean; runs?: PendingRunItem[] };
      if (json.ok && Array.isArray(json.runs)) setItems(json.runs);
    } catch {
      /* the list stays as it was; the chat itself still shows each card */
    }
  }, [workspaceId]);

  // Read again whenever the set of waiting chats changes (the sessions list already polls while something runs).
  useEffect(() => {
    if (signature) void load();
    else setItems([]);
  }, [signature, load]);

  const decide = async (runId: string, action: "confirm" | "cancel") => {
    setMarks((m) => ({ ...m, [runId]: "busy" }));
    let mark: Mark = "failed";
    try {
      const r = await httpTransport.decide(runId, { action, workspaceId });
      if (r.ok) mark = action === "confirm" ? "done" : "declined";
      else if (r.code === "expired") mark = "expired";
    } catch {
      /* failed */
    }
    setMarks((m) => ({ ...m, [runId]: mark }));
    onChanged();
  };

  if (!items.length) return null;
  return (
    <section className="ch-approvals" aria-label={s.title}>
      <p className="ch-group">{s.title}</p>
      <ul className="ch-apr-list">
        {items.map((i) => {
          const m = marks[i.runId];
          const finished = m === "done" || m === "declined" || m === "expired";
          return (
            <li key={i.runId} className="ch-apr">
              <Link href={threadHref(i.threadId)} className="ch-apr-head" aria-label={`${s.open}: ${i.threadTitle}`}>
                <strong dir="auto">{i.title}</strong>
                <small dir="auto">
                  {i.threadTitle} · {ageText(i.createdAt, lang)}
                </small>
              </Link>
              {finished ? (
                <p className="ch-apr-note" role="status">
                  {m === "done" ? s.done : m === "declined" ? s.declined : s.expired}
                </p>
              ) : (
                <div className="ch-apr-btns">
                  {i.needsModel ? (
                    <Link href={threadHref(i.threadId)} className="gm-btn small">
                      {s.open}
                    </Link>
                  ) : (
                    <button type="button" className="gm-btn small" disabled={m === "busy"} onClick={() => void decide(i.runId, "confirm")}>
                      {s.approve}
                    </button>
                  )}
                  <button type="button" className="gm-btn quiet small" disabled={m === "busy"} onClick={() => void decide(i.runId, "cancel")}>
                    {s.decline}
                  </button>
                </div>
              )}
              {m === "failed" && (
                <p className="ch-flash" role="alert">
                  {s.failed}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
