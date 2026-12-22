"use client";

import { useLang } from "@/lib/i18n/client";
import { PLAYBOOK_WORDS } from "@/lib/shop/playbook/text";

import { resetPlaybookAction } from "./playbook-actions";
import { SaveMessage, useSaver } from "./shared";

/** The playbook as the page words it: every list is ready to show, and empty when nothing was learned. */
export interface PlaybookView {
  questions: string[];
  styles: string[];
  peakHours: string[];
  tips: string[];
  /** YYYY-MM-DD in the workspace's zone. */
  updated: string | null;
}

function Group({ title, items, ltr }: { title: string; items: string[]; ltr?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p>
        <b>{title}</b>
      </p>
      <ul>
        {items.map((item) => (
          <li key={item}>{ltr ? <span className="gm-ltr">{item}</span> : item}</li>
        ))}
      </ul>
    </div>
  );
}

export function PlaybookCard({ storeId, view, smartOn }: { storeId: string; view: PlaybookView; smartOn: boolean }) {
  const w = PLAYBOOK_WORDS[useLang()];
  const { pending, message, setMessage, run } = useSaver();
  const learned = view.questions.length + view.styles.length + view.peakHours.length + view.tips.length > 0;

  return (
    <>
      <p className="gm-sec">{w.title}</p>
      <div className="gm-card gm-stack">
        {!smartOn && <p className="gm-note warn">{w.smartOff}</p>}
        {!learned && smartOn && <p className="gm-hint">{w.notEnough}</p>}
        {learned && (
          <>
            <Group title={w.questionsTitle} items={view.questions} />
            <Group title={w.stylesTitle} items={view.styles} />
            <Group title={w.peakHoursTitle} items={view.peakHours} ltr />
            <Group title={w.tipsTitle} items={view.tips} />
            {view.updated && (
              <p className="gm-hint">
                {w.updated}: <span className="gm-ltr">{view.updated}</span>
              </p>
            )}
            <div>
              <button
                type="button"
                className="gm-btn small quiet"
                disabled={pending}
                onClick={() => {
                  if (window.confirm(w.resetConfirm)) run(() => resetPlaybookAction(storeId), () => setMessage({ ok: true, text: w.resetDone }));
                }}
              >
                {w.reset}
              </button>
            </div>
          </>
        )}
        <SaveMessage message={message} />
      </div>
    </>
  );
}
