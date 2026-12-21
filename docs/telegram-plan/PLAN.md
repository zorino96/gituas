# Telegram integration, Phase 1: PLAN

Read CONTEXT.md first. Every task = one agent = one commit (`TG<n>: ...` + `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`). Files owned are disjoint between tasks of the same wave. A task may READ any file but EDITS only the files it owns. Nothing deploys, nothing runs against production.

Phase 1 scope: a shop pastes a BotFather token in the Telegram screen; we `getMe`, store the token encrypted, `setWebhook` with a random secret; buyers' private messages (text, photo, voice, document) land in `ConversationMessage` and go through the SAME `processMessage` pipeline as WhatsApp/Messenger (plan allowance, bot rest, sold-out, needs_you, daily cap); the owner answers from a Gituas Telegram inbox screen, which also starts the 30-minute bot rest.

## Task table

| id | title | tier | model | effort | depends | files owned |
|----|-------|------|-------|--------|---------|-------------|
| TG1 | Schema (additive), apply script, flag helper | easy | haiku | medium | - | `prisma/schema.prisma`, `scripts/apply-telegram.sql`, `src/lib/telegram/flag.ts`, `tests/telegram/flag.test.ts` |
| TG2 | Bot API client (getMe, setWebhook, deleteWebhook, getFile, error classifier) | medium | sonnet | high | TG1 | `src/lib/telegram/api.ts`, `tests/telegram/api.test.ts` |
| TG3 | Update parser (`parseTgUpdate`) | medium | sonnet | high | TG1 | `src/lib/telegram/parse.ts`, `tests/telegram/parse.test.ts` |
| TG4 | Sender: `sendTgMessage` (text, buttons, photo) + failure mapping | medium | sonnet | high | TG2 | `src/lib/telegram/send.ts`, `tests/telegram/send.test.ts` |
| TG5 | Connect/disconnect core + token lookup + secret check | hard | sonnet | high | TG2 | `src/lib/telegram/account.ts`, `tests/telegram/account.test.ts` |
| TG6 | Shared send path: `ShopPlatform`, `accountFor`, `sendDm`, outbox skip lines | hard | sonnet | high | TG4, TG5 | `src/lib/shop/webhook-parse.ts` (type line only), `src/lib/shop/meta-client.ts`, `src/lib/shop/outbox.ts`, `tests/telegram/shared-send.test.ts` |
| TG7 | Voice and files: `tg` voice source, media copy, forget | medium | sonnet | high | TG2, TG5 | `src/lib/shop/voice-note.ts`, `src/lib/shop/forget.ts`, `src/lib/telegram/media.ts`, `tests/telegram/voice-media.test.ts` |
| TG8 | Webhook route `/api/webhooks/telegram/[botId]` | hard | sonnet | high | TG3, TG5, TG6, TG7 | `src/app/api/webhooks/telegram/[botId]/route.ts`, `tests/telegram/route.test.ts` |
| TG9 | Pipeline audit for Telegram (read-first), minimal patch only if needed | hard | sonnet | high | TG6 | `tests/telegram/pipeline.test.ts`, and `src/lib/shop/pipeline.ts` ONLY if the audit proves it necessary |
| TG10 | Connect UI pieces: words (en/ckb/ar), connect card, connect/disconnect actions | medium | sonnet | high | TG5, TG7 | `src/lib/i18n/telegram.en.ts`, `telegram.ckb.ts`, `telegram.ar.ts`, `src/lib/i18n/telegram.ts`, `src/app/app/telegram/connect-card.tsx`, `src/app/app/telegram/actions.ts`, `tests/telegram/actions.test.ts` |
| TG11 | Inbox pieces: thread list, thread view, owner reply action (starts bot rest) | hard | sonnet | high | TG4, TG6, TG10 | `src/app/app/telegram/inbox.tsx`, `src/app/app/telegram/thread.tsx`, `src/app/app/telegram/inbox-actions.ts`, `tests/telegram/inbox-actions.test.ts` |
| TG12 | Telegram page + nav entry + Settings hint, all flag-gated | medium | sonnet | medium | TG10, TG11 | `src/app/app/telegram/page.tsx`, `src/app/app/nav.tsx` |
| TG13 | Final verification (tsc, full vitest, eslint, flag-off proof, `ship --check` report) | medium | sonnet | high | all | no source edits except tiny fixes it reports; `tests/telegram/flag-off.test.ts` |

Waves (parallel inside a wave): W0 = TG1. W1 = TG2, TG3. W2 = TG4, TG5. W3 = TG6, TG7. W4 = TG8, TG9, TG10. W5 = TG11. W6 = TG12 (TG12 and TG8 may overlap). Final W7 = TG13. (TG2 must finish before TG4/TG5; TG6 needs both TG4 and TG5; TG10 needs TG5 and TG7; TG11 needs TG6 and TG10.)

