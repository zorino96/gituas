# TikTok readiness - PLAN

Legend: tier = difficulty; model = haiku | sonnet | sonnet-high. BLOCKER = needs owner decision or external action.

| id | status | tier | model | deps | phase |
|----|--------|------|-------|------|-------|
| TT-1 | todo | easy | haiku | - | 1 |
| TT-2 | todo | hard | sonnet-high | TT-1 | 1 |
| TT-3 | todo | medium | sonnet | TT-2 | 2 |
| TT-4 | todo | medium | sonnet | TT-2 | 2 |
| TT-5 | todo | hard | sonnet-high | - | 2 |
| TT-6 | todo | medium | sonnet | - | 2 |
| TT-7 | todo | easy | haiku | - | 2 |
| TT-8 | todo | hard | sonnet-high | TT-2 | 3 |
| TT-9 | todo | easy | haiku | TT-2..TT-8 | 4 |
| TT-B1 | BLOCKER | owner | owner | - | 0 |
| TT-B2 | BLOCKER | owner | owner | TT-8 | 5 |
| TT-B3 | BLOCKER | owner/orchestrator | owner | TT-2..TT-8 | 5 |
| TT-B4 | BLOCKER | owner | owner | TT-B3 | 6 |

Phases: 0 immediate owner step; 1 stop the error; 2 parallel hardening (TT-3..TT-7 are independent); 3 production pinning; 4 final check; 5 deploy and portal; 6 go-live switch.

---
## TASK BRIEFS

### TT-1 Shared "TikTok connect is soon" helper + i18n words (haiku)
Goal: add i18n codes tiktok_soon, session_mismatch, oauth_failed, scope_not_authorized to connectErrors in ckb/ar/en (plain sentence: TikTok connecting is coming soon / try again / permission not granted) and ensure connectErrorNotice maps them.
Files: src/lib/i18n/{ckb,ar,en}.ts and the connectErrorNotice helper.
Acceptance: test that connectErrorNotice returns a non-generic sentence for each new code in 3 languages; tsc and vitest pass.
Must not change: existing codes (access_denied, state_expired, token_exchange_failed, provider_mismatch, account_limit, not_allowed).

### TT-2 Server guard in start route (sonnet-high)
Goal: in /api/oauth/[provider]/start, after tenant resolution, if provider is TIKTOK and isSoon('tiktok_connect', process.env, await loadSoonFacts(tenantId)) redirect to returnTo with error=tiktok_soon and never call buildAuthorizeUrl. Also replace raw Error message in the start route's error redirect with an opaque code (oauth_failed).
Files: src/app/api/oauth/[provider]/start/route.ts, coming-soon.ts, coming-soon-facts.ts (read), new test.
Acceptance: unit tests: sandbox on + tenant not in list -> redirect with tiktok_soon, buildAuthorizeUrl not called; allowed tenant gets authorize URL; TIKTOK_SANDBOX unset -> authorize URL; other providers unaffected. tsc + vitest.
Must not change: sandbox tenants in TIKTOK_SANDBOX_TENANTS still connect; TIKTOK_ADS guard; existing connected accounts.

### TT-3 Hide/disable TikTok buttons when soon (sonnet)
Goal: Settings, chat ConnectCard, MCP-OAuth ConnectStep and /mcp-link/connect hub compute soon server-side (isSoon('tiktok_connect') with loadSoonFacts(tenantId)), pass a tiktokSoon prop, and render a disabled "Coming soon" chip using SOON_TEXT.tiktok_connect in the user's language instead of the link. Also make hubConnect / continueConnectAction return a soon result for tiktok.
Files: src/app/app/settings/{page,settings-client}.tsx, src/app/app/assistant/chat-connect.tsx, src/app/mcp-oauth/authorize/connect-step.tsx, src/app/mcp-link/connect/{page,connect-button,actions}.tsx.
Acceptance: tests (or render checks) show chip in ckb/ar/en when soon, link when not; hub action test returns not-ok when soon. tsc + vitest.
Must not change: FB/IG/YouTube/WhatsApp buttons; buttons for sandbox tenants and when TIKTOK_SANDBOX unset.

### TT-4 Show connect errors on hub and consent step (sonnet)
Goal: render the connectErrorNotice sentence on /mcp-link/connect and mcp-oauth connect-step; in callback map TikTok provider error codes whitelist (access_denied, invalid_scope, user_cancelled) to opaque codes; unknown TikTok errors while TIKTOK_SANDBOX=1 map to tiktok_soon.
Files: src/app/api/oauth/[provider]/callback/route.ts, src/app/mcp-link/connect/page.tsx, connect-step.tsx.
Acceptance: callback mapping test; hub page renders sentence. 
Must not change: opaque-code rule (no provider bodies in URL); redirect-to-start-origin logic.

