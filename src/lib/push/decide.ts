// Approve or decline a waiting card from a notification button. There is no session here: the HMAC token (token.ts) is the only
// credential, it names one run, and every real check still happens in decideRun (role, tool, accounts, daily caps, atomic claim).

import type { Risk, RunStatus } from "@/lib/chat/types";
import { verifyDecideToken, type DecideAction } from "./token";

/** Cards that never run without the person looking at them (a message to someone, a standing order, a deletion): no buttons for them. */
export const NO_BUTTON_RISKS: readonly Risk[] = ["outbound", "standing", "destructive"];
export const hasButtons = (risk: string): boolean => !(NO_BUTTON_RISKS as readonly string[]).includes(risk);

export interface DecideRunRow {
  id: string;
  tenantId: string;
  userId: string;
  risk: string;
  status: string;
  expiresAt: Date;
}

export interface DecideInput {
  runId: string;
  action: DecideAction;
  token: string;
}

export type DecideOutcome =
  /** The card was decided now. `status` is where it ended (DONE, FAILED, CANCELLED ...). */
  | { ok: true; status: RunStatus; replay: false }
  /** The card was already decided (or expired) before: nothing ran, this is its final status. */
  | { ok: true; status: RunStatus; replay: true }
  | { ok: false; code: "forbidden" | "badrequest" | "unavailable" };

export interface DecideDeps {
  now: () => number;
  loadRun: (id: string) => Promise<DecideRunRow | null>;
  /** Runs decideRun as the run's own person and workspace; null when that person may no longer use the chat. */
  decide: (run: DecideRunRow, action: DecideAction) => Promise<{ status: RunStatus } | null>;
}

const settled = (run: DecideRunRow, now: number): RunStatus => (run.status === "PROPOSED" && run.expiresAt.getTime() <= now ? "EXPIRED" : (run.status as RunStatus));

export async function decideWithToken(input: DecideInput, deps: DecideDeps): Promise<DecideOutcome> {
  const now = deps.now();
  if (!input.runId || input.runId.length > 40 || (input.action !== "confirm" && input.action !== "cancel")) return { ok: false, code: "badrequest" };
  const run = await deps.loadRun(input.runId);
  // A missing run and a wrong token look the same from outside.
  if (!run) return { ok: false, code: "forbidden" };
  // The person and workspace come from the run row; the token must have been made for exactly them.
  if (!verifyDecideToken({ runId: run.id, userId: run.userId, tenantId: run.tenantId, action: input.action }, input.token, now)) return { ok: false, code: "forbidden" };
  if (!hasButtons(run.risk)) return { ok: false, code: "forbidden" };
  const status = settled(run, now);
  if (status !== "PROPOSED") return { ok: true, status, replay: true };

  // A second press that lost the race to the atomic claim gets the card's own status back; decideRun never runs a card twice.
  const done = await deps.decide(run, input.action);
  if (!done) return { ok: false, code: "forbidden" };
  return { ok: true, status: done.status, replay: false };
}