Phase 2 (list only, no briefs): (a) channel posting and scheduling (bot as channel admin, `sendMessage/sendPhoto/sendVideo` to `@channel` or `-100...`, schedule in the composer, new Platform use `TELEGRAM` in PlatformPost/ScheduledPost); (b) Telegram Business connected bots (`business_connection`, `business_message`, replies with `business_connection_id`, 24 h `can_reply` window, owner-typing visible so bot rest works like WhatsApp, `missed.ts` catch-up for TELEGRAM); (c) MCP and owner-chat tools (`list_accounts`/`list_conversations`/`send_message` gain telegram, new tools appended at the END of `mcpTools`, MCP pin fixtures deliberately updated, refresh-step text in an old tool result per AGENTS.md); (d) `/start <product>` deep-link product binding and order links `t.me/<bot>?start=...`; (e) groups, edited messages, stickers/video storage, owner rules `PLATFORMS`, Brand/profile (`setMyName`, `setMyDescription`, commands menu); (f) account cap decision (`COUNTED`), billing copy, public site/SEO pages; (g) `getWebhookInfo` health card and auto re-set of webhook.

## Owner blockers (separate from tasks; the orchestrator or owner does these)

1. Run `scripts/apply-telegram.sql` on production Supabase BEFORE `npm run ship` (otherwise `checkSchema` fails the ship, and the code cannot write the new enum value). It is idempotent and additive: two `ALTER TYPE ... ADD VALUE IF NOT EXISTS`, three `ADD COLUMN IF NOT EXISTS`, one unique index. Safe while the ad runs (existing rows and code unaffected).
2. Ship with the flag OFF first (`npm run ship -- --check`, then `npm run ship`). Proof of no change: the live site and WhatsApp/Messenger webhooks behave as before; `/api/webhooks/telegram/123` returns 404.
3. Set `TELEGRAM_ENABLED=1` on Railway (service `web`) only after the ad rush, and optionally `TELEGRAM_TENANTS=<owner tenantId>` for a first test.
4. The owner creates a test bot with @BotFather and pastes its token once to verify end to end (agents never receive or print a real token).
5. Confirm `NEXT_PUBLIC_APP_URL` is `https://gituas.com` in production (webhook URL is built from it; Telegram needs HTTPS on 443).
6. Decide later: account cap for Telegram bots, Telegram wording on the public site, Business bots (Phase 2).

## Common rules for every brief

- Read only the slices you need. Follow existing code style (look at the WhatsApp twin file named in the brief). Comments explain WHY, short, English, like the neighbours.
- Every new function that touches the network takes the bot token as a parameter and never logs it. No secrets in `lastError`, `opsLog`, console or tests (use `"123:TEST"`).
- Flag-off must be provable: no new import side effects, no work at module load, new code paths unreachable unless `platform === "TELEGRAM"` / `telegramEnabled()`.
- Acceptance commands run from the repo root `C:/Users/Zorin/Desktop/gituas`. `npx tsc --noEmit` must print nothing at the end of every task.
- If something in the brief contradicts the code you read, STOP and report the difference in your final message; do not improvise a broader change.

---

## TASK BRIEFS

### TG1: Schema (additive), apply script, flag helper
Goal: the database and flag foundation, nothing else.
Steps:
1. `prisma/schema.prisma`: add `TELEGRAM` as the LAST value of `enum OAuthProvider` (~line 631) and of `enum Platform` (~line 651). Do not reorder.
2. In `model Store` (near `waPhoneNumberId`, ~line 998) add, with `///` comments like the neighbours: `tgBotId String? @unique`, `tgBotUsername String?`, `tgWebhookSecretHash String?` (sha256 hex of the secret; the secret itself is never stored).
3. Create `scripts/apply-telegram.sql` (idempotent, commented like `scripts/apply-tiktok-ads-enum.sql`): `ALTER TYPE "OAuthProvider" ADD VALUE IF NOT EXISTS 'TELEGRAM';` and the same for `"Platform"` as separate statements; `ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "tgBotId" TEXT, ADD COLUMN IF NOT EXISTS "tgBotUsername" TEXT, ADD COLUMN IF NOT EXISTS "tgWebhookSecretHash" TEXT;`; `CREATE UNIQUE INDEX IF NOT EXISTS "Store_tgBotId_key" ON "Store"("tgBotId");` Check the real table/column naming used by Prisma for `Store` (look at another apply script) and match it exactly. Header comment: "Owner/orchestrator runs this before the deploy; the agent did not."
4. `src/lib/telegram/flag.ts`: `telegramEnabled()` and `telegramEnabledFor(tenantId)` exactly as CONTEXT section 4. Pure, reads `process.env` at call time (not module load).
5. `tests/telegram/flag.test.ts`: unset=off, "0"=off, "1"=on, tenant list allows/denies, empty list allows all.
6. Run `npx prisma generate`.
Files: only the four listed. Do NOT run the SQL, do NOT run `prisma db push`.
Acceptance:
- `npx prisma validate` passes.
- `npx prisma generate && npx tsc --noEmit` prints no errors.
- `npx vitest run tests/telegram/flag.test.ts` passes.
- `git diff --stat` shows only the 4 owned files (generated client is gitignored; verify).
- `grep -c TELEGRAM prisma/schema.prisma` = 2.
Must NOT change: any existing model, field, enum order, index or default.

