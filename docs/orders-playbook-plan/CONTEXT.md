# Context: Telegram order buttons (F1) and Shop playbook (F2)

Read this, then only your own task brief in PLAN.md. Line numbers are from commit 03983628 and may drift.

## Stack
Next.js 16.5.1 (App Router, server actions), React 19, Prisma 7 with Supabase Postgres, zod 4, vitest, eslint.
Hosted on Railway. A Cloudflare Worker (`cloudflare/clock/worker.js`) calls the cron routes with `Authorization: Bearer CRON_SECRET`.
`AGENTS.md`: this Next.js differs from training data. Read the guide in `node_modules/next/dist/docs/` before writing Next code.

## Folder map
| Area | Where |
|---|---|
| Telegram webhook | `src/app/api/webhooks/telegram/[botId]/route.ts` (owner gate near :206, buyer callbacks :217-236) |
| Telegram library | `src/lib/telegram/`: `owner-gate.ts`, `owner-alerts.ts`, `owner-alerts-hooks.ts`, `owner-alerts-text.ts`, `owner-flag.ts`, `send.ts`, `api.ts`, `api-more.ts` (`editText` :381), `parse.ts` (`parseCallback` :158) |
| Orders | `src/lib/orders/auto.ts` (`openOrder` :84), `notice.ts` (`noticeOrderStatusChange` :165); app `src/app/app/orders/actions.ts` (`setOrderStatusAction` :121) |
| Stock | `ProductVariant.inStock` only. App button `src/app/app/products/products-client.tsx:35,310` calls `saveProductAction` in `src/app/app/automation/actions.ts:195` |
| Buyer reply AI | `src/lib/shop/smart.ts` (prompt :172-231, guard :99-168), `smart-glue.ts` (`smartTry` :135), `pipeline.ts`, `forget.ts` |
| AI calls and cost | `src/lib/ai/provider.ts` (`completeJson`, `writesSorani`), `meter.ts`, `for-store.ts` (`aiForTenant`) |
| Plans | `src/lib/shop/plans.ts`, `tenant-plans.ts` (`workspacePlan` :15) |
| Crons | `src/app/api/cron/coach/route.ts` (called every minute), `billing/route.ts` (daily) |
| Chat tools | `src/lib/chat/tools/` (`index.ts` `ALL_TOOLS`), filter `src/lib/chat/registry.ts` `toolsFor` |
| MCP | `src/lib/mcp/tools/`, `src/lib/mcp/server.ts` (`offered()` :88). `tools/telegram.ts` is the pattern for a flag-gated list |
| Tests | `tests/telegram/`, `tests/orders/`, `tests/shop/`, `tests/tools/`, `tests/golden/` |

## Conventions
- Flags are env vars equal to `"1"`, read at call time. Off means no database call, no network call, same output as before.
- Owner-side features never throw. Hot paths use one line: `if (process.env.X === "1" ...) void import(...)`. `tests/telegram/owner-hooks-flag-off.test.ts` scans source for this shape.
- i18n: languages `ckb`, `ar`, `en`; `ckb` and `ar` are RTL. Telegram alert words live in `src/lib/telegram/owner-alerts-text.ts`. Wrap Latin bits with `ltrIso` and other people's text with `userIso`. Never write backslash-u escapes or invisible characters into source; build them with `String.fromCodePoint`.
- Plain text on Telegram (no `parse_mode`). `callback_data` is at most 64 bytes.
- Tests: vitest with mocked `@/lib/db` and network modules. `npx vitest run <file>`, `npx tsc --noEmit`, `npx eslint <files>`.
- Database: additive only, as an idempotent SQL file in `scripts/` (pattern `scripts/apply-telegram-3.sql`, `apply-partners-3.sql`) with a matching Prisma model and a test like `tests/telegram/schema-additive-3.test.ts`. Implementers never run it.
- Deploy only with `npm run ship`. It refuses when production lacks a table or column that `prisma/schema.prisma` expects. Never `railway up` by hand.
- One commit per task, `git add` only the files the task owns. Footer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (repo convention; if your session gives a different attribution line, follow your session).
- A changed reply prompt or fixed chat fault gets a golden case in `tests/golden/cases.ts`.

## Facts that shape the design
- `OrderStatus`: NEW, CONFIRMED, SENT, DELIVERED, RETURNED, CANCELLED. No "completed" or "needs review" value.
- A real change into CONFIRMED, SENT or DELIVERED can message the buyer (WhatsApp template or Telegram notice) when the shop switched notices on. The app dropdown does this.
- `collectingOrder` requires status NEW (`pipeline.ts:607-650`), so accepting early stops the bot asking for phone and address. The app dropdown does the same.
- `Order.productId` is nullable, `variantLabel` is text and at open time is the first in-stock size (`auto.ts:55-75`). Variant ids change on every product save.
- The owner is recognised only by `store.tgOwnerChatId === chatId`. No user id is stored, so Telegram actions act for the tenant and store without a session.
- The webhook already subscribes to `callback_query`; no re-registration.
- `checkReply` rejects any number or link not in the facts or the owner's words. The playbook must never feed `allowedNumbers` or `allowedWords`.
- `mcpTools` (`mcp/tools/index.ts`) feeds the public catalog, tool counts and pinned surface test. Flag-gated tools go in a separate list added in `server.ts`.
- ChatGPT sees new MCP tools only after the person refreshes; the dashboard card is the way that always works.

## Must not change
- With the new flags unset: alerts, webhook behaviour for existing updates, reply prompts, cron responses, chat tool list and MCP list are as today.
- `sendTgMessage`, buyer quick replies and buyer callback handling.
- The price and number guard (`checkReply`, `allowedNumbers`, `allowedWords`) and `buildSystem`.
- Growth coach and AI audience behaviour (reuse `scrub()` only).
- `set_order_status` and saving a product from the editor behave as now.
- No destructive SQL. No new dependency. No Cloudflare Worker change.

## Out of scope, noticed
`set_order_status` says it does not message the buyer (`src/lib/chat/tools/writes-new.ts:237-245`) but calls `setOrderStatusAction`, which can send the notice.
