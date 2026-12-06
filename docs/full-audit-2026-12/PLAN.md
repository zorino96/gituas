# Full audit 2026-12 - PLAN

Source: areas A (build/tests/security), B (runtime), C (database), D (integrations), E (language/UI).
Totals after dedupe: 39 findings = 1 critical, 1 high, 10 medium, 27 low.
Dropped as duplicates: C2 (= B1), C3 (= B2), D6 (= A6).
Tier "owner" = needs the owner, not an agent. Model: haiku / sonnet (high = high effort) / none.

## Findings table (by severity)

| id | sev | title | tier | model | files | phase |
|---|---|---|---|---|---|---|
| A1 | critical | next 16.4.0 has critical RCE advisories; build gated by SecurityFatalError (bundles A2, A3, A4, A8) | sonnet | sonnet | package.json, package-lock.json | 1 |
| A2 | high | MCP SDK 1.29.0 has 4 high advisories on public /mcp (bundled in A1 task) | sonnet | sonnet | package.json | 1 |
| A3 | medium | @vercel/blob unused, drags high vulns (bundled in A1) | sonnet | sonnet | package.json | 1 |
| A4 | medium | cross-spawn/hono/undici/ws/fast-uri, puppeteer-core bump (bundled in A1) | sonnet | sonnet | package.json, package-lock.json | 1 |
| A6 | medium | get_plan tests compare UTC dates to Baghdad dates, fail 21:00-24:00 UTC (also D6) | haiku | haiku | tests/mcp/reads.test.ts, tests/ads/tiktok-boost.test.ts, tests/ads/tiktok-create.test.ts | 1 |
| A7 | medium | frames.test.ts cold-import timeout flake | haiku | haiku | tests/newsroom/frames.test.ts, vitest.config.ts | 1 |
| B1 | medium | Newsroom idle 44-49 days, all desks autoMode OFF (also C2) | owner | none | - | BLOCKER |
| C1 | medium | Instagram tokens refresh only lazily; @hawalnoos expires in 4.8 days | sonnet | sonnet | src/lib/publishers/instagram.ts, src/lib/publishers/ig-upkeep.ts (new), src/app/api/cron/billing/route.ts | 2 |
| D1 | medium | TT-6 TikTok error translation is dead code in the publisher | sonnet | sonnet | src/lib/publishers/tiktok.ts, src/lib/publishers/tiktok-errors.ts, tests/publishers/tiktok-errors.test.ts | 2 |
| D2 | medium | TikTok publisher/refresh fetches have no timeout, unguarded r.json() | sonnet | sonnet | src/lib/publishers/tiktok.ts, src/lib/publishers/tiktok-token.ts, src/app/app/actions.ts | 3 |
| D3 | medium | MCP request_id does not cover the "may still have gone through" outcome | sonnet-high | sonnet (high) | src/lib/mcp/tools/writes.ts, src/lib/publishers/facebook.ts, tests/mcp/writes.test.ts | 2 |
| E1 | medium | Privacy/Terms/Data-deletion are English-only | owner | none | - | BLOCKER |
| A5 | low | zod 3.25.76 flagged; fix is a major jump to 4.x | owner | none | - | DEFERRED |
| A8 | low | `npm run lint` broken, no linter (bundled in A1) | haiku | sonnet | package.json | 1 |
| A9 | low | .claude/settings.local.json not in repo .gitignore | haiku | haiku | .gitignore | 1 |
| A10 | low | Wayl webhook accepts requests with no signature header | sonnet | sonnet | src/app/api/billing/wayl/route.ts, tests/billing | 2 |
| A11 | low | Cron secrets compared with !== (no constant-time) | haiku | haiku | src/lib/cron-auth.ts (new), src/app/api/cron/**/route.ts | 4 |
| B2 | low | IG "still processing" audited as app.publish_failed (also C3) | sonnet | sonnet | src/lib/merchant/publish-core.ts, src/lib/chat/health/shop.ts, src/lib/chat/health/news.ts, src/lib/chat/verify/shop.ts | 2 |
| B3 | low | Duplicate/stale schedulers: cron.yml and vercel.json crons | haiku | haiku | vercel.json, .github/workflows/cron.yml | 1 |
| B4 | low | /api/cron/scheduled slowest every-minute route | sonnet | sonnet | src/app/api/cron/scheduled/route.ts | 5 |
| B5 | low | hawalnoos sitemap has 1 URL, robots blocks /newsroom/guide | sonnet | sonnet | src/app/sitemap.ts, src/app/robots.ts | 2 |
| B6 | low | Failed sign-in logs full Auth.js stack trace | haiku | haiku | src/auth.ts | 2 |
| B7 | low | POST /mcp 400 has no logged cause | haiku | haiku | src/lib/mcp/server.ts, src/app/mcp/route.ts | 3 |
| C4 | low | Four gifted PRO shop plans lapse in 6d17h; empty duplicate stores | owner | none | - | BLOCKER |
| C5 | low | Three MCP + one AI invoice pending (abandoned checkouts) | none | none | - | NO ACTION |
| C6 | low | Test fixtures in prod: 10 tenants/stores "a shop"/"b shop" | owner | none | - | BLOCKER |
| C7 | low | Every IG webhook event stored even when store automation is off | sonnet | sonnet | src/lib/shop/engine.ts | 2 |
| C8 | low | OAuthState rows never purged | haiku | haiku | src/app/api/cron/billing/route.ts | 3 |
| C9 | low | AI daily-budget guard is dead code, AiUsage empty | sonnet | sonnet | src/lib/ai-budget.ts | 2 |
| C10 | low | TikTok credentials expired/never refreshed; TIKTOK_SANDBOX vs deployed commit | owner | none | - | BLOCKER |
| C11 | low | Dead October rows (26 RENDERED ads, 7 FAILED, 3 news videos, 1 IgPending UNKNOWN) | owner | none | - | BLOCKER |
| C12 | low | Webhook/AI/cron errors leave no DB trace | sonnet | sonnet | src/app/api/meta/webhooks/route.ts, src/app/api/webhooks/whatsapp/route.ts, src/lib/ops-log.ts (new) | 5 |
| D4 | low | MCP structured posts[] reports a processing IG post as ok:true | sonnet | sonnet | src/app/app/assistant/run-shop-tool.ts, src/lib/mcp/tools/writes.ts, tests/mcp/writes.test.ts | 3 |
| D5 | low | Idempotent replay truncated at 600 chars, broken JSON | haiku | haiku | src/lib/mcp/tools/writes.ts, tests/mcp/writes.test.ts | 4 |
| D7 | low | YouTube "private until public" gate only in MCP path | owner | none | - | BLOCKER |
| E2 | low | Root `<html>` hardcoded lang="en" | sonnet | sonnet | src/app/layout.tsx, src/app/(site)/_components/site-frame.tsx, src/app/offline/page.tsx | 2 |
| E3 | low | Language cookie lost on gituas.com to hawalnoos.com redirect | sonnet | sonnet | src/lib/i18n/index.ts, src/proxy.ts | 2 |
| E4 | low | Leftover physical left/right CSS spots | haiku | haiku | src/app/(legal)/prose.tsx, src/app/(legal)/layout.tsx, src/app/globals.css | 3 |
| E5 | low | Operator login card and TikTok policy link labels English (accepted) | none | none | - | NO ACTION |