### TG2: Bot API client
Goal: one small typed wrapper for Telegram HTTP calls, used by every other Telegram file.
Steps in `src/lib/telegram/api.ts`:
1. `tgCall<T>(token, method, body?, opts?: {timeoutMs?})`: `fetch("https://api.telegram.org/bot"+token+"/"+method, {method:"POST", headers JSON, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000)})`. Return `{ok:true,result:T} | {ok:false, status:number, code:number, description:string, retryAfter?:number}`. Never throw; network errors return `{ok:false,status:0,code:0,description: <short, token-free message>}`.
2. `tgFailure(res): MetaFailure` (import type from `@/lib/shop/meta-errors`): 401 -> `token`; 403 -> `gone`; 400 with description matching /chat not found|user not found|PEER_ID_INVALID/i -> `gone`; 400 /too long/i -> `too_long`; 429 -> `rate`; status 0 or 5xx -> `other`; default `other`. Also `tgErrorText(res)` = `"${code} ${description}"` sliced to 300 chars, guaranteed free of the token (replace any occurrence of the token string).
3. Thin helpers: `getMe(token)` -> `{id:string, username:string|null}`; `setWebhook(token, {url, secret, allowedUpdates})` (default allowed `["message","callback_query"]`, `max_connections: 40`, `drop_pending_updates: false`); `deleteWebhook(token, dropPending=false)`; `getWebhookInfo(token)` (url, last_error_message, pending_update_count); `getFileInfo(token, fileId)` -> `{path, size|null}`; `fileUrl(token, path)`; `answerCallbackQuery(token, id)`; `sendChatAction(token, chatId)`.
4. Telegram `id` values may exceed 2^31: carry ids as strings in our types.
5. Tests: stub `fetch`; cases for ok, 401, 403 blocked, 429 with `parameters.retry_after`, 400 too long, network throw, token never appears in the returned error text, URL is built correctly.
Files: the two owned. No other file imports from it yet.
Acceptance: `npx vitest run tests/telegram/api.test.ts`; `npx tsc --noEmit`; `npx eslint src/lib/telegram/api.ts tests/telegram/api.test.ts`; grep shows no `console.log`.
Must NOT change: `src/lib/shop/meta-errors.ts` (import only).

### TG3: Update parser
Goal: pure function, no I/O, turning a Telegram `Update` into what the webhook route needs.
Steps in `src/lib/telegram/parse.ts`:
1. Export `type TgEvent = { kind:"dm"; updateId:number; chatId:string; messageId:string /* "chatId:message_id" */; senderName:string|null; handle:string|null /* "@username" or null */; lang:string|null; text:string /* "[audio]" for voice */; payload:string|null; audioRef:string|null /* "tg-file:<file_id>" */; media: {type:"image"|"document"; fileId:string; mime:string|null; name:string|null; size:number|null}|null; callbackQueryId:string|null; startParam:string|null }`.
2. `parseTgUpdate(update: unknown): TgEvent | null` (never throws on junk). Rules: only `message` and `callback_query` with `chat.type === "private"` and `from.is_bot !== true`; ignore edited_message, business_*, channel_post, groups. Text: `message.text`, else `message.caption`, else "" (photo/document without caption -> text `"[photo]"` / `"[document]"` so the pipeline has content; define constants). Voice or audio -> text `"[audio]"` (exact string the pipeline expects), `audioRef = "tg-file:"+file_id`. Photo: choose the largest by `file_size` else by `width*height`. Document: keep mime and name. Sticker/video/location/contact: text `"[sticker]"`, `"[video]"`, etc., `media` null, never fails. `/start` alone: `text:"/start"`, `startParam:null`; `/start abc_1`: `text:"/start"`, `startParam:"abc_1"` (also strip `@botname` suffix on commands). Callback query: `payload = data`, `text` = data's tap text if you can import `tapText` from `@/lib/shop/quick-replies` (read it first; if the signature does not fit, set text to the button label found in `callback_query.message.reply_markup` or `data`), `messageId = chatId+":cb:"+callback_query.id`, `callbackQueryId = id`.
3. `messageId` MUST be `${chat.id}:${message_id}` (per-chat uniqueness).
4. Tests (`tests/telegram/parse.test.ts`) with realistic JSON fixtures for: text, /start, /start payload, photo (3 sizes), voice, document, sticker, callback_query, group message (null), bot sender (null), edited_message (null), garbage inputs (null, number, {}), huge ids as numbers up to 2^53.
Acceptance: `npx vitest run tests/telegram/parse.test.ts`; `npx tsc --noEmit`; eslint on the two files.
Must NOT change: `src/lib/shop/webhook-parse.ts` (import only if needed).

