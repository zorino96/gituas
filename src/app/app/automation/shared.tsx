"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { useT } from "@/lib/i18n/client";
import type { Dict } from "@/lib/i18n/ckb";
import { friendlyError } from "../format";
import type { ActionResult } from "./actions";

/** Plain, serialisable views of the store — Dates arrive as ISO strings. */
/** The line under the screen's main switch. `rulesIdle`: only the rules answer and none of them is on, so nothing is sent. */
export function repliesHint(a: Dict["automation"], s: Pick<StoreSettings, "automationEnabled" | "commentRepliesOff" | "rulesOnly">, rulesIdle: boolean): string {
  if (!s.automationEnabled) return a.switchOff;
  if (s.rulesOnly) return rulesIdle ? a.switchNoRules : a.switchRulesOnly;
  return s.commentRepliesOff ? a.switchMessagesOnly : a.switchOn;
}

export interface StoreSettings {
  automationEnabled: boolean;
  /** Automatic replies leave comments alone and answer messages only. */
  commentRepliesOff: boolean;
  /** Only the owner's rules answer (Store.rulesOnly). */
  rulesOnly?: boolean;
  expiryDays: number;
  stopBefore: string;
  likeComments: boolean;
  autoHideSpam: boolean;
  deliveryFee: string;
  /** The currency the fees are typed in (left out = IQD; outside Iraq one of SHOP_CURRENCIES). */
  deliveryCurrency?: string;
  /** Outside Iraq: the owner picks the currency of the fees. */
  chooseCurrency?: boolean;
  deliveryTime: string;
  defaultDm: string;
  /** City code → fee as typed; a city left empty pays deliveryFee. */
  cityFees: Record<string, string>;
  /** City code → delivery time as typed; a city left empty uses deliveryTime. */
  cityTimes: Record<string, string>;
  autoMode: string;
  autoPerDay: number;
  /** Smart replies: the assistant writes in the owner's words. */
  aiReplies: boolean;
  aiBrief: string;
  /** The first automatic message to each buyer says it is an AI reply. */
  aiNotice: boolean;
}

export interface StoreView extends StoreSettings {
  id: string;
  defaultTemplateId: string | null;
  pausedReason: string | null;
  webhooksAt: string | null;
  /** The workspace was opened outside Iraq: the AI notice is on and stays on. */
  aiNoticeLocked: boolean;
}

export interface TemplateView {
  id: string;
  name: string;
  publicSamples: string[];
  thanksSamples: string[];
  dmGreeting: boolean;
  whatsappAlways: boolean;
}

export interface PostAutoView {
  enabled: boolean;
  productId: string | null;
  templateId: string | null;
  activeUntil: string;
}

export interface PostView {
  platform: "FB" | "IG";
  id: string;
  caption: string;
  thumbUrl: string | null;
  permalink: string | null;
  createdAt: string | null;
}

export interface Usage {
  plan: string;
  activePosts: number;
  postSlots: number | null;
  sentToday: number;
  cap: number;
  aiUsed: number;
  aiLimit: number;
  smartUsed: number;
  smartLimit: number;
  /** A new Free workspace: its AI replies follow the Free trial (the note above), not the plan's monthly count. */
  smartTrial: boolean;
  /** A paid AI plan: the AI credit is the limit. `cap`, `aiLimit` and `smartLimit` are then only stops for a runaway loop, never shown. */
  byCredit?: boolean;
}

export type Message = { ok: boolean; text: string } | null;

/** One save at a time: pending flag, inline gm-ok / gm-err message, and a refresh of the server data on success. */
export function useSaver() {
  const router = useRouter();
  const t = useT();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<Message>(null);

  function run(fn: () => Promise<ActionResult>, onOk?: () => void, onFail?: () => void) {
    setMessage(null);
    start(async () => {
      let r: ActionResult;
      try {
        r = await fn();
      } catch {
        r = { ok: false, error: friendlyError(undefined, t) };
      }
      if (r.ok) {
        setMessage({ ok: true, text: t.automation.saved });
        onOk?.();
        router.refresh();
      } else {
        setMessage({ ok: false, text: r.error });
        onFail?.();
      }
    });
  }

  return { pending, message, setMessage, run };
}

export function SaveMessage({ message }: { message: Message }) {
  return message ? <p className={message.ok ? "gm-ok" : "gm-err"}>{message.text}</p> : null;
}

export function Knob({ checked, label, disabled, onClick }: { checked: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="gm-knob" disabled={disabled} onClick={onClick}>
      <i />
    </button>
  );
}

export function SwitchRow({ label, hint, checked, disabled, onToggle }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <div className="gm-target">
      <div>
        <p>{label}</p>
        {hint && <small>{hint}</small>}
      </div>
      <Knob checked={checked} label={label} disabled={disabled} onClick={onToggle} />
    </div>
  );
}