### TT-5 Refresh uses the key that issued the token (sonnet-high)
Goal: refreshTikTokToken must use the sandbox key for sandbox-issued credentials. Record app marker at connect (completeOAuth, in credential metadata/scopes) and choose key by marker; fallback for unmarked: try production key, on invalid_client / invalid refresh token retry once with sandbox key if set.
Files: src/lib/publishers/tiktok.ts, src/lib/oauth/registry.ts, src/lib/oauth/flow.ts.
Acceptance: vitest with mocked fetch for marker=sandbox, marker=production, unmarked both orders; secrets never logged; no schema change unless owner runs db push (prefer existing JSON/scopes field).
Must not change: refresh-token rotation write-back; a failed refresh never deletes the credential.

### TT-6 Translate and complete TikTok publish errors (sonnet)
Goal: move explainInitError strings to i18n (ckb/ar/en); add codes rate_limit_exceeded, spam_risk_text, invalid_param, invalid_publish_id and fail_reason map (video_pull_failed, file_format_check_failed, duration_check_failed, frame_rate_check_failed, picture_size_check_failed, publish_cancelled); route queryCreatorInfo errors (access_token_invalid, scope_not_authorized -> reconnect message; rate_limit_exceeded -> try later) through the map; never show JSON blobs; extend friendlyError.
Files: src/lib/publishers/tiktok.ts, src/app/app/format.ts, src/app/mcp-link/tiktok/tiktok-client.tsx, i18n dicts.
Acceptance: vitest: each code -> non-JSON sentence in 3 languages; unknown code still shows the code.
Must not change: privacy/comment/duet/stitch never defaulted; creator_info fresh before every post.

### TT-7 Stale host comments and fallback (haiku)
Goal: publish-core.ts line 25 fallback -> SHOP_ORIGIN from src/lib/hosts.ts; update stale gituas.vercel.app comments in tiktok.ts:13 and src/app/m/[...key]/route.ts:8 (after TT-8, TikTok media origin is pinned separately).
Acceptance: vitest + tsc.
Must not change: OAuth callback host handling; merchant/ whitelist and path rejection in /m.

### TT-8 Pin TikTok redirect base and media origin (sonnet-high)
Goal: redirectUriFor() for TIKTOK (and TIKTOK_ADS only if confirmed registered on vercel.app) uses TIKTOK_REDIRECT_BASE when set, else NEXT_PUBLIC_APP_URL; authorize and exchange keep using the same function. TikTok media URL in publish-core uses TIKTOK_MEDIA_ORIGIN when set, else APP_ORIGIN. Add a forwarder spec doc docs/tiktok-ready-plan/FORWARDER.md (vercel.json: 307 redirects /api/oauth/:path* -> gituas.com; rewrites /m/:path*, /api/meta/webhooks, /api/meta/data-deletion; keep TikTok verification static files; no crons; disable Git auto-deploy). Do NOT deploy it.
Acceptance: vitest for redirectUriFor with and without TIKTOK_REDIRECT_BASE (authorize == exchange); media origin test.
Must not change: NEXT_PUBLIC_APP_URL; default behaviour when new env unset; hawalnoos return-to-origin logic.

### TT-9 Full verification (haiku)
Goal: run npx vitest run and npx tsc --noEmit -p .; report failures only; no edits.

---
## BLOCKERS (owner / external)

- TT-B1 (immediate, no code): decide on friend access. Option a: add the friend as Target User in the TikTok SANDBOX app (developers.tiktok.com, max 10). Option b: set TIKTOK_SANDBOX_TENANTS on Railway to the owner workspace id(s) so only they use the sandbox. Owner decision + env change.
- TT-B2 (TikTok portal): confirm on the PRODUCTION app that https://gituas.com/api/oauth/tiktok/callback is registered and https://gituas.com/ verified under URL properties; also confirm the SANDBOX app lists https://gituas.com/ (else url_ownership_unverified). Do not change the production app's registered redirect/prefix while the revision is in review. Decide whether TIKTOK_ADS app is on vercel.app.
- TT-B3 (Vercel deploy, orchestrator + owner OK): deploy the forwarder project to gituas.vercel.app (replaces the old app there; stops its crons), verify with curl (callback 307 to gituas.com keeping query; /m file 200/206 with bytes). Then orchestrator deploys the code via `railway up` and sets TIKTOK_REDIRECT_BASE=https://gituas.vercel.app and TIKTOK_MEDIA_ORIGIN=https://gituas.vercel.app on Railway. Order matters: forwarder before TIKTOK_SANDBOX=0.
- TT-B4 (go-live): after forwarder verified, set TIKTOK_SANDBOX=0 (or unset) and redeploy; test with a real non-tester TikTok account (connect, then SELF_ONLY post; unaudited apps are limited to private posts). Sandbox-issued credentials must be reconnected. Once TikTok approves the gituas.com revision, remove TIKTOK_REDIRECT_BASE / TIKTOK_MEDIA_ORIGIN.
- Standing: human test post as the sandbox target user before inviting others; review demos remain human-recorded. Do not delete the Vercel project while TikTok still points at it. Meta/Google/GitHub callbacks on vercel.app need an owner check before the old app is removed; Auth.js callbacks must not be forwarded.