### TG4: Sender
Goal: send what the pipeline's outbox produces to a Telegram chat; same contract as `sendWaMessage`.
Steps in `src/lib/telegram/send.ts`:
1. `sendTgMessage(token, chatId, message: MetaMessage): Promise<SendResult>` (types from `@/lib/shop/meta-client` and `@/lib/shop/meta-errors`; look at `src/lib/whatsapp/send-core.ts` for the twin). Mapping: `{text, quick_replies}` -> `sendMessage` with `reply_markup.inline_keyboard` (one button per row, `callback_data` = payload, only if payload byte length <= 64, otherwise drop that button and still send the text); `wa_buttons` ignored (Telegram never gets them but be safe); `{attachment:{type:"image",payload:{url}}}` -> `sendPhoto` with `photo:url`; generic template -> one `sendPhoto` per element if it has an image url + caption (title, subtitle, buttons as url buttons), else text. Plain text, NO parse_mode.
2. Text over 4096 chars: return `{ok:false, failure:"too_long", error:"text > 4096"}` WITHOUT calling the API (owner words are never cut), exactly like the outbox expects. Photo caption over 1024: send photo then the full text as a second message.
3. Success: `{ok:true, id: String(result.message_id), recipientId: chatId}`. Failure: `{ok:false, failure: tgFailure(res), error: tgErrorText(res)}`. A 429 puts `retry_after=<n>` in the error text. Network failure/timeouts after send: `failure:"other"` (so `isUnknownDelivery` stops a resend).
4. `sendTgOwnerText(token, chatId, text)` convenience for the inbox reply (calls the same path).
5. Tests: text ok, buttons mapped, long payload dropped, too long, 403, 401, 429 text, network throw, photo URL.
Acceptance: `npx vitest run tests/telegram/send.test.ts`; `npx tsc --noEmit`; eslint on both files.
Must NOT change: `meta-client.ts` (TG6 wires it).

### TG5: Connect/disconnect core
Goal: all account logic in plain functions (no UI), reused by actions and tests.
Steps in `src/lib/telegram/account.ts`:
1. `connectBot(storeId, tenantId, rawToken)`: trim; validate shape `/^\d{5,16}:[A-Za-z0-9_-]{30,50}$/` (reject early with a code, not the token); `getMe`; refuse if `Store.tgBotId` of ANOTHER store already equals this bot id (code `bot_in_use`; one bot = one store); generate `secret = randomBytes(32).toString("hex")`; build `url = ${process.env.NEXT_PUBLIC_APP_URL}/api/webhooks/telegram/${botId}` (refuse with code `no_origin` if unset or not https); `setWebhook`; ONLY if setWebhook ok: upsert `OAuthCredential` (`provider:"TELEGRAM"`, `providerAccountId: botId`, `providerAccountName: "@"+username`, `tokenEncrypted: vaultEncrypt(token)`, `scopes: []`, no expiry) and update Store `tgBotId, tgBotUsername, tgWebhookSecretHash: sha256hex(secret), webhooksAt: new Date()`. Do NOT touch `pausedReason`. On any failure after setWebhook succeeded, call `deleteWebhook` best-effort. Return `{ok:true, botId, username} | {ok:false, code, message}` where codes are machine strings (`bad_token`, `bad_format`, `bot_in_use`, `webhook_failed`, `no_origin`, `flag_off`).
2. `disconnectBot(storeId, tenantId)`: `deleteWebhook` (best effort), delete that credential, clear the three Store columns and RETURN the old bot id (the caller, TG10, then calls `forgetStoredMessages`, because that type is widened in TG7 which depends on this task: no circular dependency). Never touch other platforms' columns.
3. `tgTokenFor(store: {tenantId; tgBotId: string|null}): Promise<string|null>`: find credential (`provider:"TELEGRAM"`, `providerAccountId: tgBotId`), `vaultDecrypt`; null on missing/decrypt error. Never throws.
4. `secretMatches(header: string|null, hashHex: string|null): boolean`: sha256 of header, `timingSafeEqual` with the stored hash; false on null/length mismatch.
5. Everything first checks `telegramEnabled()` (returns `flag_off`).
6. Tests with mocked db, vault and fetch: happy path, bad token (getMe 401), bot in use, setWebhook failure leaves DB untouched, disconnect, `secretMatches` true/false/null, token never in any returned message.
Acceptance: `npx vitest run tests/telegram/account.test.ts`; `npx tsc --noEmit`; eslint.
Must NOT change: `src/lib/oauth/*`, `src/lib/vault.ts` (import only).

