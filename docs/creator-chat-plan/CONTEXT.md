# CONTEXT: Gituas creator chat

Shared facts for every task in PLAN.md. Read this first, then only your task brief.

## Stack
- Next.js 16 App Router, React, TypeScript. Prisma 7 on Supabase Postgres (generated client in src/generated/prisma).
- Hosting: Railway. Deploy is `railway up`. NEVER Vercel (ignore vercel:* skills).
- Domains: gituas.com (shop), hawalnoos.com (newsroom). Newsroom is a separate shell and is out of scope.
- AI: src/lib/ai (chat.ts targets, provider.ts order/cooling, models.ts, meter.ts). Chat loop: src/lib/chat (loop.ts, turn.ts, budget.ts, tools/).

## Folder map
- src/app/app/ : classic pages (comments, messages, orders, whatsapp, publish, video, studio, products, automation, autopilot, boost, insights, settings, billing, setup). nav.tsx (menus), frame.tsx (AppFrame picks ChatFrame for /app/assistant*), face.ts (opensOnChat, classicHref), page.tsx (Today).
- src/app/app/assistant/ : chat UI (chat-shell.tsx ChatFrame + sidebar, chat-screen.tsx, chat-composer.tsx, chat-messages.tsx, chat-accounts.tsx, chat-connect.tsx, account-actions.ts, chat-files.ts, chat-stream.ts, chat-model.ts, assistant.css `ch-*`).
- src/app/app/whatsapp/ : whatsapp-client.tsx, actions.ts, page.tsx (Embedded Signup + token connect, templates, inbox).
- src/app/api/oauth/[provider]/{start,callback}/route.ts ; src/lib/oauth/{flow.ts,account-limit.ts}.
- src/app/api/app/upload/route.ts : upload whitelist and per-path rules.
- src/lib/chat/ : enabled.ts (flags), system.ts, tools/ (reads*, writes*), types.ts, store.ts, verify/.
- src/lib/shop/plans.ts (SHOP_LIMITS), src/lib/billing/economics.ts, src/lib/ai/vision.ts.
- src/lib/i18n/{en,ckb,ar}.ts plus per-area files. prisma/schema.prisma. tests/{chat,i18n,lint,billing,cards}.
- Out of scope, do not touch: src/app/newsroom/*, src/proxy.ts host rules, /api/webhooks/*, legal pages content.

## Shared components and classes
- ChatFrame / AppFrame, AccountsView (chat-accounts.tsx), ConnectCard (chat-connect.tsx), chat-accounts connectHref(), account-switcher, lang-switch, setLangAction (src/app/app/lang-actions.ts).
- CSS: `gm-*` (app.css, classic), `ch-*` (assistant.css, chat).
- Helpers: words(ku, ar, en), useT(), dict(lang).chat, wrapForModel/untrusted, recordSpend, chooseTier.

## Conventions
- i18n: every new string exists in ckb (Sorani, RTL, default), ar (RTL), en. Parity tests in tests/i18n must pass. No hard-coded UI strings. Check RTL and phone width.
- Role gate: chat is for roles with can(role,'configure'); other roles keep classic pages.
- Chat must never touch payments, passwords, keys or deletion (system.ts). Billing stays a page; chat gives a link.
- Never echo provider error bodies. Never print or commit secrets. Customer text never goes to free models.
- Schema changes additive and nullable only. Agent may not run db push; owner runs it.
- Keep URLs of existing pages and OAuth return paths unchanged.

## Feature flags (env)
- CHAT_ENABLED (default on, =0 off), NEWS_CHAT_ENABLED / NEWS_CHAT_TENANTS (desk), new CHAT_ONLY (A1, default off).
- New in Phase 2: OPENROUTER_API_KEY, OPENROUTER_ENABLED, OPENROUTER_MARGIN, OPENROUTER_DEFAULT_MODEL. Unset = behaviour identical to today.
- Existing: AI_ORDER, AI_OPUS_ENABLED, ROUTER_ENABLED (=0), MAX_PLAN_ENABLED.

## Tests and checks
- `npx vitest run` (or a path, e.g. `npx vitest run tests/chat`), `npx tsc --noEmit`. Run both before finishing a task. `npm run build` for UI or schema tasks.

## Commit rule
- One commit per task id. Message `A1: short summary`. End with the line:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- Never `git push`, never `railway up`. The owner pushes and deploys.
- Stage only files of your task. Do not amend earlier commits.