## Phases (tasks in a phase touch disjoint files)

- Phase 1: A1 (with A2, A3, A4, A8), A6, A7, A9, B3
- Phase 2: C1, D1, D3, A10, B2, B5, B6, C7, C9, E2, E3
- Phase 3: D2 (after D1), D4 (after D3), B7, C8 (after C1), E4
- Phase 4: A11 (after C8, touches all cron routes), D5 (after D4)
- Phase 5: B4 (after A11), C12 (after A11 and phase 2 webhooks work)

After each phase the orchestrator runs `npx tsc --noEmit` and `npx vitest run`, reviews diffs, then continues. Deploy once at the end (orchestrator-only), starting with a Railway build check for A1.

## BLOCKERS (owner-only)

- B1/C2: The newsroom has produced nothing for 44-49 days. All 6 desks have autoMode OFF, including the paid ENTERPRISE desk. Question: should the autopilot on the hawalnoos.com desk be switched to DRAFT or PUBLISH now (confirming FB and IG targets), or stay off on purpose? Also replace the 3 failing news sources?
- C1 follow-up: The @hawalnoos Instagram token expires in about 4.8 days. Question: after C1 deploys, if the token has not refreshed within 2 days, may we ask you to reconnect @hawalnoos in Settings (a lapsed token needs a full reconnect)?
- A1 deploy: Question: approve upgrading next to 16.4.6 or 16.5.0 (16.5.0 is the latest minor) and deploying with `railway up` to production? The build may fail on first run on Railway until the upgrade lands.
- A5: Question: schedule a separate zod 3 to 4 migration together with the MCP SDK 2.x line, or accept the risk (all public bodies are size-capped)? Deferred, no code now.
- C4: Four gifted PRO shops lapse on 2026-12-12. Question: extend the gifts, or let them fall back to FREE? Delete two of the three empty duplicate "Hawalnoos" stores (deletion, owner only)?
- C6: Question: may we delete the 10 test fixture tenants/stores ("a shop" x5 UNLIMITED, "b shop" x5 FREE) with a cascade script in gituas-private, after confirming none has a user or membership? Deletion, irreversible.
- C10: Question: which should TIKTOK_SANDBOX be on Railway (0 now) given commits TT-3/TT-4 gate the connect UI on =1 and are not deployed? Should TikTok credential upkeep be added once TikTok review passes? Also confirm in the TikTok business portal that the Ads app redirect is https://gituas.com/api/oauth/tiktok_ads/callback.
- C11: Question: may we delete or archive the dead October rows (26 RENDERED AdVideo, 7 FAILED AdVideo, 3 stuck NewsVideo) and check the Instagram account for a duplicate before closing the 1 IgPending UNKNOWN row? Deletion, owner only.
- D7: Question: should the YouTube "private while public is coming soon" gate apply platform-wide (Publish UI, scheduled, AI video) or be removed once Google confirms the quota mail?
- E1: Question: how should the privacy, terms and data-deletion pages be localized (keep English authoritative plus short ckb/ar summary, or full translations)? Legal text, and Meta/TikTok review relies on the English URLs.
- A10 external check (soft): confirm in the Wayl dashboard docs that every webhook carries x-wayl-signature-256 before the header becomes mandatory. If unsure, the task adds a rate limit instead.

