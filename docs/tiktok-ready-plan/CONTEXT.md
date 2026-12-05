# TikTok readiness - CONTEXT

## Goal
A TikTok user who is not a sandbox tester must never see a raw sandbox / developer-mode error. Connecting and posting TikTok must work for every user as far as TikTok's approvals allow. Anything still waiting on TikTok shows the Gituas coming-soon wording in the user's language (ckb / ar / en).

## Root cause (friend's error)
Railway web has TIKTOK_SANDBOX=1, so every new TikTok connect uses the SANDBOX app key. Only listed target users can authorize there; everyone else sees TikTok's own sandbox/developer-mode page on tiktok.com. Only the MCP tool get_connect_link is gated; the start route, Settings button, chat ConnectCard, MCP-OAuth ConnectStep and the /mcp-link/connect hub are not.
Turning TIKTOK_SANDBOX off alone is NOT enough: the approved production TikTok app only has https://gituas.vercel.app/api/oauth/tiktok/callback registered, while redirectUriFor() builds https://gituas.com/... from NEXT_PUBLIC_APP_URL.

## Stack
Next.js (App Router) + TypeScript, Prisma (Supabase Postgres), Auth.js, vitest. Hosted on Railway (web service); gituas.com (shop) and hawalnoos.com (newsroom). Old host gituas.vercel.app still live (old Vercel project `gituas`, dead DB).

## Folder map (TikTok code)
- src/lib/oauth/registry.ts (145-150: key choice by TIKTOK_SANDBOX), src/lib/oauth/flow.ts (redirectUriFor 16-18, buildAuthorizeUrl, completeOAuth, exchange ~278)
- src/app/api/oauth/[provider]/start/route.ts, callback/route.ts
- src/lib/platform/coming-soon.ts (isSoon, SOON_TEXT.tiktok_connect), coming-soon-facts.ts
- src/lib/mcp/tools/links.ts (80-84 gate), src/app/mcp-link/connect/{page,actions,connect-button}.tsx, src/app/mcp-link/tiktok/{page,actions,tiktok-client}.tsx
- src/app/app/settings/{page,settings-client}.tsx, src/app/app/assistant/chat-connect.tsx, src/app/mcp-oauth/authorize/connect-step.tsx
- src/lib/publishers/tiktok.ts (refresh 48-100, queryCreatorInfo ~138, explainInitError 232-255, publish 258-391)
- src/lib/merchant/publish-core.ts (APP_ORIGIN line 25, mediaUrl line 231), src/app/m/[...key]/route.ts, src/lib/hosts.ts
- src/app/app/format.ts (friendlyError 53-60)
- i18n: src/lib/i18n/{ckb,ar,en}.ts (connectErrors ~en.ts:972), src/lib/i18n/tiktok-ads-words.ts, mcp-words.*.ts

## Env NAMES (never values)
TIKTOK_SANDBOX, TIKTOK_SANDBOX_CLIENT_KEY, TIKTOK_SANDBOX_CLIENT_SECRET, TIKTOK_SANDBOX_TENANTS (not set on Railway), TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, NEXT_PUBLIC_APP_URL (=https://gituas.com), TIKTOK_ADS_CREATE, new (planned): TIKTOK_REDIRECT_BASE, TIKTOK_MEDIA_ORIGIN.

## Conventions
- i18n: every user-visible string in all three dictionaries ckb, ar, en (src/lib/i18n). Sorani is the primary language.
- Errors in URLs are opaque codes only; never provider bodies or raw Error messages.
- Tests: `npx vitest run` (single: `npx vitest run <path>`). Typecheck: `npx tsc --noEmit -p .`
- Commits: one per task, message starts with the task id (e.g. `TT-A1: ...`), ending with `Co-Authored-By: Claude ...` line.
- Deploy: orchestrator only, via Railway (`railway up`). Task agents never deploy, never change Railway/Vercel/TikTok portal settings.
- Never read or print secrets. Never post to production accounts from automation (review videos are human-recorded).
