// The welcome gift (owner, 2026-12-12): every workspace gets WELCOME_TOKENS of free AI once, so a new person's chat does not stop
// after a message or two. Pure numbers here (economics and tests use them); the one-time grant itself is in src/lib/ai/credit.ts
// (grantWelcomeCredit), and scripts/grant-welcome.cjs gives it to workspaces that already exist.
//
// Where it shows up:
// - a workspace with no shop yet: its no-shop budget is never smaller than the gift (src/lib/chat/no-shop-budget.ts);
// - a connected workspace: the gift is added to its top-up balance (Tenant.aiCreditUsd) once, which the chat may spend after the
//   plan's own allowance (src/lib/ai/meter.ts, Meter.creditPastShare). Haiku only: the balance never pays for Opus.

import { LIST_PRICE_PER_MTOK } from "@/lib/ai/models";
import { TOPUP_MARGIN } from "./prices";

/** Free AI tokens every workspace gets once. */
export const WELCOME_TOKENS = 1_000_000;

/** How the gift's tokens are counted into dollars: a chat call is about nine tokens read for one written. */
export const WELCOME_MIX = { in: 0.9, out: 0.1 } as const;

/** What the gift's tokens cost at Haiku's list price (USD): 1,000,000 tokens x (0.9 x $0.10 + 0.1 x $0.50) per million = $0.14 (owner chose 1M on 2026-12-12). */
export const WELCOME_USD = (WELCOME_TOKENS * (WELCOME_MIX.in * LIST_PRICE_PER_MTOK.haiku.in + WELCOME_MIX.out * LIST_PRICE_PER_MTOK.haiku.out)) / 1e6;

/** What is added to the balance: the balance is spent at cost plus the top-up margin, so this much buys exactly WELCOME_TOKENS. */
export const WELCOME_CREDIT_USD = WELCOME_USD * (1 + TOPUP_MARGIN);

/** The Usage row that marks a workspace as given the gift (once ever: the month key is not a month). */
export const welcomeMark = (tenantId: string) => ({ tenantId, month: "welcome", metric: "welcome_tokens" });
