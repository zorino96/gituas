// A voice note's price is taken from the AI credit before it is read (chargeRender "note", the gate). What the reading really cost
// is known only afterwards, and a long or hard recording costs more than that one price: the difference is booked here.

import { recordCostUsd } from "@/lib/ai/meter";
import { RENDER_USD } from "@/lib/billing/economics";

/**
 * For a note that was charged and heard: books what `costUsd` is over the note's price. A cheaper reading gives nothing back.
 * Never throws, so the caller need not wait for it.
 */
export async function settleNote(scope: string, costUsd: number): Promise<void> {
  try {
    const over = costUsd - RENDER_USD.note;
    if (over >= 1e-6) await recordCostUsd({ scope }, over);
  } catch (e) {
    console.error("[note-cost]", e instanceof Error ? e.message : "failed");
  }
}

/**
 * For a charged note in which nothing was heard: its price is given back by the caller, but the tries that were paid for
 * (`usd`, readAudio's unheardUsd) are still a cost and go in the books. Never throws.
 */
export async function bookUnheard(scope: string, usd: number): Promise<void> {
  try {
    if (usd > 0) await recordCostUsd({ scope }, usd);
  } catch (e) {
    console.error("[note-cost]", e instanceof Error ? e.message : "failed");
  }
}
