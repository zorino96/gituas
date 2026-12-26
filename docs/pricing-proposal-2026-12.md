# Pricing proposal, December 2026 (UNPUBLISHED)

Status: PROPOSAL, NOT LIVE. Needs owner approval (decision 4 in docs/site-audit-2026-12-plan/PLAN.md). Nothing here changes any price,
credit, plan limit or charge. Current payers keep today's amounts. The data is in `src/lib/billing/proposal.ts` (imported by nothing but its test);
the margin test is `tests/billing/proposal-margins.test.ts`.

## Plans

| Plan | Monthly | Annual (10x) | AI credit / month | Accounts | Seats | Who |
|---|---|---|---|---|---|---|
| Basic | $9 | $90 | $4 | 2 | - | unchanged |
| Pro | $19 | $190 | $10 | 5 | - | unchanged |
| Max | $39 | $390 | $25 | 15 | - | unchanged for current payers |
| Max (option A) | $39 | $390 | $20 | 15 | - | NEW buyers only |
| Max (option B) | $49 | $490 | $25 | 15 | - | NEW buyers only |
| Agency S | $99 | $990 | $45 | 40 | 10 | new tier |
| Agency M | $249 | $2,490 | $110 | 100 | 25 | new tier |
| Agency L | $599 | $5,990 | $270 | 300 | 60 | new tier |
| Above L | custom | custom | custom | custom | custom | manual invoice |

Annual = ten times monthly (two months free). MCP stays $10 a month and $110 a year (a $100 year would match "two months free").

Packs: keep $5 / $10 / $25, add $50 and $100.
Add-ons: extra 5 accounts $9 a month, extra 5 seats $5 a month, 20-video pack $4.99.

## Margin math (worst case)

Formula (same as `aiPlanCostShare` in `economics.ts`): (credit + infra) / (price - payment fee). The fee is 3.5% of the price plus 600 IQD per payment (`paymentFeeIqdOf`; the 600 IQD counted at `iqdPerUsd`).
Infra assumptions: $0.25 without Opus, $0.50 with Opus, $1 for Agency. Basic uses $0.25; Pro, Max and the Max options use $0.50 (Opus infra, the safer side; it gives Pro 58.4%). Limit: 70% (`ASSUMPTIONS.maxAiPlanCostShare`).

| Plan | Cost share |
|---|---|
| Basic | 51.0% |
| Pro | 58.4% |
| Max | 68.4% |
| Max option A ($20 credit) | about 55% |
| Max option B ($49, $25 credit) | about 54% |
| Agency S | 48.3% |
| Agency M | 46.3% |
| Agency L | 46.9% |

Annual Max is thin: a full year of full credit use against $390 is about 81% cost share. Recommend skipping annual Max or giving it a lower credit.

## Open questions for the owner

1. Approve Agency S/M/L prices, credits, accounts and seats?
2. Annual at ten times monthly for all plans, or skip annual Max?
3. Add-on and pack prices ($50 and $100 packs, accounts, seats, video pack)?
4. Max for NEW buyers only: option A, option B, or leave as is?
5. Is AI Max sold while Opus is off?
6. Go-live dates and the flags `AGENCY_ENABLED` and `ANNUAL_ENABLED`.

## Touch list for a later implementation (D1)

- `src/lib/billing/prices.ts`: `AI_USD` and labels.
- `src/lib/shop/plans.ts`: the `AiPlan` union and the limit tables.
- `src/lib/ai/catalog.ts`: rank.
- `src/lib/boost/caps.ts`.
- Billing page (`src/app/app/billing/*`).
- `src/lib/site/chrome.ts`: plans in three languages (en, ku, ar).
- `src/lib/assistant/knowledge.ts`.
- Env flags `AGENCY_ENABLED` and `ANNUAL_ENABLED` gate the sale.
- Seat enforcement only on the new tiers.
- `src/lib/billing/invoices.ts` AI branch with day length (template: the MCP year, `mcpDaysOf`, `tests/billing/mcp-year.test.ts`).

After PR1 (one catalog config, `src/lib/billing/catalog.ts`) this list shrinks to the catalog plus the translated copy.