### TG6: Shared send path (the delicate task)
Goal: make an outbox job for a TELEGRAM message send through `sendTgMessage` and fail without ever pausing other platforms.
Steps (each edit is a small additive branch):
1. `src/lib/shop/webhook-parse.ts`: change ONLY line 5 to `export type ShopPlatform = MetaPlatform | "WHATSAPP" | "TELEGRAM";` Then run `npx tsc --noEmit`: fix every NEW error with the smallest additive change (typically a `Record<ShopPlatform,...>` or ternary) only inside files you own; if a file you do not own breaks, report it, do not edit it.
2. `src/lib/shop/meta-client.ts`: `accountFor` store param type gets optional `tgBotId?: string | null`; for `platform === "TELEGRAM"` return `{platform, accountId: store.tgBotId, token: await tgTokenFor(store)}` or null (use `tgTokenFor` from TG5; keep the existing three branches byte-identical, put the Telegram branch FIRST and return early). `sendDm`: add as the first line `if (acc.platform === "TELEGRAM") return sendTgMessage(acc.token, recipientId, message);`. `StoreAccount.platform` is already `ShopPlatform`. Check `base()`/`url()` are never reached with TELEGRAM (comment-only paths): add nothing there.
3. `src/lib/shop/outbox.ts`: add `tgBotId: true` to the store `select` (line ~60). Right after the WhatsApp line (~103): `if (!acc && platform === "TELEGRAM") return void (await skip("telegram_disconnected"));` and next to the WhatsApp token line (~125): `if (r.failure === "token" && platform === "TELEGRAM") return void (await skip(\`token: ${r.error}\`.slice(0, 300)));`. These must come BEFORE the generic `pausedReason = "token"` branch so a dead bot token can never pause Facebook/Instagram/WhatsApp. Verify by reading the 30 lines around each edit.
4. Tests `tests/telegram/shared-send.test.ts`: (a) `sendDm` with a TELEGRAM account calls `fetch` to api.telegram.org and never to graph.facebook.com; (b) `sendDm` with FB/IG/WA accounts behaves as before (existing tests already cover; add one smoke); (c) `runJob` for a TELEGRAM job with no credential ends `SKIPPED telegram_disconnected` and `db.store.update` is NOT called with `pausedReason`; (d) TELEGRAM job with a 401 ends SKIPPED, no `pausedReason` write; (e) a FB job with a token failure still sets `pausedReason` (regression guard).
Acceptance: `npx vitest run tests/telegram/shared-send.test.ts tests/shop tests/whatsapp`; `npx tsc --noEmit` clean; `git diff -U0 src/lib/shop` shows only additive lines (no deletions except the one type line replaced); eslint on changed files.
Must NOT change: any existing branch's behaviour, the Graph code, `pipeline.ts`, the WhatsApp lines.

### TG7: Voice, files, forget
Goal: Telegram voice notes get transcribed like WhatsApp ones, photos/documents are kept, disconnect forgets messages.
Steps:
1. `src/lib/shop/voice-note.ts`: extend `VoiceSource` with `{ kind: "tg"; fileId: string }`; `StoreRow` gains optional `tgBotId?: string | null`; in `download()` handle `src.kind === "tg"` FIRST: `token = await tgTokenFor(store)`, `getFileInfo` (reject when size > `STT_MAX_BYTES` or > 20 MB), fetch `fileUrl` with timeout, `readCapped`, mime `audio/ogg` (voice) unless the API says otherwise. Keep the existing `url` and `wa` code paths byte-identical (the current second line `accountFor(store,"WHATSAPP")` stays for `wa`). Add `TG_AUDIO_REF = "tg-file:"`, `tgAudioRef(fileId)`, extend `voiceSourceOf` to recognise it (regex `^[\w-]{1,200}$`), and add `tgBotId: true` to the two store `select`s that feed `StoreRow` (voice-note.ts ~125 and `downloadVoiceOf`). The gating (`voiceNoteAllowed`, daily count, credit charge, refund) is platform independent: do not copy or change it.
2. `src/lib/shop/forget.ts`: `MessagePlatform` += `"TELEGRAM"`; map to provider `TELEGRAM` and the store slot `tgBotId` exactly as WHATSAPP is mapped (read lines 7-30 first).
3. `src/lib/telegram/media.ts`: `storeTgMedia(messageId, storeId, media)` modelled on `storeWaMedia` in `src/lib/whatsapp/media.ts` (read it and `WA_MEDIA_CAPS`): download via `getFileInfo`+`fileUrl` (max 5 MB image, 15 MB document, 20 MB hard), sniff with `looksLike`, copy to our storage with the same helper WhatsApp uses, record the same way the inbox expects it (read how `storeWaMedia` records; mirror it). Never throws; returns void. Respect `WA_MEDIA_BUDGET_MS`-style total time budget (40 s).
4. Tests `tests/telegram/voice-media.test.ts`: tg source downloads with mocked fetch and the token never appears in calls except the Telegram host; `voiceSourceOf("tg-file:abc")`; `voiceSourceOf` for wa/url unchanged; `forgetStoredMessages` with TELEGRAM; too-big file returns null; `storeTgMedia` swallows errors.
Acceptance: `npx vitest run tests/telegram/voice-media.test.ts tests/shop tests/whatsapp`; `npx tsc --noEmit`; eslint on changed files; `git diff -U0` shows only additions.
Must NOT change: the `url`/`wa` download behaviour, charge/refund logic, `src/lib/whatsapp/*`.

