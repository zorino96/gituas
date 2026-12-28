import Link from "next/link";

import { creditOf } from "@/lib/ai/credit";
import { trialOf } from "@/lib/billing/free-trial";
import { TRIAL } from "@/lib/billing/trial-limits";
import { dict, type Lang } from "@/lib/i18n";
import { TRIAL_WORDS } from "@/lib/i18n/trial-words";
import { workspacePays } from "@/lib/shop/smart-gate";

/**
 * ML-4: where a new Free workspace stands in its trial (the first 15 orders or 300 AI replies). Shown on Today, the automation
 * screen and the billing screen. Nothing at all for a workspace that existed before the trial or a paid plan.
 * While the trial runs it is a quiet progress line; when it is over (or the account was already used) and AI replies have really
 * stopped (no top-up balance pays for them) it says what still works and offers the two ways to turn them back on. A failure only
 * hides the note.
 */
export async function TrialNote({ tenantId, lang }: { tenantId: string; lang: Lang }) {
  const view = await trialView(tenantId).catch(() => null);
  if (!view) return null;
  // The banner above the page already says the AI is used up, with the same ways on.
  if (view.kind === "used" && (await bannerAlreadySays(tenantId))) return null;
  const w = TRIAL_WORDS[lang];
  const num = dict(lang).fmt.num;

  if (view.kind === "active") {
    return <p className="gm-note" style={{ marginBottom: 14 }}>{w.progress(num(view.orders), num(TRIAL.orders), num(view.replies), num(TRIAL.replies))}</p>;
  }
  const denied = view.kind === "denied";
  return (
    <div className="gm-note warn" style={{ marginBottom: 14 }}>
      <b className="kufi">{denied ? w.deniedTitle : w.usedTitle}</b>
      <p style={{ margin: "4px 0 10px" }}>{denied ? w.deniedBody : w.usedBody}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href="/app/billing" className="gm-btn small">{w.upgrade}</Link>
        <Link href="/app/billing/confirm?product=CREDITS&plan=CREDITS_5" className="gm-btn small quiet">{w.topUp}</Link>
      </div>
    </div>
  );
}

type View = { kind: "active"; orders: number; replies: number } | { kind: "used" } | { kind: "denied" };

/** The note to show, or null: only a new Free workspace, and not one that pays for anything (a shop plan or a Gituas AI plan). */
export async function trialView(tenantId: string): Promise<View | null> {
  const state = await trialOf(tenantId);
  if (state.kind === "off" || state.kind === "legacy" || (state.kind === "none" && state.reason === "waiting")) return null;
  if (await workspacePays(tenantId)) return null;
  if (state.kind === "active") return { kind: "active", orders: state.orders, replies: state.replies };
  // With money in the balance the AI replies go on (smart-gate.ts): nothing has stopped.
  if ((await creditOf(tenantId)) > 0) return null;
  return state.kind === "none" ? { kind: "denied" } : { kind: "used" };
}

async function bannerAlreadySays(tenantId: string): Promise<boolean> {
  try {
    return await (await import("./ai-room-banner")).bannerSaysUsedUp(tenantId);
  } catch {
    return false;
  }
}