---

# TASK BRIEFS

Every brief: commit once, message starts with the task id, `git add` only the listed files. Deploy is orchestrator-only.

## A1 - Dependencies: next, MCP SDK, unused blob, transitive fixes, lint script (bundles A2, A3, A4, A8) [sonnet, phase 1]
Goal: remove the critical/high advisories with non-major bumps only.
Steps: `npm uninstall @vercel/blob`; `npm install next@16.4.6`; `npm install @modelcontextprotocol/sdk@1.32.2 --save-exact`; `npm install puppeteer-core@25.19.0 --save-exact`; `npm audit fix` (never --force); in package.json delete the broken `lint` script (A8), or add eslint + eslint-config-next with a flat config only if trivial.
Files: package.json, package-lock.json (only).
Acceptance:
- `node -p 'require("./node_modules/next/package.json").version'` prints 16.4.5 or higher
- `npm audit --omit=dev` shows no next, no @modelcontextprotocol/sdk, no @vercel/*, 0 critical; only zod (A5) may remain as high
- `npx tsc --noEmit` 0 errors; `npx vitest run` green (tests/mcp passes); `npx next build` exits 0 on the first attempt with no SecurityFatalError
- POST /mcp without a token still 401 with www-authenticate (tests/mcp/security.test.ts)
Must-not-change: no source edits, no zod major bump, no `next upgrade --agent=security`, no next.config.ts edits unless the build demands it (then report to orchestrator).

## A6 - Fix date-zone flake in get_plan tests (also D6) [haiku, phase 1]
Goal: tests pass at any hour.
Files: tests/mcp/reads.test.ts (import baghdadDay from "@/lib/ai/slots"; line 238 `paid_until: baghdadDay(future.getTime())`; lines 250-251 `baghdadDay(past.getTime())`), plus tests/ads/tiktok-boost.test.ts and tests/ads/tiktok-create.test.ts only if they compare Baghdad output to UTC slices.
Acceptance: the test passes under `vi.setSystemTime(new Date("2026-12-06T22:30:00Z"))`; `npx vitest run tests/mcp/reads.test.ts tests/ads` green.
Must-not-change: src/lib/mcp/limits.ts, src/lib/ai/slots.ts.

## A7 - Stabilize tests/newsroom/frames.test.ts [haiku, phase 1]
Goal: no cold-import timeout.
Files: tests/newsroom/frames.test.ts (add `vi.setConfig({ testTimeout: 30_000 })` at top, optionally pre-import in beforeAll), vitest.config.ts (leave alone unless needed).
Acceptance: `npx vitest run tests/newsroom/frames.test.ts` passes 5 times in a row (20 tests); full run green twice.
Must-not-change: test assertions.

## A9 - Ignore .claude/settings.local.json in the repo [haiku, phase 1]
Files: .gitignore (append `.claude/settings.local.json`).
Acceptance: `git check-ignore -v .claude/settings.local.json` names the repo .gitignore. Must-not-change: other ignore lines.

## B3 - Retire stale Vercel crons, document the single scheduler [haiku, phase 1]
Files: vercel.json (remove the `crons` block, keep forwarder/rewrites config intact), .github/workflows/cron.yml (add a comment: backup heartbeat; Cloudflare clock is primary; keep the workflow).
Acceptance: `grep -n crons vercel.json` empty; JSON still valid; vercel.json rewrites/redirects unchanged.
Must-not-change: cloudflare/clock/worker.js, railway.json.

## C1 - Daily Instagram token upkeep [sonnet, phase 2]
Goal: META_INSTAGRAM tokens refresh before expiry without needing a post.
Files: src/lib/publishers/instagram.ts (export the refresh helper if needed; keep lazyRefresh behavior), new src/lib/publishers/ig-upkeep.ts modelled on youtube-upkeep.ts, src/app/api/cron/billing/route.ts (call it next to youtubeUpkeep, add `igRefreshed` to the JSON).
Logic: for each META_INSTAGRAM OAuthCredential with expiresAt < now+14d and not yet expired, refresh via the existing helper; on failure write one AuditLog row (action `integrations.refresh_failed`, no token in metadata); never throw out of the cron.
Acceptance: unit test with mocked fetch/db: refreshed row gets new expiresAt; failure writes audit and does not throw; tsc and tests/cron green.
Must-not-change: no token values logged; Facebook credentials untouched; C8 will later edit the same billing route (phase 3).

## D1 - Wire TikTok error translation into the publisher [sonnet, phase 2]
Goal: users see Sorani/Arabic/English sentences, never raw JSON or hard-coded English.
Files: src/lib/publishers/tiktok.ts (use tiktokTagged(code, status) from explainInitError, the creator_info and status/fetch error branches using `j?.error?.code`, and the photo init branch), src/lib/publishers/tiktok-errors.ts if needed, tests/publishers/tiktok-errors.test.ts (add publisher-level tests with mocked TikTok JSON).
Acceptance: grep shows tiktokTagged used in tiktok.ts; mocked init error `unaudited_client_can_only_post_to_private_accounts` gives the Sorani sentence via friendlyError(..., ckb); `npx vitest run tests/publishers tests/mcp` green.
Must-not-change: success paths, request bodies, privacy-level behavior, i18n key set parity (add keys in all three languages if new ones are needed). Timeouts are D2 (phase 3), do not add them here.

## D3 - Make "may still have gone through" safe for retries [sonnet high, phase 2]
Goal: a retry with the same request_id after a timeout/abort never re-posts.
Files: src/lib/mcp/tools/writes.ts, src/lib/publishers/facebook.ts, tests/mcp/writes.test.ts.
Logic: audit rows of an in-doubt call carry reason "unknown" plus the rid hash; `earlierResult` (within the 10-minute window) answers "the first attempt may have gone through; check the platform" and does not run chat.execute again; keep the slots taken. A Facebook video fetch abort (VIDEO_TIMEOUT_MS 50s equals WRITE_BUDGET_MS) must surface as an unknown outcome, not a plain failure (also lower VIDEO_TIMEOUT_MS below the MCP budget if safe). Same for the YouTube unknown path.
Acceptance: new tests: timeout then same request_id retry does not call chat.execute; Facebook AbortError reported as in-doubt with slots kept; existing test "a failed call is not remembered: the retry runs" still passes for ordinary failures; `npx vitest run tests/mcp` green.
Must-not-change: scope/role/fence checks, inFlight dedupe, idempotency key format (sha256 tenant:tool:id), tool list. D4 and D5 edit writes.ts later; keep the change focused.

## A10 - Wayl webhook signature [sonnet, phase 2]
Files: src/app/api/billing/wayl/route.ts, a test under tests/billing.
Logic: if the Wayl docs say every webhook is signed, change to `if (!sig || !signatureValid(...)) return 401`. Since that is unverified, implement the safe variant: keep unsigned requests accepted but rate limit them per IP and per invoice (reuse the takeDaily-style helper) before confirmInvoice; bad signature stays 401. Mention in the commit that the owner can flip to mandatory once Wayl docs are confirmed.
Acceptance: tests: no header goes through the limited path; bad signature 401; good signature calls confirmInvoice; amount/idempotency logic untouched.
Must-not-change: confirmInvoice, checkoutPrice, invoice claim transaction.

## B2 - Pending Instagram is not a failed post (also C3) [sonnet, phase 2]
Files: src/lib/merchant/publish-core.ts (audit action `app.publish_pending` when r.pending), src/lib/chat/health/shop.ts, src/lib/chat/health/news.ts, src/lib/chat/verify/shop.ts (finders still exclude pending; count only real failures; also treat the new action correctly), plus a vitest for the pending path.
Acceptance: publishForWorkspace with an IG pending result writes no app.publish_failed row; health counts unchanged for real failures; tsc and tests/publish, tests/chat green.
Must-not-change: the returned `{ok:false,pending:true,error}` shape (callers and D4 depend on it); IgPending parking logic.

## B5 - hawalnoos sitemap and robots [sonnet, phase 2]
Files: src/app/sitemap.ts, src/app/robots.ts.
Goal: host-aware: hawalnoos.com sitemap lists /, /welcome, /newsroom/guide, /privacy, /terms; robots for that host allows /newsroom/guide while keeping other /newsroom/ paths disallowed. gituas.com output unchanged (33 URLs).
Acceptance: unit test (or snapshot) for both hosts; gituas sitemap still 33 entries.
Must-not-change: gituas.com robots/sitemap content.

## B6 - Quiet failed-login logging [haiku, phase 2]
Files: src/auth.ts. Add an Auth.js `logger.error` that prints one short line for CredentialsSignin (no stack) and delegates other errors normally.
Acceptance: tsc ok; a wrong-password attempt logs one line (unit test of the logger function). Must-not-change: authorize logic, session/callback config.

## C7 - Do not persist events for stores with automation off [sonnet, phase 2]
Files: src/lib/shop/engine.ts (+ test).
Goal: inbound webhook events with outcome `store_off` are not stored as ConversationMessage rows (or are stored without growth: skip insert), without losing the pause/echo handling for WhatsApp coexistence.
Acceptance: test: store with automationEnabled=false creates no ConversationMessage; stores with automation on unchanged; tests/shop green.
Must-not-change: webhook signature handling, idempotent insert for active stores, FLAGGED/no_product flow.

## C9 - Remove the dead AI budget guard [sonnet, phase 2]
Files: delete src/lib/ai-budget.ts (only if grep confirms no import in src/tests; remove its test if any). Leave the AiUsage model and Tenant.aiDailyCap in prisma (no db push); note in the commit that metering is the Usage table.
Acceptance: tsc and vitest green. Must-not-change: prisma/schema.prisma, Usage-based metering.

## E2 - Set lang/dir on the root html element [sonnet, phase 2]
Files: src/app/layout.tsx, src/app/(site)/_components/site-frame.tsx, src/app/offline/page.tsx.
Goal: `<html lang dir>` follows the language (en ltr, ckb rtl, ar rtl) from the cookie/path; keep the inner wrappers.
Acceptance: `/ku` renders lang=ckb dir=rtl, `/ar` lang=ar dir=rtl, `/en` lang=en; build without hydration warnings; vitest green.
Must-not-change: dictionaries, routing, caching behavior of the site pages (do not force the whole tree dynamic if it is static today; report if unavoidable).

## E3 - Keep language across gituas.com to hawalnoos.com redirect [sonnet, phase 2]
Files: src/lib/i18n/index.ts, src/proxy.ts.
Goal: the cross-host redirect for /newsroom/guide carries `?lang=` that sets the cookie on the target host (validated against en/ckb/ar only), then strips it.
Acceptance: `curl -L -H 'Cookie: gm_lang=ar' https://gituas.com/newsroom/guide` (test via unit tests of the proxy function) lands with the Arabic cookie set; unknown lang values ignored (no open redirect, no reflected input).
Must-not-change: proxy matcher, www redirects, existing host rules.

## D2 - Timeouts and safe JSON for TikTok publisher calls [sonnet, phase 3, after D1]
Files: src/lib/publishers/tiktok.ts, src/lib/publishers/tiktok-token.ts, src/app/app/actions.ts (tiktokContextAction, tiktokStatusAction try/catch).
Logic: `signal: AbortSignal.timeout(15_000)` on every fetch (video/photo init 25_000); `await r.json().catch(() => null)` and return `{error: tiktokTagged(undefined, r.status)}` for a null body; wrap the actions in try/catch returning `{ok:false,error}`.
Acceptance: tests: 502 with HTML body resolves to {error}, never throws; never-resolving fetch ends within the timeout (fake timers); `npx vitest run tests/publishers` green.
Must-not-change: D1 tagged errors, token refresh app-key marker logic, request payloads.

## D4 - Structured MCP posts report processing Instagram honestly [sonnet, phase 3, after D3]
Files: src/app/app/assistant/run-shop-tool.ts (PostLine gets `pending`, `ok:false` while pending), src/lib/mcp/tools/writes.ts (tool text mentions processing posts finish automatically; JSON agrees with text), tests/mcp/writes.test.ts.
Acceptance: publish result with IG pending gives posts[i].ok === false and pending === true, text and JSON agree.
Must-not-change: ok:true posts, the D3 idempotency logic, tool names/schemas.

## B7 - Log the cause of POST /mcp 400 [haiku, phase 3]
Files: src/lib/mcp/server.ts, src/app/mcp/route.ts. One log line `mcp 400: <reason>` with the JSON-RPC method if parseable; never log tokens or bodies.
Acceptance: a malformed body in a test logs one line without token; response codes unchanged.
Must-not-change: 401 with www-authenticate, 404/405/429 behavior.

## C8 - Purge old OAuthState rows [haiku, phase 3, after C1]
Files: src/app/api/cron/billing/route.ts: `db.oAuthState.deleteMany({where:{createdAt:{lt: now-1 day}}})` inside the daily cron with try/catch; include a `statePurged` count in the JSON.
Acceptance: test: rows older than 1 day removed, newer kept. Must-not-change: oauth flow code (flow.ts), C1 upkeep call.

## E4 - Logical CSS for leftover physical spots [haiku, phase 3]
Files: src/app/(legal)/prose.tsx (pl-5 to ps-5), src/app/(legal)/layout.tsx (ml-auto to ms-auto), src/app/globals.css:297 (margin-inline-start).
Acceptance: `grep -rnE '\b(ml|mr|pl|pr)-' src/app --include=*.tsx` shows no hits in those files; build passes; LTR rendering identical.
Must-not-change: output-preview.tsx, chat-shell menu coordinates, .gm-ltr number alignment, legal text (E1 is an owner decision).

## A11 - Constant-time cron auth helper [haiku, phase 4]
Files: new src/lib/cron-auth.ts (`cronAuthorized(req)`: fails closed when CRON_SECRET unset, length check then crypto.timingSafeEqual), and every route under src/app/api/cron/** that compares `Bearer ${secret}` (ad-jobs, ad-jobs/[id], ai-models, billing, card-check, reel-jobs, reel-jobs/[id], story-photos, voice-lab, scheduled, shop-outbox, news, coach, plus authorized() helpers).
Acceptance: `grep -rn 'Bearer \${' src/app/api/cron` finds no `!==` comparison; 401 without header, 200 with it (tests/cron); tsc green.
Must-not-change: route behavior beyond auth, response bodies, the 410 retired run-agents route, C1/C8 billing additions.

## D5 - Do not truncate idempotent replay inside JSON [haiku, phase 4, after D4]
Files: src/lib/mcp/tools/writes.ts (store the structured JSON body separately in audit metadata or raise the cap to 2000 and cut on a line boundary; fix the stale comment near line 266 "privacy: private when left out" to say all three YouTube fields are required), tests/mcp/writes.test.ts.
Acceptance: post_now FB+IG+YT twice with the same request_id replays a first line that parses as JSON. Must-not-change: D3 unknown handling, idempotency key.

## B4 - Cheaper /api/cron/scheduled [sonnet, phase 5, after A11]
Files: src/app/api/cron/scheduled/route.ts. Run independent sub-jobs (tickAdVideos, finishPendingInstagram, pollStudio, settleChatJobs) with Promise.allSettled after a cheap "anything due?" check each; keep the atomic claim in scheduled posts.
Acceptance: tests show each sub-job still runs and one failure does not stop others; response JSON keys unchanged; p50 target under 600 ms is checked by the orchestrator after deploy.
Must-not-change: updateMany PENDING claim, auth call from A11.

## C12 - Record webhook and cron failures in the database [sonnet, phase 5]
Files: new src/lib/ops-log.ts (small helper writing AuditLog rows, action prefix `ops.`, no secrets, never throws), src/app/api/meta/webhooks/route.ts and src/app/api/webhooks/whatsapp/route.ts (log signature failures with a per-minute cap), a 30-day purge of `ops.*` rows inside the billing cron is NOT added here (billing route is owned by C1/C8; report as follow-up).
Acceptance: test: bad signature creates exactly one ops.webhook_bad_signature row (rate capped) and still returns 401; successful webhook paths unchanged. No schema change.
Must-not-change: signature verification order and timing-safe compare, response codes, prisma schema.

## Not a code task
A5 (deferred), B1, C4, C5, C6, C10, C11, D7, E1, E5: see blockers or no-action rows above.