### TG8: Webhook route
Goal: receive Telegram updates safely and feed the pipeline.
Steps in `src/app/api/webhooks/telegram/[botId]/route.ts` (read the Next 16 dynamic-route params signature in `node_modules/next/dist/docs/` first; `params` may be a Promise):
1. `export const runtime = "nodejs"; export const maxDuration = 60;`. `GET` returns 404. `POST`:
   a. `if (!telegramEnabled()) return new Response(null, {status: 404})` (first line, before reading the body).
   b. `botId` from params must match `/^\d{3,20}$/`; find `db.store.findUnique({ where: { tgBotId: botId }, select: {id, tenantId, tgBotId, tgWebhookSecretHash, automationEnabled} })`; not found -> 404.
   c. `secretMatches(req.headers.get("x-telegram-bot-api-secret-token"), store.tgWebhookSecretHash)`; false -> `opsLog("webhook_bad_signature", "Telegram webhook POST rejected: bad or missing secret.", {source:"telegram"})` (read `opsLog` usage in the Meta route for the signature) and 401.
   d. Parse JSON in try/catch (bad JSON -> 200 `{received:true}`), `parseTgUpdate`; null -> 200.
   e. Ingest exactly like `ingestShop`: `db.conversationMessage.create({data:{storeId, platform:"TELEGRAM", channelType:"DM", direction:"INBOUND", status:"RECEIVED", content: ev.text, audioUrl: ev.audioRef, externalMessageId: ev.messageId, externalThreadId: ev.chatId, authorId: ev.chatId, authorHandle: ev.handle ?? ev.senderName ?? ev.chatId, authorName: ev.senderName}})`; swallow `P2002` and return 200 without processing. If `!store.automationEnabled` ingest only voice notes (same rule as the Meta route), nothing else.
   f. `after(async () => { if callbackQueryId: answerCallbackQuery (best effort, token via tgTokenFor); if ev.audioRef: transcribeVoiceNote(id, store.id, {kind:"tg", fileId}); if ev.media: storeTgMedia(...); then await processMessage(id, {delay:false, payload: ev.payload}).catch(log) })`. `sendChatAction typing` best effort before processing (optional, skip if it needs extra db reads).
   g. ALWAYS return 200 `{received:true}` after a valid secret, even when ignoring an update (Telegram retries non-200).
2. `/start <param>` ingestion: store the text as `/start`; put `startParam` nowhere in Phase 1 (product deep links are Phase 2) except nothing. Do not invent behaviour.
3. Log only `e instanceof Error ? e.message : "unknown error"`; never log the body, token or secret.
4. Tests `tests/telegram/route.test.ts` (mock db, `after`, `processMessage`, `transcribeVoiceNote`, fetch): flag off -> 404 and NO db call; unknown bot -> 404; wrong/missing secret -> 401 and no create; valid text -> create with the exact field mapping and `processMessage` called once; duplicate P2002 -> 200 and `processMessage` not called; voice -> `transcribeVoiceNote` before `processMessage`; callback_query -> payload forwarded and `answerCallbackQuery` called; group chat -> no create; automation off -> only voice ingested; junk body -> 200.
Acceptance: `npx vitest run tests/telegram/route.test.ts`; `npx tsc --noEmit`; eslint; `git status` shows only the two owned files.
Must NOT change: the Meta and WhatsApp routes (do not even import from them).

