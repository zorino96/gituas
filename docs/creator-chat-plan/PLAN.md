# PLAN: Gituas = one chat for creators

> **Scope (owner, 2026-12-02): Gituas only.** Hawalnoos (newsroom, hawalnoos.com) is OUT of scope for every area (A-E). Do not build, extend or adapt anything for news desks. Keep their existing behaviour working exactly as it is (no regressions), but add no newsroom variants, tools, flags or UI.

Goal: a creator opens Gituas and lands in ONE chat that does everything (post, reply, orders, connect accounts, plan, language, WhatsApp). Classic pages stay only behind "More". The chat can use models chosen through OpenRouter, and the model can actually see uploaded images, PDFs and text files.

Owner question answered: WhatsApp WAS in the menu (nav.tsx, shops, under More). It was only missing from the brief's list. Chat already reads and sends WhatsApp messages. Connect, disconnect, templates and closed-window replies are NOT in chat yet: B3/B4 add connect and disconnect to the chat, templates keep the /app/whatsapp screen (listed in A0, A4, A5, A6, B3, C10).

Phases: 1 = A + B (chat-only shell, connect in chat). 2 = C1-C6, C9 (OpenRouter, metering, picker). 3 = C7, C8, C10 (attachments, documents, WhatsApp parity).

## Task table

| id | title | status | tier | depends | phase |
|---|---|---|---|---|---|
| A0 | WhatsApp answer, listed explicitly | done | haiku | - | 1 |
| A1 | CHAT_ONLY flag + helper | missing | haiku | - | 1 |
| A2 | /app always lands in chat when CHAT_ONLY | partly | sonnet | A1 | 1 |
| A3 | Slim chat header/sidebar, classic folded in More | partly | opus | A1 | 1 |
| A4 | Classic pages only via More, all routes work | partly | sonnet | A3 | 1 |
| A5 | Chat coverage map (analysis, no new tools) | partly | opus | - | 1 |
| A6 | Must-stay-reachable set (billing, plan, connect, legal, sign-out) | partly | sonnet | A3 | 1 |
| A7 | Newsroom regression check | done | sonnet | A1 | 1 |
| B1 | OAuth errors/success shown in chat | missing | sonnet | - | 1 |
| B2 | One connect card, 4 platforms, one consent box | partly | sonnet | B1 | 1 |
| B3 | WhatsApp connect/status/disconnect card in chat | missing | opus | B2 | 1 |
| B4 | Reconnect/disconnect cards, WhatsApp in disconnect_accounts | partly | opus | B3 | 1 |
| B5 | Plan and credits card with Upgrade button | partly | sonnet | - | 1 |
| B6 | Language switch tool + card | partly | sonnet | - | 1 |
| B7 | Routing prompt: connect/WhatsApp/language/plan | partly | sonnet | B3,B4,B5,B6 | 1 |
| A8 | Retire classic pages (later, owner OK per page) | missing | opus | A2-A6 | after 3 |
| C1 | OpenRouter client as chat Target | missing | sonnet | - | 2 |
| C2 | Curated model catalog with capabilities | missing | sonnet | - | 2 |
| C3 | Per-thread/user/workspace model choice (additive schema) | missing | sonnet | C2 | 2 |
| C4 | USD metering from usage.cost with margin | missing | opus | C1 | 2 |
| C5 | Fallback to current provider chain | missing | sonnet | C1 | 2 |
| C6 | Model picker in composer | missing | sonnet | C2,C3 | 2 |
| C9 | Env, docs, tests for OpenRouter | missing | haiku | C1,C4 | 2 |
| C8 | Accept PDF/TXT (DOCX last) uploads | missing | sonnet | - | 3 |
| C7 | Model sees attachments (image/PDF/text/video parts) | missing | opus | C1,C2 | 3 |
| C10 | WhatsApp parity: model choice and buyer media | missing | opus | C1,C4,C7 | 3, scope with owner |

Order inside phases: Phase 1: A1, A2, A3, then A4 + A6, A5 and B1-B2-B3-B4, B5, B6 in parallel where files do not clash, A7 as a check, B7 last. Phase 2: C2 + C1, then C3 + C5, then C4, then C6, C9. Phase 3: C8, C7, C10.
A8 is not started without the owner's explicit OK.

---

## Phase 1 briefs

### A0 (done) WhatsApp answer
Goal: record that WhatsApp is a nav entry (src/app/app/nav.tsx, shops, 'inbox' group). Chat covers list/get conversations, send_message WA (24h window, STOP guard), set_whatsapp_number. Not in chat: connect, disconnect, templates (src/app/app/whatsapp/actions.ts).
Checks: WhatsApp is its own item in the kept-reachable set and coverage map (A4, A5, A6).
Must not change: /api/webhooks/whatsapp, STOP rule, 24h window.

### A1 CHAT_ONLY flag
Goal: `chatOnly()` helper, default off.
Files: src/lib/chat/enabled.ts, tests/chat/enabled.test.ts.
Checks: true only when CHAT_ONLY=1 AND chatEnabled(); CHAT_ENABLED=0 always wins; unset = unchanged; unit test covers the 3 combinations; `npx vitest run tests/chat` passes.
Must not change: chatEnabled() semantics, newsChatEnabled tenant list.

### A2 /app lands in chat under CHAT_ONLY
Goal: ignore cookie gm_ui and ?ui=classic when CHAT_ONLY.
Files: src/app/app/page.tsx, src/app/app/face.ts, tests/chat/face.test.ts.
Checks: MERCHANT with configure role on /app goes to /app/assistant regardless of cookie/query; creator and team members without configure keep Today; NEWS workspaces unaffected; CHAT_ONLY unset behaves as before; no redirect loop.
Must not change: login callbackUrl handling; /app/assistant when CHAT_ENABLED=0.

### A3 Slim chat header and sidebar
Goal: in CHAT_ONLY the chat sidebar shows New chat, history, accounts switcher, plan/billing link, language switch, Settings, support, sign out; classic sections (WhatsApp, Comments, Messages, Orders, Publish, Video, Products, Automation, Boost, Insights) sit in the collapsed "More" group (classicOpen), closed by default.
Files: src/app/app/assistant/chat-shell.tsx, src/app/app/frame.tsx, src/app/app/nav.tsx, src/app/app/layout.tsx, src/lib/i18n/{en,ckb,ar}.ts.
Checks: RTL verified; all labels in 3 languages; phone width no horizontal scroll; CHAT_ONLY unset = sidebar identical to today.
Must not change: classic frame on non-chat routes; account safeguards/consent copy; tests/i18n parity.

### A4 Classic pages only via More
Goal: every route keeps working by address; reachable from More; "Back to chat" link in classic frame under CHAT_ONLY; bottom-bar Today points to chat.
Files: src/app/app/nav.tsx, src/app/app/frame.tsx, src/app/app/assistant/chat-shell.tsx.
Checks: /app/comments, messages, orders, whatsapp, publish, video, studio, products, automation, autopilot, boost, insights, settings, billing, setup render (no 404); classicHref no longer forces ?ui=classic in CHAT_ONLY; chat link cards (chat-accounts to /app/whatsapp, story-ready to /app/video) still land.
Must not change: page URLs; OAuth return paths (/app/settings, /app/assistant?connected=).

### A5 Chat coverage map (analysis)
Goal: written table "nav page -> chat tool or needs page", gaps ranked. No new tool.
Files: src/lib/chat/tools/index.ts, writes-wa.ts, system.ts (read), chat-accounts.tsx. Output: a section appended to this PLAN or docs/creator-chat-plan/COVERAGE.md.
Checks: WhatsApp read+send covered; connect/disconnect/templates/closed-window need page and chat hands a link card, never claims it did it; billing page-only by design (system.ts forbids payments); Boost has no chat tool (page-only).
Must not change: system.ts payment/password/key/deletion rule.

