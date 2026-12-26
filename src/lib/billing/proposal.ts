// PROPOSAL, NOT LIVE. Needs owner approval.
// Typed data for the December 2026 pricing proposal (docs/pricing-proposal-2026-12.md). Nothing imports this file: no page,
// no checkout, no catalog. It exists so the numbers can be reviewed and margin-tested (tests/billing/proposal-margins.test.ts).
// Every number is a proposal. Current payers keep today's prices and entitlements (src/lib/billing/prices.ts stays the truth).

import { netUsdAfterFee } from "./economics";

export type ProposedPlan = {
  code: string;
  /** Monthly price in US dollars. */
  monthlyUsd: number;
  /** Annual price in US dollars: ten times monthly (two months free). */
  annualUsd: number;
  /** AI credit per month, in US dollars. */
  creditUsd: number;
  accounts: number;
  /** Team seats; null where seats are not part of the plan. */
  seats: number | null;
  /** Infrastructure cost per month in the worst case, in US dollars (same assumption names as economics.ts). */
  infraUsd: number;
  /** Who can buy it. */
  audience: "existing-unchanged" | "new-buyers-only" | "new-tier";
};

export const PROPOSED_PLANS: ProposedPlan[] = [
  { code: "BASIC", monthlyUsd: 9, annualUsd: 90, creditUsd: 4, accounts: 2, seats: null, infraUsd: 0.25, audience: "existing-unchanged" },
  { code: "PRO", monthlyUsd: 19, annualUsd: 190, creditUsd: 10, accounts: 5, seats: null, infraUsd: 0.5, audience: "existing-unchanged" },
  { code: "MAX", monthlyUsd: 39, annualUsd: 390, creditUsd: 25, accounts: 15, seats: null, infraUsd: 0.5, audience: "existing-unchanged" },
  { code: "AGENCY_S", monthlyUsd: 99, annualUsd: 990, creditUsd: 45, accounts: 40, seats: 10, infraUsd: 1, audience: "new-tier" },
  { code: "AGENCY_M", monthlyUsd: 249, annualUsd: 2490, creditUsd: 110, accounts: 100, seats: 25, infraUsd: 1, audience: "new-tier" },
  { code: "AGENCY_L", monthlyUsd: 599, annualUsd: 5990, creditUsd: 270, accounts: 300, seats: 60, infraUsd: 1, audience: "new-tier" },
];

/** Optional variants of Max for NEW buyers only (current Max payers are not moved). */
export const PROPOSED_MAX_VARIANTS: ProposedPlan[] = [
  { code: "MAX_NEW_A", monthlyUsd: 39, annualUsd: 390, creditUsd: 20, accounts: 15, seats: null, infraUsd: 0.5, audience: "new-buyers-only" },
  { code: "MAX_NEW_B", monthlyUsd: 49, annualUsd: 490, creditUsd: 25, accounts: 15, seats: null, infraUsd: 0.5, audience: "new-buyers-only" },
];

/** Top-up packs: keep 5 / 10 / 25, add 50 and 100. */
export const PROPOSED_PACKS_USD = [5, 10, 25, 50, 100];

export const PROPOSED_ADDONS = {
  extra5AccountsUsdPerMonth: 9,
  extra5SeatsUsdPerMonth: 5,
  videoPack20Usd: 4.99,
};

/** MCP stays as it is: $10 a month, $110 a year ($100 would match "two months free"). */
export const PROPOSED_MCP = { monthlyUsd: 10, annualUsd: 110 };

/** Worst-case cost share: credit plus infra over the net price after the payment fee (same formula as aiPlanCostShare in economics.ts). */
export function proposedCostShare(p: ProposedPlan): number {
  return (p.creditUsd + p.infraUsd) / netUsdAfterFee(p.monthlyUsd);
}

/** The same for the annual price, spread over twelve months of full credit use. */
export function proposedAnnualCostShare(p: ProposedPlan): number {
  return ((p.creditUsd + p.infraUsd) * 12) / netUsdAfterFee(p.annualUsd);
}