### TG9: Pipeline audit for Telegram
Goal: prove a TELEGRAM DM works through `planDm` and `runJob` with NO regression for the others; patch only if the proof fails.
Steps:
1. READ FIRST (slices): `planDm` (`src/lib/shop/pipeline.ts` ~355-520), `compose.ts` `buildDmJobs`, `ai-notice.ts`, `gate.ts`, `smart-glue.ts` history query (~line 116), `bot-start.ts`. Write down (in your final message, not a file) for each: does a platform `"TELEGRAM"` reach a WhatsApp-only branch, a Meta-only call (private reply, comment lookup, Graph URL, `wa.me` link, `waButtons`), or a `Record<ShopPlatform,...>`?
2. Write `tests/telegram/pipeline.test.ts` driving `processMessage` for a TELEGRAM DM with mocks (db, ai) mirroring an existing pipeline test (find one with `grep -rl processMessage tests`): asserts a reply job is created with `recipientId = chatId`, `kind` DM_ANSWER, no PRIVATE_REPLY/comment job, daily cap and `thread_paused` skip reasons work with `platform:"TELEGRAM"` thread pauses, sold-out and needs_you outcomes are produced the same as for META_FACEBOOK, and that a WHATSAPP and a META_FACEBOOK message still take their own branches (regression assertions).
3. Only if a test proves a defect (for example a `wa.me` order link or a quick reply shape that makes no sense for Telegram, or `/start` being answered as an unclear message): make the smallest guarded patch in `pipeline.ts`/`compose.ts` with `platform === "TELEGRAM"` conditions, never changing other platforms' lines, and say exactly which lines in the final message. Prefer a decision of "leave as is" when behaviour is acceptable (the AI answering "/start" as a greeting is acceptable).
4. If you did edit `pipeline.ts`: run `npx vitest run tests/golden` too.
Acceptance: `npx vitest run tests/telegram/pipeline.test.ts` and the existing pipeline/shop tests pass; `npx tsc --noEmit`; `git diff -U0` of any shared file contains only `TELEGRAM`-guarded additions.
Must NOT change: behaviour for META_FACEBOOK, META_INSTAGRAM, WHATSAPP; the AI prompts; the allowance logic.

### TG10: Connect UI pieces
Goal: words in three languages, a connect card, and server actions; no page wiring yet.
Steps:
1. Words in `src/lib/i18n/telegram.en.ts`, `telegram.ckb.ts` (Sorani Kurdish), `telegram.ar.ts`, one typed object each with identical keys (title, intro, three "how to" steps: open @BotFather, send /newbot, copy the token; token placeholder, connect, connecting, connected as @bot, disconnect, disconnect confirm text, privacy note "Your token is stored encrypted", errors for each code from TG5, empty inbox, reply box, send, sent, send failed, bot resting 30 min notice, blocked-by-buyer notice). `src/lib/i18n/telegram.ts` exports `telegramWords(lang)`; look at `src/lib/i18n/wa.ts` or `tiktok-ads-words.ts` for the pattern. No emoji in strings. Kurdish and Arabic must be natural, short, and use the project's existing terms (see `src/lib/i18n/wa.ckb.ts`).
2. `src/app/app/telegram/actions.ts` (`"use server"`): `connectTelegramAction(token: string)` and `disconnectTelegramAction()`; follow `src/app/app/whatsapp/actions.ts` (`auth()`, workspace, `can(role, "engage")` or the stronger role WhatsApp connect uses, `auditUserId`, `revalidatePath("/app/telegram")`); first line `if (!telegramEnabledFor(ws.id)) return { ok:false, error: "off" }`; choose the store the same way the WhatsApp actions do; call `connectBot`/`disconnectBot` (after a successful disconnect call `forgetStoredMessages(tenantId, "TELEGRAM", oldBotId)`, available once TG7 is merged, so TG10 depends on TG7 too); map codes to words; write an audit entry that never contains the token. Never return the token to the client.
3. `src/app/app/telegram/connect-card.tsx` (client component): token input (type password, autocomplete off), steps text, connect/disconnect buttons, error text, uses `useT`/`useLang` pattern from other client files, minimal styling reusing existing classes (look at `src/app/app/whatsapp/whatsapp-client.tsx`); props: `{connected: {username:string}|null}`.
4. Tests `tests/telegram/actions.test.ts`: flag off -> refusal and `connectBot` not called; signed-out refusal; role refusal; success calls `connectBot` with the trimmed token; audit text contains no token; error code mapping.
Acceptance: `npx vitest run tests/telegram/actions.test.ts`; `npx tsc --noEmit`; `npx eslint` on all owned files; the three word files have identical key sets (add a tiny test asserting it).
Must NOT change: existing dictionaries (`en.ts`, `ckb.ts`, `ar.ts`), whatsapp files.