### A6 Must-stay-reachable set
Goal: from the chat frame alone, reach Billing/plan, Settings, WhatsApp screen, privacy, terms, data-deletion, support, sign out in at most 2 taps.
Files: src/app/app/billing/page.tsx, settings/page.tsx, assistant/chat-shell.tsx, src/app/(legal)/*.
Checks: direct plan entry added in chat sidebar (billing is not in useSections today); legal links remain in the public footer; Wayl return URLs resolve.
Must not change: legal URLs and content; Wayl callback; OAuth redirect URIs at Meta/TikTok/Google.

### A7 Newsroom regression check
Goal: confirm CHAT_ONLY does not read or alter newsroom routes.
Files (read only): src/app/newsroom/*, src/lib/chat/enabled.ts, assistant/page.tsx.
Checks: /newsroom/* unchanged; newsChatEnabled gating unchanged; a NEWS workspace on /app/assistant still redirects to /newsroom; src/proxy.ts untouched.
Must not change: everything under src/app/newsroom, hawalnoos.com routing.

### B1 Connect errors in chat
Goal: show OAuth ?error= (account_limit, not_allowed, denied) and ?connected=1 inside chat.
Files: assistant/page.tsx, chat-screen.tsx, chat-connect.tsx, i18n x3 (reuse s.connectErrors).
Checks: ?error=account_limit shows plan-limit sentence with Upgrade link; not_allowed shows team-role sentence; unknown code shows generic safe text, never raw HTML; dismissible and cleaned with router.replace; vitest for code-to-message mapper in ckb, ar, en.
Must not change: callback/start redirect codes; Settings error display; justConnected banner.

### B2 One connect card, four platforms
Goal: Facebook, Instagram, TikTok, YouTube in one card with one consent box, shared by ConnectCard and AccountsView.
Files: chat-connect.tsx, chat-accounts.tsx, assistant/page.tsx, src/lib/chat/tools/reads-accounts.ts.
Checks: empty shop chat offers all four; click without ticked box is blocked with authorityNeeded and no navigation; every link carries ack=1 and next=/app/assistant (or /app/setup when setupFirst); connected platforms hidden/marked; desk chat uses /newsroom/assistant and valid platforms only; existing chat-accounts tests pass.
Must not change: ack=1 and gm_authority_ack storage; setupFirst flow; connectHref signature.

### B3 WhatsApp connect in chat
Goal: WhatsApp status, Embedded Signup popup (with token fallback) and disconnect inside the Accounts sheet and inline accounts card.
Files: src/app/app/whatsapp/whatsapp-client.tsx (export Connect/ManualConnect), chat-accounts.tsx, account-actions.ts, chat-messages.tsx, src/lib/chat/types.ts, tools/reads-accounts.ts, i18n x3.
Checks: status shows phone and name or "not connected"; configure role starts signup from the card (FB.login runs directly from a click) and sees success/error text; disconnect needs a confirm step and calls disconnectWhatsAppAction; viewer role status only; show_accounts tells the model whether connected without leaking tokens or ids; link to /app/whatsapp remains for templates and inbox; ckb, ar RTL, en.
Must not change: /app/whatsapp screen, webhook, connectWhatsApp validation, plan caps, set_whatsapp_number (order-link number, different thing).

### B4 Reconnect and disconnect cards
Goal: add which:'whatsapp' to disconnect_accounts; per-account Reconnect button when token expired; per-account confirmed disconnect.
Files: tools/writes-reset.ts, verify/reset.ts, reads-accounts.ts, chat-accounts.tsx, account-actions.ts, src/app/app/actions.ts.
Checks: card lists the connected WhatsApp number; Reconnect uses the same OAuth start link with ack; disconnect always through the confirmed server action; card refreshes and gm_chat_accounts cookie drops the removed account; model never offers disconnect on its own; reset tests extended and passing.
Must not change: confirm-card flow, risk:'destructive', deletion warning text, products/orders/billing never removed, verifier behaviour.

### B5 Plan and credits card
Goal: get_plan_usage card gets an Upgrade/Top up button (opens billing page) plus accounts allowed vs connected per platform and credits left.
Files: tools/reads.ts, types.ts, chat-messages.tsx, i18n x3 (uses account-limit.ts accountRoom).
Checks: "what is my plan" shows the card with visible Upgrade button, no pending write; numbers match billing page; viewer role no button; 3 languages.
Must not change: Wayl checkout, USD_IQD_RATE, loss-audit AI allowance rules.

### B6 Language switch in chat
Goal: tool plus three-button card (ckb, ar, en) using setLangAction, keeping the same conversation.
Files: tools/writes-shop.ts, tools/writes-common.ts, chat-shell.tsx, src/app/app/lang-actions.ts, system.ts, i18n x3.
Checks: "speak Arabic" shows the card; after tap direction flips and replies follow; viewer may switch; model never switches without a tap; tool registered and registry tests pass.
Must not change: setLangAction cookie contract; other tools' words() tables.

### B7 Routing prompt
Goal: model routes connect/add/reconnect/disconnect/WhatsApp/language/plan to the in-chat cards, never to Settings.
Files: system.ts, tools/reads-accounts.ts, tools/index.ts, tests/chat.
Checks: eval cases for "connect TikTok", "connect WhatsApp", "disconnect Instagram", "change language", "what is my plan"; set_whatsapp_number description says order-link number, not the inbox number; budget.ts tests pass; full vitest green.
Must not change: deployed tool names, risk classes, confirmation cards, owner-rules DRY RUN.

### A8 Retire classic pages (later, owner OK)
Goal: replace a classic page by a redirect to /app/assistant only after its chat replacement is verified.
Checks: redirect not 404; pages needed by link cards or OAuth returns kept; WhatsApp screen kept until templates exist in chat; tests updated; vitest and build pass; owner approves per page.
Must not change: data models, webhooks, review flows that show these screens.

---

## Phase 2 briefs (OpenRouter)

### C1 OpenRouter client
Goal: new chat Target posting OpenAI-format to https://openrouter.ai/api/v1/chat/completions, Bearer OPENROUTER_API_KEY, optional HTTP-Referer/X-Title, `user` = opaque hash of tenantId. Parse usage.cost into optional costUsd.
Files: src/lib/ai/openrouter.ts (new), src/lib/ai/chat.ts, src/lib/ai/provider.ts (step 'or'/'or:<model>'), .env.example.
Checks: with key and model set, chatStep posts correct body and parses text + tool_calls (mocked fetch); parseChatReply returns costUsd or null; error bodies never echoed; user field is a hash; key unset leaves chatTargets byte-identical; isFreeModel covers ':free'.
Must not change: kurd.gg/Anthropic/DeepSeek/alt targets, AI_ORDER defaults, cooling, error redaction, completeJson.

### C2 Model catalog
Goal: static curated list: id (OpenRouter slug), label, inputs ['text','image','file','video'], supportsTools, maxContext, minPlan, free flag.
Files: src/lib/ai/catalog.ts (new), src/lib/ai/models.ts.
Checks: each entry has id, label, text input, supportsTools; acceptsModality() tested; picker lists only supportsTools=true; unknown id falls back to default; no ':free' model offered for threads with customer text. Modalities verified against OpenRouter /models at curation time.
Must not change: tierOfModel/opusAvailable/modelFor for kurd.gg ids; Opus plan gating.

### C3 Model choice in DB
Goal: ChatThread.model String?, workspace default (Tenant.aiModel String?), user default; resolution thread > user > workspace > system. Server validates against catalog AND plan.
Files: prisma/schema.prisma (additive nullable), src/lib/chat/turn.ts, store.ts, types.ts, src/app/app/assistant/actions.ts, src/lib/ai/chat.ts (ChatStepOptions.model).
Checks: additive nullable; unknown/forbidden id ignored and falls back; resolution order pure-function tested; model name saved in assistant message meta; null-model threads behave as before. Owner runs prisma db push.
Must not change: existing rows/indexes, role checks, turn lock/busyUntil.

### C4 USD metering (money)
Goal: recordCost(meter, costUsd) = ceil(costUsd*1e6*MARGIN) into ai_micro; fallback to catalog price x tokens when usage.cost missing; never record 0.
Files: src/lib/ai/meter.ts, chat.ts, models.ts (OPENROUTER_MARGIN default 1.3), src/lib/chat/loop.ts, budget.ts, src/lib/billing/economics.ts.
Checks: usage.cost=0.01 records ceil(10000*margin) (mocked prisma); fallback never 0; timeout/empty-reply paths still record conservative spend; kurd.gg gating unchanged; loop turnCostCap uses recorded cost; economics loss audit includes margin and passes.
Must not change: Usage metric names/units, plan aiUsd values, OPTIONAL_SHARE, priceScale floor, news desks unmetered, AI_OPUS_ENABLED.
Decide with owner: how expensive models consume the allowance, Opus sub-limit mapping for OpenRouter ids.

### C5 Fallback chain
Goal: OpenRouter step first only when a model was chosen AND key set; any non-400 failure cools 'or' and falls through to main/deepseek/alt.
Files: chat.ts, provider.ts, openrouter.ts.
Checks: no key = identical behaviour (existing tests unchanged); OpenRouter 500 falls back and meta.model shows the real provider; no model chosen = default chain; fallback spend uses fallback pricing; cooling key per model.
Must not change: default AI_ORDER, DeepSeek stand-by, router.ts, Anthropic workspace header.

### C6 Model picker
Goal: select/popover in composer with label, badges (image/PDF, cost level); disabled with hint when not allowed; choice saved via server action.
Files: chat-composer.tsx, chat-stream.ts, chat-model.ts, chat-screen.tsx, i18n x3, src/app/dev/chat-first/fixtures.ts.
Checks: ckb/ar/en, RTL, no hard-coded strings; choice persists after reload; models that cannot take tray files are warned/disabled; hidden when no OpenRouter key; /dev/chat-first still renders; tests/chat ui tests pass.
Must not change: pastedFiles, MAX_FILES 6, send/stop, review toggle.

### C9 Config, docs, tests
Goal: .env.example lists OPENROUTER_API_KEY, OPENROUTER_ENABLED, OPENROUTER_MARGIN, OPENROUTER_DEFAULT_MODEL with comments, no secrets; tests/chat/openrouter.test.ts; Railway env checklist for the owner (web service only); memory note update.
Checks: chat suite and `npx tsc --noEmit` pass; key never printed.
Must not change: existing env names and defaults.

## Phase 3 briefs (attachments)

### C8 PDF/TXT (DOCX last) uploads
Goal: accept PDF and TXT in composer and upload route; DOCX optional and last (needs text extraction dependency and zip-bomb limits).
Files: assistant/chat-files.ts, src/app/api/app/upload/route.ts, types.ts (kind 'document'), turn.ts cleanIncoming, store.ts attachmentsOf, use-chat-uploads.ts, chat-composer.tsx, tools/writes-common.ts, tests/chat/ui-files.test.ts.
Checks: PDF/TXT accepted, exe/html/svg rejected; per-type server size limits (~10-15 MB); separate prefix merchant/<ws>/chat-doc/; magic-byte check; no publish/post tool can select a 'document' attachment (test over tools using latestAttachmentIds); image/video flows unchanged.
Must not change: image/video types, 40 MB media cap, MAX_FILES 6, FREE_MAX_BYTES, advideo-ref rules.

### C7 Model sees attachments (loop change)
Goal: build content parts for THIS turn only, by chosen model's inputs: image as image_url data URL (reuse imageDataUrl), PDF as file part (OpenRouter file-parser), text extract as wrapped untrusted text, video only for capable models.
Files: chat.ts (ChatMsg content string | parts[]; token estimate and flattenToolHistory handle parts), loop.ts, vision.ts, src/lib/ai/attachments.ts (new), history.ts, types.ts.
Checks: image + vision model sends image_url and keeps '[attached: id]' text; text-only model gets id note only and UI warns; PDF capped (~10 MB) and truncated; extracted text wrapped untrusted and taints the turn so writes need Confirm; only workspace-owned files fetched (tenant path prefix); history stays plain text, base64 never saved; image tokens counted in estimate and turnCostCap.
Must not change: '[attached: id]' note, ToolCtx.attachments, flattenToolHistory retry, taint/Confirm rules, deadline.

### C10 WhatsApp parity (scope first)
Goal: decide with owner whether WhatsApp smart replies get model choice and whether buyer-sent images/PDFs are read. Smart replies use completeJson in provider.ts, not the chat loop.
Files: src/lib/whatsapp/*, provider.ts completeJson, kurdgg.ts image_url parts, openrouter.ts.
Checks: scope agreed; buyer text never to ':free' models; spend metered as essential; falls back to current provider; no change to webhook signature or send windows.
Must not change: webhook verification, 24h window, current smart-reply behaviour until switched.

---

## Owner blockers
1. OPENROUTER_API_KEY (and set it on the Railway web service only).
2. Margin (default 1.3) and how expensive models draw on plan allowance; whether a prepaid USD balance is wanted.
3. Which models to list (curated list with image/PDF/video capability); which plans may use them.
4. Whether news desks (hawalnoos) get OpenRouter or stay unmetered.
5. prisma db push for C3 (additive).
6. Approval per page before A8; CHAT_ONLY=1 rollout on owner workspace first.
7. C10 scope; DOCX yes/no.

---

## Area D — Multi-session + mobile agent

Goal: Gituas behaves like the Claude app on a phone. Several chats run side by side, each doing its own job; a job keeps running on the server after the user leaves; the user is told (push) when a session finishes or needs approval, and can approve from the notification. Phase "1.5" = after Phase 1 (chat-only shell), before OpenRouter.

### What exists today (scout, 2026-12-02)
- Threads: ChatThread/ChatMessage/ChatRun in Postgres (prisma/schema.prisma ~1470). Sidebar list, /app/assistant/history and /app/assistant/[id] exist. ThreadSummary has only id/title/pinned/lastMessageAt: NO status. New chat, pin, rename exist (chat-shell.tsx, 1004 lines).
- Concurrency: a turn is one POST /api/chat (NDJSON stream, maxDuration 60, loop deadline 50 s, LIMITS in src/lib/chat/budget.ts). The lock is per THREAD (ChatThread.busyUntil, lockMs 70 s, store.ts lockThread). So two different threads CAN run at once (separate requests); the same thread refuses a second turn ("busy"). Each typed turn claims one slot from the workspace daily/monthly chat caps (claimSlot) and shares the AI-allowance meter. There is no workspace-wide cap on parallel turns.
- Browser closes: the server turn keeps running and is saved (route.ts emit swallows a closed reader; unlock in finally). On reopen chat-screen.tsx polls getThread until `busy` is false (needSync / openedBusy, chat-model.ts ~195). But the client aborts its own fetch on unmount (chat-screen.tsx ~192), and a turn is capped at 50 s, so today this is "survives a reload", not a long-running agent. No job queue, no worker.
- Confirmation cards: ChatRun PROPOSED -> RUNNING atomically, expiresAt 30 min (LIMITS.runTtlMs). Decided via POST /api/chat/runs/[id] (confirm|cancel, session cookie, workspaceId in body). Only works with the page open; no list of pending approvals across threads.
- Long jobs today live outside chat: video/reels/ads/scheduled posts run in cron routes (src/app/api/cron/ad-jobs, reel-jobs, scheduled, shop-outbox) driven by the Cloudflare clock. Chat only reads their status. Nothing links a job back to a chat thread.
- PWA: NONE. No src/app/manifest*, no service worker, public/ has no icons (only src/app/icon.png and apple-icon.png). No web-push code or dependency, no VAPID env. /app layout sets viewport (viewportFit cover) but no themeColor.
- Notifications: only transactional email via Resend (src/lib/mailer.ts: sign-in codes, team invites). No in-app notification model, no unread badge.
- Composer (chat-composer.tsx, 192 lines): one file input, accept = jpeg/png/webp + mp4/mov (chat-files.ts ACCEPT), no `capture`, max 6 files / 40 MB, paste supported, no mic button, no MediaRecorder anywhere in chat. Upload hook use-chat-uploads.ts -> /api/app/upload. assistant.css has only two media queries (640, 960).
- Voice: ASR exists server-side: src/lib/voice/stt.ts transcribe(audio, mime) (Pawan asr-ku-large default, STT_MAX_BYTES 1 MB, about 1 min, never throws), used by src/lib/shop/voice-note.ts for buyer notes. No route exposes it to the owner's browser yet.

### Task table

| id | title | status | tier | depends | phase |
|---|---|---|---|---|---|
| D1 | Session status model (running / needs approval / done / failed) per thread, additive schema | missing | opus | - | 1.5 |
| D2 | Sessions list: status dots, New session, switch, mobile drawer | partly | sonnet | D1 | 1.5 |
| D3 | Detached runs: a turn continues on the server independent of the browser, several threads at once | partly | opus | D1 | 1.5 |
| D4 | Pending approvals inbox across threads, approve/decline from the list | partly | sonnet | D1 | 1.5 |
| D5 | PWA: manifest, icons, installable, offline shell | missing | haiku | - | 1.5 |
| D6 | Service worker + Web Push subscribe/unsubscribe (VAPID env, additive schema) | missing | opus | D5 | 1.5 |
| D7 | Push when a run finishes or needs approval, deep link into the thread | missing | opus | D1,D3,D6 | 1.5 |
| D8 | Approve/decline a card from the notification and from mobile | missing | opus | D4,D7 | 1.5 |
| D9 | Mobile composer: camera, gallery, files | partly | sonnet | - | 1.5 |
| D10 | Voice message to text in the composer (reuse stt.ts) | missing | sonnet | - | 1.5 |
| D11 | Mobile layout polish (safe areas, keyboard, RTL, touch targets) | partly | sonnet | D2,D9,D10 | 1.5 |
| D12 | Long jobs (video render, scheduled post) attach to the session and report back | missing | opus | D1,D3 | 1.5 |

### Task briefs

#### D1 Session status model
Goal: every thread has a derived status the list can show: RUNNING (busyUntil in the future or a background job active), NEEDS_APPROVAL (a ChatRun PROPOSED and not expired), DONE_UNSEEN (assistant finished after the user last opened it), IDLE. Derive from existing data (busyUntil, ChatRun.status, lastMessageAt) plus ONE additive nullable column ChatThread.lastSeenAt. Expose through ThreadSummary and a cheap GET /api/chat/threads (tenant+user scoped) the sidebar can poll every 5-10 s only while something runs.
Files: prisma/schema.prisma (additive), src/lib/chat/store.ts, types.ts (ThreadSummary), history.ts, new src/app/api/chat/threads/route.ts, tests/chat/.
Checks: 1) status computed from server data only; 2) another user's or tenant's thread never appears; 3) additive nullable schema, agent does not run db push; 4) unit tests cover the 4 states and expiry of a PROPOSED run; 5) `npx vitest run tests/chat` and tsc pass.
Must not change: lockThread semantics, ChatRun state machine, slot/refund accounting.

#### D2 Sessions list, new session, switch
Goal: sidebar/drawer (chat-shell.tsx) and /app/assistant/history show each session with a status dot (running, needs approval, unread done), a prominent New session button, and switching never aborts a running turn of the other thread.
Files: src/app/app/assistant/chat-shell.tsx, history/history-view.tsx, chat-model.ts (groupThreads), assistant.css, src/lib/i18n/{ckb,ar,en}.
Checks: 1) new strings in ckb/ar/en, parity tests pass; 2) opening another thread while one runs leaves the first running and its dot shows it; 3) list polls only while something runs; 4) works RTL at 360 px; 5) 44 px touch targets.
Must not change: URLs /app/assistant and /app/assistant/[id]; pin/rename; newsroom shell.

#### D3 Detached runs, concurrent threads
Goal: a typed turn continues on the server whatever the browser does: unmounting the screen no longer aborts the work (only Stop does), and the screen re-attaches by the existing needSync poll or a new GET /api/chat/threads/[id]/events?after=seq. Concurrency: one running turn per thread (existing lock); at most N (default 3, env CHAT_MAX_PARALLEL) running turns per workspace so plan allowance, slots and the per-turn cost cap are respected; the next gets a new error code `busy_workspace` (i18n message) and its slot is given back. Each turn still ends at the 50 s deadline: longer work goes to D12 jobs, never to a longer request.
Files: src/lib/chat/turn.ts, store.ts (count running threads), budget.ts (LIMITS.maxParallel), chat-screen.tsx, chat-stream.ts, types.ts (ChatErrorCode), text.ts.
Checks: 1) two threads started back to back both finish and both are saved; 2) closing the tab mid-turn leaves a saved assistant message and a released lock; 3) workspace cap enforced and the slot returned on refusal; 4) allowance meter and chatCaps unchanged (no double claim); 5) tests with fake deps for lock + parallel cap.
Must not change: claimSlot/refund rules, per-thread lock time, tainted/customer-text rules, CHAT_ENABLED flag.

#### D4 Approvals inbox
Goal: one place (top of the sessions list, badge on the menu button) listing every non-expired PROPOSED ChatRun of the user's workspace with card title, thread name, age; Approve and Decline call the existing decide endpoint; opening the thread still works.
Files: new GET /api/chat/runs (list, tenant+user scoped), src/lib/chat/confirm.ts (list helper, reuse decideRun), chat-shell.tsx, i18n.
Checks: 1) only own tenant/user runs; 2) approve from the list runs exactly once; 3) expired cards hidden and marked EXPIRED; 4) payments/deletions still never offered (system.ts rule); 5) i18n parity.
Must not change: decideRun, risk classes, review switch, autonomy.

#### D5 PWA manifest and icons
Goal: installable on a phone: src/app/manifest.ts (name Gituas, short_name, start_url /app/assistant, scope /app, display standalone, theme/background colours, lang ckb), 192/512 and maskable PNGs in public/icons (from src/app/icon.png), themeColor in the /app viewport, a small /offline page for failed navigations. No caching of API or authenticated HTML.
Files: src/app/manifest.ts, public/icons/*, src/app/app/layout.tsx (viewport.themeColor), src/app/offline/page.tsx.
Checks: 1) DevTools/Lighthouse reports installable; 2) /manifest.webmanifest is served without auth (check the src/proxy.ts matcher, report if blocked, do not edit host rules); 3) icons exist at declared sizes; 4) login redirects unchanged; 5) tsc and build pass.
Must not change: src/proxy.ts host rules, icon.png/apple-icon.png, OAuth return paths.

#### D6 Service worker and Web Push subscription
Goal: public/sw.js (push, notificationclick, offline shell only; never caches /api or user pages), registered from the chat shell after login only; a "Notify me" toggle that calls Notification.requestPermission from a user tap; POST /api/push/subscribe and /api/push/unsubscribe. Library `web-push` (new dependency). Env VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT; unset = push off and toggle hidden. Additive model PushSubscription(id, tenantId, userId, endpoint unique, p256dh, auth, userAgent, createdAt, lastOkAt, failCount).
Files: public/sw.js, src/lib/push/{send.ts,vapid.ts}, src/app/api/push/{subscribe,unsubscribe}/route.ts, prisma/schema.prisma, a client hook under src/app/app/assistant/, i18n.
Checks: 1) permission asked only after a tap; 2) subscription saved per user+tenant, dedup by endpoint; 3) 404/410 from the push service deletes the row; 4) private key never logged or sent to the client; 5) iOS hint shown: push works only for the installed home-screen app (iOS 16.4+).
Must not change: auth cookies, CSP, mailer.

#### D7 Push when a run finishes or needs approval
Goal: when a turn ends while no stream is attached, or ends with a PROPOSED card, call sendPush(userId, {title, body, url:/app/assistant/<id>, tag:threadId}). Body is short and generic in the user's language (thread title + "finished" / "needs your approval"); never customer text, tool results or secrets. At most one push per thread per 60 s.
Files: src/lib/chat/turn.ts (after done), loop.ts (card proposed), src/lib/push/send.ts, tests with a fake sender.
Checks: 1) no push while the stream is attached; 2) push on done and on a pending card; 3) payload carries no message content; 4) a push failure never fails the turn; 5) phrases in ckb/ar/en.
Must not change: turn result, slot accounting, error codes.

#### D8 Approve/decline from the notification and mobile
Goal: notification actions Approve / Decline for a PROPOSED card. notificationclick posts to POST /api/push/decide with an HMAC token minted by the server for that run+user+tenant (single use, 30 min like runTtlMs); the endpoint calls decideRun so every server check still applies. High-risk cards have no action buttons (they open the app). In the thread, mobile cards get large Approve/Decline buttons.
Files: public/sw.js, src/app/api/push/decide/route.ts, src/lib/push/token.ts, src/lib/chat/confirm.ts (reuse), chat-messages.tsx, i18n.
Checks: 1) token bound to runId+userId+tenantId, single use, expires; 2) replay returns the final status and never runs twice; 3) risk high gets no buttons; 4) works without the session cookie but only for that one run; 5) tests for tamper, expiry, replay.
Must not change: decideRun atomicity, JSON-only CSRF rule, review switch.

#### D9 Mobile composer: camera, gallery, files
Goal: the attach button opens a small sheet: Take photo (accept=image/* capture=environment), Take video (video/* capture), Gallery (images and videos, multiple), Files. Reuse use-chat-uploads.ts and /api/app/upload. iPhone HEIC must be converted client-side to JPEG (canvas) or rejected with a clear message, because IMAGES allows only jpeg/png/webp.
Files: src/app/app/assistant/chat-composer.tsx, chat-files.ts, use-chat-uploads.ts, assistant.css, i18n.
Checks: 1) camera opens on Android and iOS Safari; 2) a 6 MB phone photo uploads and shows in the tray; 3) the 40 MB and 6-file limits hold; 4) desktop still shows the plain picker; 5) tests/chat/ui-files.test.ts updated and passing.
Must not change: /api/app/upload whitelist semantics (C8 owns PDF/TXT), paste handling.

#### D10 Voice message to text
Goal: a mic button in the composer (tap to record with MediaRecorder, audio/webm or audio/mp4 on iOS, max 60 s, timer shown). On stop, POST the audio to new POST /api/chat/transcribe (session-checked, tenant-scoped, size cap STT_MAX_BYTES) which calls src/lib/voice/stt.ts transcribe(). The text goes into the box for editing; never auto-sent. Daily fence per user; metered as essential spend.
Files: src/app/api/chat/transcribe/route.ts, chat-composer.tsx, new use-voice-input.ts, i18n. stt.ts is called, not changed.
Checks: 1) mic permission asked only after a tap, denial shows a clear message; 2) over-size/over-length rejected server-side; 3) audio not stored after transcribing; 4) empty transcript shows "could not hear, try again"; 5) rate limit per user per day, tests with a fake transcribe.
Must not change: buyer voice-note pipeline (shop/voice-note.ts), STT engine order env.

#### D11 Mobile layout polish
Goal: at 360x740 and 390x844, RTL and LTR: composer stays above the on-screen keyboard (visualViewport/dvh), safe-area insets on header and composer, no horizontal scroll, tap targets at least 44 px, drawer opens by button or swipe, long Kurdish titles wrap, standalone status bar colour.
Files: src/app/app/assistant/assistant.css, chat-shell.tsx, chat-composer.tsx, chat-messages.tsx.
Checks: 1) one contact-sheet screenshot at 360 px shows no overflow; 2) keyboard open keeps the last message and composer visible; 3) works in installed PWA mode; 4) RTL parity; 5) no gm-* css changed.
Must not change: desktop layout from 960 px, newsroom shell.

#### D12 Long jobs report back into the session
Goal: when chat starts a long job (reel/video render, ad job, scheduled post) store the link job <-> thread (additive nullable threadId on the job rows, or a small ChatJob table). The cron that finishes the job appends an assistant message to that thread ("your video is ready" + link/card) and triggers the D7 push. Session status is RUNNING while the job is pending.
Files: job models and crons under src/app/api/cron/{ad-jobs,reel-jobs,scheduled}, src/lib/chat/store.ts (system append), tools that start jobs (writes-*.ts), prisma additive.
Checks: 1) a job finished while the user is away gives one message and one push; 2) a failed job gives a failure message with a retry hint and no provider error body; 3) idempotent if the cron runs twice; 4) tenant isolation; 5) additive nullable schema only.
Must not change: CRON_SECRET auth, render engines, video billing.

### Order inside phase 1.5
Parallel start: D1 (opus), D5 (haiku), D9 (sonnet), D10 (sonnet). Then D3 (opus), D2 and D4 (sonnet). Then D6 -> D7 -> D8 (opus). D12 and D11 last.

### Owner blockers for Area D
1. VAPID keys: `npx web-push generate-vapid-keys`; set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT on the Railway web service (agent never prints them).
2. prisma db push for D1 (lastSeenAt), D6 (PushSubscription), D12 (job threadId).
3. CHAT_MAX_PARALLEL default (proposed 3) and whether each parallel turn uses a plan chat turn (proposed yes).
4. Real phone test: iOS needs Add to Home Screen before push works; owner or tester confirms on iPhone and Android.
5. Voice to text uses the existing Pawan ASR credits (PAWAN_API_KEY); confirm the daily fence value.
6. Which card risks may be approved from a notification (proposed: low and medium only).


## Area E — Gituas MCP server

Goal: Gituas is an MCP server at https://gituas.com/mcp. Claude (claude.ai, apps, Claude Code), ChatGPT, OpenCode and other MCP clients add that URL, sign in through OAuth, and their AI acts on THEIR connected Facebook Pages, Instagram, TikTok, YouTube and WhatsApp through Gituas tools. gituas.com and its own chat stay unchanged.

### Findings from the code map (read before any E task)
1. Auth: NextAuth v5 beta (src/auth.ts, JWT sessions, sessionVersion check). Workspace = Tenant via Membership (userId, tenantId, role). `currentWorkspace()` in src/app/app/data.ts reads `auth()` plus the workspace cookie, so every server action (replyToCommentAction, sendMessageAction, schedule actions, loadConnections) depends on the browser session. A bearer-token request has no session, so tools cannot simply be called. Fix = E4: a request-scoped actor override (AsyncLocalStorage, same pattern as `withAccounts` in src/lib/oauth/account-scope.ts) that `currentWorkspace()` and the few other `auth()` callers (5 files) consult first. Without E4 nothing else works.
2. Chat tools: src/lib/chat/registry.ts + tools/*.ts. Zod schema, risk (read|low|money|public|outbound|standing|destructive), `run` for reads, `card`+`execute` for writes. ToolCtx is built from {tenantId,userId,role,kind,lang,threadId,attachments,review,deadline} (toolCtx() in confirm.ts), so a ctx from user+workspace is easy. BUT write execution goes through executeClaimedRun/decideRun, which need a ChatRun row with a threadId, plus guard.ts decide() (outbound/public always "confirm"). For MCP: call tool.card() for validation and refusals, then tool.execute() directly inside the actor override, with its own audit row and its own caps. Do not create fake chat threads.
3. Existing fences to reuse: POSTS_PER_DAY=15 and ACTIONS_PER_DAY=40 (budget.ts, Usage metrics chat_post_day / chat_action_day), cleanOutbound() (strips links, phones, @handles the owner did not type), AccountChoice scoping (withAccounts), accountCap()/accountRoom() in oauth/account-limit.ts (shop FREE 2, MERCHANT 5, PRO 15, MAX 30, UNLIMITED 100).
4. Tools that exist and map: show_accounts, list_comments, list_conversations, get_conversation, list_scheduled_posts, get_insights, list_products, reply_to_comment, send_message, hide_comment, cancel_scheduled_post, post_now, schedule_post (writes-new.ts), WhatsApp via writes-wa.ts, make_picture/make_video (money, long). No Kurdish-captions tool exists: omit it (it would be a new AI-cost feature, later).
5. OAuth connect: /api/oauth/[provider]/{start,callback} + src/lib/oauth/flow.ts buildAuthorizeUrl(provider, tenantId, redirectTo, userId) and completeOAuth, state in OAuthState, limit in account-limit.ts. A personal connect link = a signed one-time link to a small gituas.com page which, after normal login if needed, calls the existing start route for that tenant. Existing return paths stay.
6. Upload: /api/app/upload gives a presigned R2 PUT (presignPut in src/lib/storage.ts), path rule `merchant/{tenantId}/...`, types jpeg/png/webp/mp4/mov, size by plan, files-per-day via takeDaily. It is session-bound (currentWorkspace). The MCP upload page reuses the same limits through a shared function; the file never travels through MCP.
7. Dependencies: package.json has next ^16, next-auth 5.0.0-beta.32, zod ^3.23.8. NO @modelcontextprotocol/sdk and NO mcp-handler. Owner approval needed to add `@modelcontextprotocol/sdk` (exact pinned version, at least 2 weeks old). Use its web-standard Streamable HTTP transport (stateless, JSON responses) inside an App Router route handler; do not add mcp-handler (Vercel-style assumptions; we are on Railway). Check zod v3 compatibility of the chosen SDK version.
8. src/proxy.ts matcher covers everything; routeFor() in src/lib/hosts.ts passes only /api/, /_next/, /m/ and dotted paths on gituas.com/hawalnoos.com. `/mcp`, `/mcp-oauth`, `/mcp-link` and `/.well-known/*` (no file extension) would fall into the generic host rules. E12 must add them as pass-through and test it (hosts tests exist).
9. AuditLog has actor enum, tenantId, action, metadata: use action `mcp.tool` with metadata {clientName, tokenId, tool, risk, ok}; reuse actor AI_CLAUDE (no enum change).

### Design summary
- Transport: Streamable HTTP, one route `src/app/mcp/route.ts` (POST for JSON-RPC; GET answers 405; DELETE ok). Stateless: each request is authenticated by its bearer token, builds a McpServer, handles one message, closes. `runtime = "nodejs"`, `dynamic = "force-dynamic"`. Tool results are compact JSON text plus one plain sentence (no ViewBlocks). Tool annotations set readOnlyHint / destructiveHint / openWorldHint.
- OAuth 2.1 (MCP authorization spec):
  - `GET /.well-known/oauth-protected-resource` (resource https://gituas.com/mcp, authorization_servers [https://gituas.com], scopes_supported) and the path form `/.well-known/oauth-protected-resource/mcp`.
  - `GET /.well-known/oauth-authorization-server` (issuer https://gituas.com, authorization_endpoint /mcp-oauth/authorize, token_endpoint /api/mcp/oauth/token, registration_endpoint /api/mcp/oauth/register, revocation_endpoint /api/mcp/oauth/revoke, response_types [code], grant_types [authorization_code, refresh_token], code_challenge_methods [S256] only, token_endpoint_auth_methods [none, client_secret_post]).
  - 401 from /mcp carries `WWW-Authenticate: Bearer resource_metadata="https://gituas.com/.well-known/oauth-protected-resource"`.
  - Dynamic Client Registration (RFC 7591): public clients; redirect URIs must be https, or http on localhost/127.0.0.1, or an app custom scheme; exact-match check at authorize; registration rate limited per IP; unused clients cleaned.
  - Authorization page on gituas.com (consent): uses the existing login (redirect to /login?next=...), shows client name, redirect host, scopes in plain words (read / post / reply / message), a workspace picker when the user has several, Allow / Deny. PKCE S256 required, `state` echoed, `resource` checked. One-time code, 60 s, bound to client, redirect_uri, challenge, user, tenant, scopes.
  - Tokens: opaque random 256-bit access (1 h) and refresh (30 d, rotated on use; reuse of an old refresh revokes the whole grant). Only SHA-256 stored. Bound to user + tenant + client + scopes. Role re-read from Membership on every request (a removed member loses access at once); must still pass can(role,'configure').
  - Revocation: RFC 7009 endpoint and a "Connected AI apps" list in Settings (name, last used, Disconnect); revoke-all on password change (sessionVersion bump).
- Personal API key fallback: Settings creates a key `gk_...` shown once, hashed, scoped, bound to one workspace, optional expiry, last-used time, revoke. Sent as `Authorization: Bearer gk_...`. Same limits as OAuth tokens, max 5 keys per workspace.
- Actor bridge (E4): `withActor({userId, tenantId, role, lang}, fn)` AsyncLocalStorage. `currentWorkspace()` and the `auth()` callers use it first. Only the MCP route sets it. Tool ctx via toolCtx(actor, {threadId: "mcp", attachments: [], review: false, deadline}).
- MVP tools (12), snake_case, English descriptions; untrusted customer text wrapped as data (wrapForModel):
  1. list_accounts (read): platform, account name, id, plan allowed vs connected.
  2. get_connect_link {platform}: personal one-time link (15 min) that connects that platform for THIS user and workspace; if the plan limit is full returns the limit and an Upgrade link instead.
  3. get_upload_link {kind: image|video}: personal link (15 min), mobile friendly page, gives back a media id.
  4. post_now (public) {platforms[], caption, media_id | media_url}: scope post; media_id must belong to the workspace; media_url must be https and pass type/size checks.
  5. schedule_post (public): same plus `when` ISO time, min 5 min ahead, max 30 days.
  6. list_scheduled_posts (read).
  7. list_comments (read, untrusted).
  8. reply_to_comment (outbound): scope reply; cleanOutbound applied; per-day cap.
  9. list_conversations (read, untrusted), optional `id` returns one thread (get_conversation folded in).
  10. send_message (outbound): scope message; WhatsApp 24 h window rules of writes-wa.ts unchanged; per-day cap.
  11. get_insights (read).
  12. list_media (read): media ids uploaded through links.
  Omitted in MVP: make_kurdish_captions (no such tool exists), make_picture/make_video (money), hide_comment, cancel_scheduled_post (add in v2), everything destructive or standing (disconnect_accounts, remove_all_products, set_autopilot, rules), billing, passwords, keys. The MCP never reaches billing, plans, tokens or deletion.
- Limits by risk (shared per workspace with the chat; extend budget.ts): reads rate limited 60/min per token; public tools share POSTS_PER_DAY (15); outbound new cap MCP_OUTBOUND_PER_DAY=40 plus 10/hour burst; every write also counts in ACTIONS_PER_DAY. A refused call returns a plain sentence and the remaining count. No AI cost is created by MCP in the MVP (the client's AI does the thinking). Writes accept optional `request_id`; same id within 10 min returns the first result (stops double posting on retries). Kill switch env MCP_ENABLED (default off), optional MCP_TENANTS allowlist for the first test.
- Audit: every write call writes AuditLog `mcp.tool`; Settings shows the last 20 actions from AI apps.
- Privacy line (owner pastes into privacy and data-deletion pages; legal pages are out of scope for agents): "If you connect Gituas to an AI app you choose (such as Claude or ChatGPT), the data its tools return, for example your comments and messages, is sent to that AI provider under that provider's own terms. You can disconnect it at any time in Settings." Also a short line on the consent page.
- Claude Skill / instructions doc (E11): docs/mcp/GITUAS-SKILL.md plus a public "Connect your AI" page (en/ku/ar): add the URL in Claude, ChatGPT, OpenCode, Claude Code (`claude mcp add --transport http gituas https://gituas.com/mcp`); rules for the AI: call list_accounts first, show the caption to the user before post_now, never invent links, ask for the upload link for videos, respect caps, never post without a clear ask.
- Security rules: tokens/codes/keys never logged or returned after creation; constant-time hash compare; exact redirect_uri match; no open redirect; no cookies accepted on /mcp (bearer only, so no CSRF); CORS `*` only on metadata, register, token, revoke; personal links HMAC-signed with a purpose label, hashed in DB, single use, 15 min, bound to userId+tenantId+purpose; link pages show which workspace they act for.

### Task table (phase E)
| id | title | status | tier | depends | phase |
|----|-------|--------|------|---------|-------|
| E1 | Schema (McpClient, McpAuthCode, McpGrant, McpApiKey, McpLink, McpMedia, additive) + token/PKCE lib | todo | opus | - | E |
| E2 | OAuth server: metadata x2, register, authorize logic, token (code + refresh rotation), revoke | todo | opus | E1 | E |
| E3 | Consent page + Settings "Connected AI apps" and API keys UI (ckb/ar/en) | todo | sonnet | E2, E10 | E |
| E4 | Actor bridge: withActor AsyncLocalStorage used by currentWorkspace and auth callers | todo | opus | - | E |
| E5 | MCP route /mcp (Streamable HTTP), bearer auth (token + API key), 401 header, scopes, rate limit, flags | todo | opus | E1, E2, E4, owner OK for dependency | E |
| E6 | Read tools: list_accounts, list_scheduled_posts, list_comments, list_conversations, get_insights, list_media | todo | opus | E5 | E |
| E7 | Write tools: post_now, schedule_post, reply_to_comment, send_message (scopes, caps, idempotency, audit) | todo | opus | E6, E8 | E |
| E8 | Personal links: get_connect_link, get_upload_link, signed one-time link lib, media ids, shared upload rules | todo | opus | E5 | E |
| E9 | Landing pages /mcp-link/connect and /mcp-link/upload (mobile, i18n) | todo | sonnet | E8, E10 | E |
| E10 | Copy: privacy line, consent texts, scope words, tool refusal sentences (ckb/ar/en) | todo | haiku | - | E |
| E11 | Docs: GITUAS-SKILL.md, SETUP.md, public "Connect your AI" page | todo | sonnet | E7 | E |
| E12 | Routing and hardening: hosts.ts pass-through, CORS, cleanup of expired codes/links, security tests, final review | todo | opus | E2, E5 | E |

Order: E1 + E4 + E10 parallel; E2; E5 (after owner approves the dependency and runs db push); then E3 + E6 + E8 parallel; E7 + E9; E11; E12 last (add the hosts.ts part early if testing needs it).

### Task briefs

#### E1 Schema and token library
Goal: additive Prisma models and `src/lib/mcp/tokens.ts` (randomToken, sha256hex, timing-safe compare, pkceS256Verify, scope parse/format, redirect_uri validator).
Models, all new tables: McpClient {clientId unique, name, redirectUris String[], createdAt, lastUsedAt}; McpAuthCode {codeHash unique, clientId, userId, tenantId, redirectUri, challenge, scopes, expiresAt, usedAt}; McpGrant {clientId, userId, tenantId, scopes, accessHash unique, refreshHash unique, accessExpiresAt, refreshExpiresAt, lastUsedAt, revokedAt}; McpApiKey {tenantId, userId, name, keyHash unique, prefix, scopes, expiresAt, lastUsedAt, revokedAt}; McpLink {tokenHash unique, purpose, userId, tenantId, payload Json, expiresAt, usedAt}; McpMedia {id, tenantId, userId, url, pathname, kind, createdAt}.
Files: prisma/schema.prisma, src/lib/mcp/tokens.ts, tests/mcp/tokens.test.ts.
Checks: 1) additive only, `npx prisma validate` and generate pass; 2) RFC 7636 PKCE vectors pass; 3) redirect validator rejects javascript:, non-localhost http, fragments; 4) only SHA-256 hex stored, raw tokens never; 5) tsc + vitest pass.
Must not change: existing models, auth.ts. Agent does not run db push.

#### E2 OAuth authorization server
Goal: src/app/.well-known/oauth-protected-resource/route.ts (and /mcp variant), src/app/.well-known/oauth-authorization-server/route.ts, src/app/api/mcp/oauth/{register,token,revoke}/route.ts, src/lib/mcp/oauth.ts (issueCode, exchangeCode, refresh, revoke).
Files: those plus tests/mcp/oauth.test.ts.
Checks: 1) metadata matches the design (S256 only); 2) code single use, 60 s, bound to client+redirect+challenge, wrong verifier gives invalid_grant; 3) refresh rotates and reuse of an old refresh revokes the grant; 4) register rejects bad redirect URIs and is rate limited; 5) responses never include hashes, errors are OAuth codes with no internals; 6) tokens bound to the chosen tenant and membership checked at issue.
Must not change: NextAuth config, login flow, existing /api/oauth/* platform connect.

#### E3 Consent page and Settings UI
Goal: src/app/mcp-oauth/authorize/page.tsx (login redirect with next, client, scopes in plain words, workspace picker, Allow/Deny via server action calling issueCode, redirect to client with code+state). Settings: "Connected AI apps" (list, last used, Disconnect), "API keys" (create shown once, revoke), last 20 AI actions.
Files: that page, src/app/app/settings additions, i18n ckb/ar/en, existing gm-* css.
Checks: 1) logged-out visitor goes to login and returns to the same authorize URL; 2) invalid client/redirect shows an error page and never redirects; 3) Deny returns error=access_denied; 4) Disconnect revokes at once (next MCP call 401); 5) i18n parity passes, RTL, 360 px.
Must not change: other settings sections, billing, auth.

#### E4 Actor bridge
Goal: src/lib/mcp/actor.ts exports withActor(actor, fn) and currentActor() (AsyncLocalStorage). currentWorkspace() (src/app/app/data.ts) and the other `await auth()` callers use the actor when set, building the same Workspace shape from Membership (role re-read from DB). The workspace cookie is ignored when an actor is set.
Files: src/app/app/data.ts, the 5 auth() callers (grep), src/lib/mcp/actor.ts, tests/mcp/actor.test.ts.
Checks: 1) no actor: identical behaviour, existing tests unchanged; 2) with actor, returns exactly that tenant and Membership role; 3) user without membership gives null; 4) two parallel withActor calls do not leak; 5) replyToCommentAction runs under withActor in a test with mocked db.
Must not change: session/JWT logic, cookies, any tool or UI behaviour.

#### E5 MCP route
Goal: src/app/mcp/route.ts (POST/GET/DELETE) with `@modelcontextprotocol/sdk` stateless Streamable HTTP JSON mode; src/lib/mcp/server.ts builds the McpServer with tools filtered by scopes and role; src/lib/mcp/auth.ts resolves bearer token or `gk_` key to {userId,tenantId,role,scopes}; rate limit 60/min per token; MCP_ENABLED/MCP_TENANTS flags; last-used update; WWW-Authenticate on 401.
Files: those, package.json (dependency only after owner OK), tests/mcp/route.test.ts.
Checks: 1) no token gives 401 with resource_metadata header; 2) expired, revoked, wrong-kind token gives 401; 3) initialize and tools/list work and list only tools allowed by scopes and role; 4) no request reaches a tool without an actor; 5) MCP_ENABLED unset gives 404; 6) cookies ignored.
Must not change: other routes, proxy rules (E12).

#### E6 Read tools
Goal: src/lib/mcp/tools/reads.ts: list_accounts, list_scheduled_posts, list_comments, list_conversations (+id), get_insights, list_media, each wrapping the existing chat read tool run(ctx,args) inside withActor, compact JSON, customer text wrapped as untrusted, size cut.
Files: src/lib/mcp/tools/reads.ts, tools/index.ts, tests.
Checks: 1) schemas reused from the chat tools, not copied; 2) output capped (about 20 KB), no tokens/secrets/internal ids the chat hides; 3) customer text marked untrusted; 4) tenant isolation test; 5) readOnlyHint set.
Must not change: chat tools' behaviour.

#### E7 Write tools
Goal: src/lib/mcp/tools/writes.ts: post_now, schedule_post, reply_to_comment, send_message. Flow: scope check, parse with the chat tool schema, tool.card() (refusals become plain tool errors), caps (POSTS_PER_DAY counter, new MCP_OUTBOUND_PER_DAY, ACTIONS_PER_DAY, hourly burst), idempotency by request_id, tool.execute() inside withActor, give back the cap on failure, AuditLog mcp.tool. media_id resolves through McpMedia (own tenant only); media_url must pass https + type/size checks.
Files: src/lib/mcp/tools/writes.ts, src/lib/mcp/limits.ts, budget.ts constants, tests.
Checks: 1) missing scope refuses with no write; 2) 16th post of the day refused with remaining count; 3) same request_id twice posts once; 4) cleanOutbound strips links/phones the user did not type, an audit row exists for every write; 5) failed publish gives the cap back; 6) destructive/standing/money tools are not registered (test lists tool names).
Must not change: chat guard.ts/confirm.ts behaviour, chat caps.

#### E8 Personal links and media ids
Goal: src/lib/mcp/links.ts (create/consume McpLink: HMAC-signed, hashed, 15 min, single use, bound to user+tenant+purpose); tools get_connect_link {platform} (accountRoom/accountUsage; full plan returns limit message and Upgrade link) and get_upload_link {kind}; /api/mcp/upload presigns an R2 PUT with the same rules as /api/app/upload (extract a shared limit function, behaviour unchanged) and on completion creates McpMedia and returns the media id.
Files: src/lib/mcp/links.ts, src/lib/mcp/tools/links.ts, src/app/api/mcp/upload/route.ts, shared helper extracted from src/app/api/app/upload/route.ts.
Checks: 1) link works once, expires after 15 min, wrong user/tenant rejected; 2) upload limits (type, size, files/day) identical to the app route; 3) media id resolves only for its tenant; 4) full-plan connect gives limit message and no link; 5) links never appear in logs or audit metadata.
Must not change: /api/app/upload responses, /api/oauth/* start/callback and return paths.

#### E9 Landing pages
Goal: src/app/mcp-link/connect/page.tsx (shows workspace + platform, continues through the existing /api/oauth/[provider]/start for the bound tenant, ends with "Return to your AI app and say done") and src/app/mcp-link/upload/page.tsx (big pick/take-photo button, progress, shows media id with copy, "tell your AI: uploaded").
Files: those pages + client components, i18n ckb/ar/en, css.
Checks: 1) works at 360 px and RTL; 2) expired or used link shows a friendly page with no data; 3) 100 MB video upload shows progress and succeeds (manual); 4) no hard-coded strings, parity passes; 5) no secret left in the URL after use.
Must not change: existing /app pages, OAuth return paths.

#### E10 Copy
Goal: ckb (Sorani), ar, en texts: privacy line, consent explanation, scope descriptions (Read your data / Create posts / Reply to comments / Send messages), tool refusal sentences, "return to your AI app" messages, Settings labels, as a keyed object for the i18n files, plus the exact privacy paragraph for the owner.
Files: src/lib/i18n/mcp-words.ts (follow the area-file pattern), tests/i18n parity.
Checks: 1) all keys in three languages; 2) natural Sorani, brand names unchanged; 3) privacy line says data goes to the AI the user chooses and can be disconnected; 4) no legal page edited; 5) parity passes.
Must not change: legal pages.

#### E11 Docs and Skill
Goal: docs/mcp/GITUAS-SKILL.md, docs/mcp/SETUP.md (Claude, ChatGPT, OpenCode, Claude Code, API key fallback), a public "Connect your AI" page in en/ku/ar following the site pattern, linked from footer and llms.txt.
Files: those and the site content registry.
Checks: 1) every tool listed with limits; 2) AI rules included (confirm captions, never invent links, upload link for videos, list_accounts first); 3) no real secrets in examples; 4) page builds, three languages, hreflang like other pages; 5) states what MCP cannot do.
Must not change: other site pages.

#### E12 Routing and hardening
Goal: hosts.ts routeFor passes /mcp, /mcp-oauth/*, /mcp-link/*, /.well-known/* on gituas.com (and moves them off hawalnoos.com); CORS on metadata/register/token/revoke; cleanup of expired McpAuthCode/McpLink on an existing cron; security test file; final review of the whole area.
Files: src/lib/hosts.ts, tests/mcp/security.test.ts, one existing cron route.
Checks: 1) hosts tests: gituas.com/mcp and /.well-known/oauth-authorization-server give `next`, www redirect keeps path; 2) a leaked code fails on reuse, wrong redirect, or missing verifier; 3) grep proves no token/hash/key is logged or returned; 4) two-tenant isolation test; 5) tsc, vitest, build pass.
Must not change: other host rules, newsroom behaviour.

### Owner blockers for Area E
1. Approve adding `@modelcontextprotocol/sdk` (exact pinned version; no mcp-handler).
2. prisma db push after E1 (six new tables, additive). Agent does not run it.
3. Paste the E10 privacy paragraph into the privacy and data-deletion pages (legal pages out of scope for agents).
4. Railway env: MCP_ENABLED=1 (optional MCP_TENANTS for the first test); confirm personal links may derive their HMAC key from the existing AUTH_SECRET with a purpose label.
5. Decide limits: outbound 40/day and 10/hour proposed, shared post cap 15/day, API keys max 5 per workspace, tokens 1 h access / 30 d refresh.
6. Confirm only roles with can(role,'configure') may authorize an AI app, and that the MVP covers shop workspaces only (newsroom hawalnoos.com excluded).
7. After deploy, real-client test: add https://gituas.com/mcp in Claude, ChatGPT (developer-mode connector; confirm Dynamic Client Registration is accepted) and OpenCode.


## Area F — No shops: an open AI world + new plans

Owner direction (2026-12-02): Gituas is no longer a "shop" product. A person signs up, connects Facebook Pages, Instagram, TikTok, YouTube, WhatsApp, and the AI (Gituas chat, or the user's own AI over MCP) does whatever they ask. No "create your shop" step, no shop wording. Products, orders and auto-replies stay as optional AI abilities. Revenue: (1) Gituas chat on our AI (later OpenRouter, user may switch model) sold as monthly plans with AI credits plus top-ups; (2) MCP users pay a small monthly price (their AI cost is not ours). Scope: Gituas only; newsroom (hawalnoos.com) gets no work and must not regress.

### F findings (Step 0, read-only)

1. Shop wording today (counts are lines matching shop/store/دووکان/متجر; rough, include some code identifiers):
   - i18n main dictionaries: en.ts 49, ckb.ts 46, ar.ts 48. Per-area files: chat.{en,ar}.ts 8 each, chat.ckb.ts 2, studio.* 4-5, wa.* 5-6, mcp-words.{en,ar,ckb}.ts 9 each (consent: "Shop", "Choose the shop", "You have no shop...", "connect X to this shop", "AI apps that can act on this shop's accounts"). chat-news.* is newsroom (leave).
   - Chat prompt: src/lib/chat/system.ts 11 hits. Line ~64 introduces "owners of shops, brands and creators"; line ~68 already tells the model to avoid the word "shop" for brand groups; a CREATOR branch (line ~28) already forbids orders/products talk. system-news.ts is newsroom (leave).
   - Public site: src/lib/site/chrome.ts 20, content/landing.json 12, pricing.ts 6 (SHOP_USD, SHOP_LIMITS, SHOP_ACCOUNT_CAP feed the public pricing table), llms.ts 4, seo.ts 4; guides/ has 0 literal hits (still check by meaning). Also src/app/llms.txt and llms-full.txt, welcome page, signup (product "shop" prop, t.auth.signup.subtitleShop / nameShop).
   - Billing: PLAN_LABEL (ckb/ar/en) MERCHANT "Merchant/بازرگان", PRO, MAX; billing page (src/app/app/billing/*) is per store; Invoice.product "SHOP" | "NEWS" | studio packs.
   - Flows: src/app/app/layout.tsx already silently claims a MERCHANT workspace for any account with no kind (claimKind(ws,"MERCHANT"), line ~43), so a normal sign-up never sees a kind choice. The only visible "create a shop" step is layout.tsx lines ~44-60 for a NEWS-only account (t.layout.createShop, createShopAction in src/app/app/shop-actions.ts -> ensureShop). ensureShop also runs from src/lib/mcp/consent.ts (AI-app consent for a new account); it names the workspace with a hard-coded Kurdish "My shop" and writes audit "shop.created". Other kindChosen users: src/app/app/data.ts, src/lib/workspace/pick.ts, src/lib/chat/probe.ts.
2. Internal model. Tenant = workspace/owner/members/limits owner (plan field is the NEWS TenantPlan; also chatAutonomy, unlimited, aiDailyCap, whatsappNumber, kind MERCHANT|NEWS, kindChosen). Store = one connected brand/page group: fbPageId, igUserId (unique), plan StorePlan + planPaidUntil, automation/reply caps, delivery, aiReplies/aiBrief, autopilot, video automation, WhatsApp number fields, relations to Product, PostAutomation, ConversationMessage, Invoice, OutboxJob, ShopRule, templates. 31 storeId references in the schema. OAuth tokens are OAuthCredential rows. AI metering is already per TENANT (Usage table: tenantId + month + metric, micro-USD; src/lib/ai/meter.ts; tenantLimits() sums the allowances of the tenant's stores). 47 files call currentWorkspace.
   - Verdict: deleting or renaming Store is not realistic (31 relations, webhooks keyed by page id, billing per store, Wayl invoices, generated Prisma client). Keep Store as an internal container, auto-created, never named "shop" in UI; keep kind MERCHANT in the DB (internal word only). Safest: hide, do not migrate.
   - Gap: the PLAN lives on Store, but the new plans are per person/workspace. The new "Gituas AI" and "MCP" plans must live on the Tenant (additive nullable columns), not on Store. tenantLimits() then adds the new plan's allowance next to existing store plans, so existing buyers keep exactly what they have.
3. Plans and billing today.
   - SHOP plans per store: MERCHANT $10, PRO $16, MAX $39 (SHOP_USD in src/lib/billing/prices.ts), charged in IQD via usdToIqd(price, USD_IQD_RATE default 1530, rounded to 250, Wayl min 1000). NEWS_USD LITE 16, MANUAL 101, AUTO 255, ENTERPRISE 614 (leave). UNLIMITED is a test-code plan, never sold.
   - SHOP_LIMITS (src/lib/shop/plans.ts): FREE aiUsd 0.08 (3 posts, 100 replies/day, 10 varies, no video/image); MERCHANT 1.25; PRO 2; MAX 7.5 with 5 of it Opus; videos/images per month per plan. The allowance is USD of model cost per workspace per month; chooseTier() (meter.ts) picks Opus or Haiku or null (rules fallback); OPTIONAL_SHARE 0.7 keeps 30 % for essential work; recordSpend() adds micro-USD after each call.
   - Checkout: src/app/api/billing/wayl/route.ts + startCheckout/confirmInvoice/expireOverdue (src/lib/billing/invoices.ts), Invoice(product string, plan string, amountIqd, storeId nullable). Product strings are free text, so "AI", "MCP", "CREDITS" need no enum change. A prepaid top-up precedent exists: STUDIO_PACKS (5k/10k/25k/50k IQD) and StudioWallet.
   - MCP counters: src/lib/mcp/limits.ts has only DAILY fences (shared with chat: 40 actions/day, 15 posts/day; outbound 40/day, 10/hour; MCP_CALLS_PER_MINUTE 60 in rate.ts; MCP_MAX_KEYS 5). There is NO monthly MCP action counter. A monthly one fits the existing Usage table (metric "mcp_action_month", month = monthKey()), incremented where a tool call is dispatched (src/lib/mcp/server.ts / tools/index.ts).
   - What changes: (a) "Gituas AI" plan line = tenant-level plan with included monthly AI USD (reuses the aiUsd/aiOpusUsd shape) + credit top-ups in a non-resetting balance (new Usage metric or small additive model), billed through new Invoice products; (b) "MCP" plan line = MCP Free (30 actions a month, owner proposal) and MCP Unlimited ($3-5/month), enforced as a monthly counter before the daily fences. MCP calls do not consume AI credits (the user's own AI pays for itself).
4. Chat-only shell. CHAT_ONLY (src/lib/chat/enabled.ts) already exists and is read in layout.tsx, face.ts, frame.tsx, nav.tsx, page.tsx, chat-shell.tsx (so A1 is done in code; the Phase 1 table still says missing, refresh it). To make it the default: flip the helper to on-unless CHAT_ONLY=0 (one line + tests), finish A2-A6 (entry lands in chat, classic only behind More, billing/plan/connect/legal/sign-out always reachable), keep CHAT_ONLY=0 as the kill switch for a deploy or two. Newsroom has its own shell and is not affected.

### Recommended approach
Keep Store and Tenant.kind internal; stop surfacing them. (1) Copy first: replace "shop/store" wording in UI, chat prompt, MCP consent, site, billing labels with neutral words (account, workspace, "your connected accounts", "Gituas AI"). (2) Auto-create the internal container silently (already so for new sign-ups via claimKind; make MCP consent and the newsroom-only branch do the same, no "create your shop" button, no hard-coded "My shop" name). (3) Add the new plan lines at Tenant level, additive schema only; existing Store plans untouched and still honoured. (4) Make the chat-only shell the default. (5) Reposition public pricing: a Gituas AI table + an MCP table; legacy shop plans shown only to people who already hold one.

### F task table

| id | title | status | tier | depends | phase |
|----|-------|--------|------|---------|-------|
| F-1 | Neutral wording in app UI dictionaries (en/ckb/ar main + chat/wa/studio): no shop/store in user-facing text | todo | haiku | - | F |
| F-2 | Chat system prompt + tool descriptions: open-world identity, products/orders as optional abilities | todo | sonnet | - | F |
| F-3 | MCP words + consent wording, ensureShop neutral (silent auto-create, neutral default name) | todo | sonnet | F-1 | F |
| F-4 | Entry flow: remove "create your shop" screen for newsroom-only accounts; sign-up copy "connect your accounts" | todo | sonnet | F-1 | F |
| F-5 | Public site copy: landing.json, chrome.ts, seo, llms.ts, llms*.txt, guides, welcome (en/ckb/ar) | todo | haiku | - | F |
| F-6 | CHAT_ONLY on by default (CHAT_ONLY=0 = kill switch), after A2-A6 | todo | sonnet | A2, A3, A4, A6 | F |
| F-7 | Schema (additive, nullable): Tenant gituasPlan/gituasPaidUntil, mcpPlan/mcpPaidUntil, credit balance (Usage metric or small AiCredit model) | todo | sonnet | owner prices | F |
| F-8 | Plan model + limits: AI plan table, tenantLimits() adds the tenant plan to store plans, meter spends allowance then top-up balance | todo | sonnet | F-7 | F |
| F-9 | Billing: Wayl checkout for products AI, MCP, CREDITS (invoice, confirm, expiry), top-up packs, FREE starter allowance | todo | sonnet | F-7, F-8 | F |
| F-10 | MCP monthly action counter and plan gate (Free 30/month, Unlimited), refusal sentence + upgrade link | todo | sonnet | F-7 | F |
| F-11 | Billing page + chat plan card: AI plans, credits left, top-up, MCP plan; legacy shop plans only for current holders | todo | sonnet | F-8, F-9, F-10, B5 | F |
| F-12 | Public pricing page + pricing.ts: AI and MCP tables, legacy plans hidden from new visitors | todo | sonnet | F-8, F-10 | F |
| F-13 | Copy for plan/credit/MCP-limit texts (ckb/ar/en) | todo | haiku | F-8, F-10 | F |
| F-14 | Regression pass: legacy holders unchanged, newsroom untouched, tests + build, grep for leftover shop words | todo | sonnet | all | F |

### F task briefs

F-1 Neutral wording in app dictionaries. Goal: no user-visible "shop/store/دووکان/متجر" in app UI; use "account", "workspace", "your accounts". Files: src/lib/i18n/{en,ckb,ar}.ts, chat.{en,ckb,ar}.ts, wa.*, studio.*. Checks: 1) tests/i18n parity passes; 2) grep of the three main files shows no shop words in values; 3) keys unchanged (only values) so no call site breaks; 4) Sorani and Arabic read naturally in RTL; 5) tsc clean. Must not change: chat-news.*, newsroom strings, key names, plan names on invoices already issued.

F-2 Chat prompt. Goal: src/lib/chat/system.ts describes Gituas as one AI that works on the user's connected social accounts; products, orders, buyer replies are "if the user uses them"; the creator-only branch is generalized (no assumption of selling). Files: system.ts, tool descriptions in src/lib/chat/tools/reads-accounts.ts, reads-coach.ts, reads-health.ts. Checks: 1) prompt has no "shop/store"; 2) tests/chat pass; 3) connect/plan/WhatsApp routing (B7) still works; 4) payments/passwords/deletion guard text intact. Must not change: system-news.ts, guard.ts, confirm flow.

F-3 MCP words and ensureShop. Goal: mcp-words.{en,ckb,ar}.ts say workspace/accounts, not shop; src/lib/shop/ensure-shop.ts keeps behaviour and DB values (kind MERCHANT, kindChosen true) but gets a neutral default name and audit text; consent.ts logic unchanged. Checks: 1) tests/mcp pass; 2) a brand-new account approving an AI app still gets a workspace; 3) mcp-words parity; 4) existing workspace names never renamed. Must not change: OAuth/consent security, scopes, newsroom desks.

F-4 Entry flow. Goal: layout.tsx NEWS-only branch no longer shows "create shop"; it silently ensures a workspace or shows a neutral "Open Gituas" button using the same action; signup labels neutral; no kind-choice UI anywhere. Files: src/app/app/layout.tsx, shop-actions.ts, src/app/signup/*, t.layout and t.auth.signup keys. Checks: 1) email sign-up lands in /app chat with no extra step; 2) a newsroom-only account reaches Gituas in one click; 3) users with both keep their switcher; 4) manual path sign-up -> connect card; 5) tests/lint pass. Must not change: newsroom sign-up, claimKind for NEWS, host rules.

F-5 Public site copy. Goal: landing, SEO, llms and guides describe an AI that runs your social accounts (and works with your own AI via MCP); shop at most as an example. Files: src/lib/site/chrome.ts, content/landing.json, guides, pricing.ts text, seo.ts, llms.ts, src/app/llms.txt, llms-full.txt, welcome page. Checks: 1) ckb/ar/en all updated; 2) site tests/lint pass; 3) no claim without a live feature; 4) legal pages untouched; 5) metadata and sitemap valid. Must not change: legal pages, hawalnoos content.

F-6 Chat-only default. Goal: chatOnly() true unless CHAT_ONLY=0. Files: src/lib/chat/enabled.ts + tests. Checks: 1) unit test for unset/1/0 and CHAT_ENABLED=0; 2) /app lands in chat; 3) billing, plan, connect, legal, sign-out reachable (A6); 4) classic pages open from More; 5) newsroom shell unchanged. Must not change: classic routes and OAuth return paths; role gate.

F-7 Schema. Goal: additive nullable columns or one new model. Files: prisma/schema.prisma. Checks: 1) all new fields nullable or defaulted; 2) prisma validate + generate ok; 3) no existing column touched; 4) owner runs db push. Must not change: Store.plan, Tenant.plan, Invoice shape (product stays a string).

F-8 Plan model and limits. Goal: AI plan table (code, monthly aiUsd, opus part, USD price) in src/lib/billing/prices.ts + src/lib/shop/plans.ts; tenantLimits() adds the tenant plan on top of store plans; meter.ts spends the monthly allowance first, then the top-up balance; essential/optional split kept. Checks: 1) a tenant with only legacy store plans gets identical limits to today (snapshot test); 2) economics test (src/lib/billing/economics.ts) extended so every AI plan keeps margin at full use; 3) top-up balance never negative; 4) FREE starter allowance applies once; 5) Opus part obeys AI_OPUS_ENABLED. Must not change: UNLIMITED code accounts, newsroom ai-budget.

F-9 Billing. Goal: checkout for products AI (monthly), MCP (monthly), CREDITS (pack). Files: src/app/api/billing/wayl/route.ts, src/lib/billing/invoices.ts, prices (usdToIqd). Checks: 1) paid webhook sets tenant plan and paid-until (PERIOD_DAYS) or adds credits exactly once (idempotent on re-delivery); 2) expiry returns the tenant to Free without touching store plans; 3) tests/billing per product; 4) test vs live env respected. Must not change: SHOP/NEWS/STUDIO flows, signature check, existing invoices.

F-10 MCP monthly counter. Goal: before each MCP tool call take one from Usage metric mcp_action_month; Free = 30/month, Unlimited = no monthly cap (daily fences stay); refusal sentence says what happened and links to the plan page. Files: src/lib/mcp/limits.ts, server.ts or tools/index.ts, mcp-words.*. Checks: 1) the 31st call in a month is refused with the sentence; 2) failed calls give the place back (like giveBackSlots); 3) Unlimited tenant not capped monthly; 4) which calls count (all or writes only) follows the owner decision; 5) tests/mcp pass. Must not change: OAuth, scopes, daily fences, existing grants.

F-11 Billing page and chat plan card. Goal: one plan screen: AI plans, credits used/left, top-up buttons, MCP plan; legacy shop plans listed only for tenants that hold one. Files: src/app/app/billing/*, chat plan card (B5), t.billing keys. Checks: 1) a legacy payer still sees and can renew their plan; 2) a new account sees only the new lines; 3) credit numbers match allowanceOf(); 4) mobile and RTL; 5) chat never takes payment, only links. Must not change: payment handling in chat, Wayl return URLs.

F-12 Public pricing. Goal: pricing page and src/lib/site/pricing.ts show AI and MCP tables from the same constants as billing. Checks: 1) no hard-coded price in copy; 2) three languages; 3) legacy plans not shown to anonymous visitors; 4) seo/llms prices consistent; 5) site tests pass. Must not change: newsroom pricing.

F-13 Plan copy. Goal: names, descriptions, "credits left", "top up", "MCP limit reached" in ckb/ar/en. Checks: parity tests; no shop word; short sentences; PLAN_LABEL/_AR/_EN extended for new codes. Must not change: existing label keys.

F-14 Regression pass. Goal: prove nothing legacy broke. Checks: 1) vitest, tsc and npm run build clean; 2) a legacy MERCHANT/PRO/MAX store gets the same limitsOf output; 3) newsroom smoke (sign-in, desk, billing) unchanged; 4) grep finds no shop/store in user-facing strings; 5) no data deleted, no column dropped. Must not change: anything outside the fixes found.

Global must-not-change for all F tasks: existing paid users keep their plan and expiry; no data deletion or column drop; newsroom/hawalnoos untouched; legal pages untouched; schema additive and nullable; the agent does not run db push, git push or deploy.

### Owner decisions for Area F
1. Exact Gituas AI plans: names, USD price, included AI USD per plan. Starting point from today's numbers: $10 -> $1.25 AI, $16 -> $2, $39 -> $7.5 (Opus part $5). Keep these three prices or a new ladder? Which plan, if any, includes Opus?
2. Credit top-up pack sizes and prices (e.g. $5, $10, $25), the margin (OPENROUTER_MARGIN is already planned in C4), and whether top-up credit expires (recommend: never, or 12 months).
3. FREE allowance for a new account (today 0.08 USD of AI per workspace): keep, raise, or trial-only?
4. MCP: confirm Free = 30 actions/month; which calls count (reads too, or only writes/posts); Unlimited price ($3, $4 or $5); keep the daily safety fences (40 actions, 15 posts) on Unlimited.
5. Existing shop plan buyers (MERCHANT $10, PRO $16, MAX $39): recommend they keep plan and expiry untouched and renew as today; hidden from new buyers; optionally migrate to the nearest AI plan at renewal. Decide: grandfather forever, or migrate at renewal?
6. Do legacy features (automation, autopilot, video, studio) become part of the AI plans, or stay behind the old plans only?
7. Account caps (SHOP_ACCOUNT_CAP 2/5/15): keep as account safeguards, or tie to the new plans?
8. Currency: keep IQD checkout via Wayl at USD_IQD_RATE for everyone (including international users), or add a card provider later?
9. Go-ahead to make CHAT_ONLY the default, and whether the word "shop" may remain anywhere (e.g. a use-case page on the website).

## Owner decisions for F-7..F-13 (approved 2026-12-02)
- AI plans (monthly, USD, charged in IQD via Wayl at USD_IQD_RATE): FREE = one-time starter credit $0.25; BASIC $9 = $4 AI credit/month; PRO $19 = $10/month; MAX $39 = $25/month. Opus part follows AI_OPUS_ENABLED.
- Top-up packs $5 / $10 / $25, never expire; spent only after the monthly allowance. AI cost is billed to the user at cost +30 %.
- MCP: FREE = 30 write actions per calendar month (reads free, not counted); UNLIMITED $4/month. PRO and MAX include MCP Unlimited. Daily fences (15 posts/day, 40/10 outbound, 60 calls/min) stay for everyone.
- AI and MCP plans are separate products. Existing shop-plan holders keep their plan until it ends (grandfathered, renewable); new accounts never see shop plans.
- Connected-account caps 2 / 5 / 15 (FREE+BASIC / PRO / MAX).
- Payment: Wayl IQD now; a card provider later (out of scope).