### TG11: Inbox pieces
Goal: the owner sees Telegram threads and answers them; answering starts the bot rest.
Steps:
1. `src/app/app/telegram/inbox-actions.ts` (`"use server"` plus plain loaders in the same style as `src/app/app/messages/page.tsx` / `src/lib/merchant/*` DM loaders; read how WhatsApp lists threads in `src/app/app/whatsapp/page.tsx`): `loadTelegramThreads(storeId)` (group `ConversationMessage` where `platform:"TELEGRAM"` by `authorId`, newest first, last text, unread/needs_you flag from `outcomeReason`) and `loadTelegramThread(storeId, chatId)`; `sendTelegramReplyAction(chatId: string, text: string)`: flag check, auth, role `engage`, text 1-4096 (refuse longer, never cut), `tgTokenFor`, `sendTgOwnerText`, on success create the OUTBOUND `ConversationMessage` (`direction:"OUTBOUND"`, `status:"SENT"`, `externalMessageId: chatId+":"+result.id`, same authorId/thread) like the existing owner-send paths do (read `sendMessengerMessage` in `src/lib/merchant` for what row it writes), then `pauseThread(ws.id, "TELEGRAM", chatId)` (this is what makes the bot rest 30 minutes), then audit. On `gone` failure return a clear "buyer blocked the bot" code. Never expose the token.
2. `src/app/app/telegram/inbox.tsx` and `thread.tsx` (client components): thread list with needs_you badge, thread view with inbound/outbound bubbles, reply box with send button, "bot is resting for 30 minutes after your reply" notice, media shown only through the same safe helper the WhatsApp/Messenger inbox uses (`inboxMedia`, https addresses of our storage only), voice shown as its transcript. Uses words from TG10 (`telegramWords`).
3. Tests `tests/telegram/inbox-actions.test.ts`: flag off refusal; role refusal; too-long refusal and no API call; success writes the outbound row and calls `pauseThread` with `("<tenant>", "TELEGRAM", chatId)`; 403 returns the blocked code and writes no row and no pause; thread grouping by authorId.
Acceptance: `npx vitest run tests/telegram/inbox-actions.test.ts`; `npx tsc --noEmit`; eslint on owned files.
Must NOT change: `src/app/app/messages/*`, `src/app/app/actions.ts`, WhatsApp files.

### TG12: Page, nav entry, gating
Goal: the screen exists and is invisible when the flag is off.
Steps:
1. `src/app/app/telegram/page.tsx` (server component): at the top, `if (!telegramEnabledFor(ws.id)) notFound()`; load the store the way the WhatsApp page does; render `ConnectCard` (connected state from `Store.tgBotUsername`) and, when connected, the inbox from TG11 and a one-line pointer "Share your bot link https://t.me/<username>" (copy button optional).
2. `src/app/app/nav.tsx`: add a Telegram item only when the server passes a `telegram` boolean computed from `telegramEnabledFor(workspaceId)`; read how the WhatsApp item is added and mirror it; the prop must default to false so an old caller changes nothing. Edit the layout file that renders the nav ONLY if it must pass the boolean (find with `grep -rn "<Nav" src/app/app`); report which file in the final message.
3. Do NOT add anything to Settings connection lists, the setup wizard, the assistant or MCP.
Acceptance: `npx tsc --noEmit`; `npx eslint` on changed files; add `tests/telegram/nav.test.ts` only if nav is testable cheaply (otherwise skip and say so); manual reasoning in the final message that with the flag unset `/app/telegram` is `notFound()` and the nav item is absent. Optionally run `npm run build` (slow) and report route list contains `/app/telegram` and `/api/webhooks/telegram/[botId]`.
Must NOT change: any other nav item, ordering, or style.

### TG13: Final verification
Goal: evidence, not claims. Do not fix design problems; only report them, except trivial lint/type fixes.
Steps and commands (report each result):
1. `npx tsc --noEmit` (must print nothing).
2. `npx vitest run` (full suite, must pass; list any failure and whether it also fails on `git stash`-free baseline by checking the failing file is unrelated).
3. `npx eslint $(git diff --name-only master -- '*.ts' '*.tsx')` (changed files only).
4. Flag-off proof: write `tests/telegram/flag-off.test.ts` that, with `TELEGRAM_ENABLED` unset: webhook POST returns 404 and touches no db mock; `connectBot` returns `flag_off`; `telegramEnabledFor` false; and `grep -rn "telegram" src --include=*.ts --include=*.tsx -il` lists only the intended new files plus the exact shared files from TG6/TG7/TG12 (print the list).
5. Additive-diff proof: `git diff master --stat -- src prisma scripts` and `git diff master -U0 -- src/lib/shop src/app/app/nav.tsx | grep '^-' | grep -v '^---'` must show only the one `ShopPlatform` type line (and the nav signature if needed); explain every removed line.
6. Existing pins: `npx vitest run tests/tools tests/golden tests/shop tests/whatsapp` pass untouched; `git diff master --stat -- tests/tools tests/golden` is empty.
7. `scripts/apply-telegram.sql` re-read: idempotent, additive only, no DROP/RENAME/NOT NULL.
8. `npm run ship -- --check` ONLY if the orchestrator says the SQL has been applied to production (else report "blocked on owner step 1" and skip). Never run `npm run ship` without `--check`.
9. Final message: table of commands with PASS/FAIL, the list of shared files changed with line counts, and any risk found.
Must NOT change: anything outside `tests/telegram/flag-off.test.ts` (and trivial lint fixes in files other tasks own, reported).
