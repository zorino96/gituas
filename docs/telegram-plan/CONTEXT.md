# Telegram integration, Phase 1: CONTEXT

Read this first, then the single task brief you were given in PLAN.md. Do not read whole big files: use `grep -n` and `sed -n 'a,bp'`.

## 0. The one hard rule

A big paid ad runs while this is built; many new users arrive. NOTHING in Facebook, Instagram, WhatsApp, billing, the owner chat or MCP may change behaviour.

1. Everything sits behind env flag `TELEGRAM_ENABLED` (value `1` = on; unset = off). Off means: zero behaviour change, UI hidden, webhook route answers 404, connect action refuses.
2. DB change is additive only: two new enum values and new nullable columns. No rename, no drop, no NOT NULL without default.
3. Shared code is touched only to add a `TELEGRAM` branch (`platform === "TELEGRAM"`), never to restructure. New code lives in `src/lib/telegram/*`, `src/app/api/webhooks/telegram/[botId]/route.ts`, `src/app/app/telegram/*`.
4. Do NOT edit `src/app/api/meta/webhooks/route.ts` or `src/app/api/webhooks/whatsapp/route.ts`.
5. `npx tsc --noEmit` stays at 0 errors; all existing tests untouched and passing.
6. Never print secrets or env values. Never run `railway up`, never deploy (the orchestrator runs `npm run ship`). Never `git push`. One commit per task, message ending with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## 1. Stack

Next.js 16 (read `node_modules/next/dist/docs/` for any API you are unsure of; AGENTS.md warns about breaking changes), TypeScript, Prisma (client generated into `src/generated/prisma/client`), Supabase Postgres, Railway hosting, vitest (`tests/**/*.test.ts`, node env, alias `@` -> `src`), eslint. Webhook routes use `after()` from `next/server` to work after answering, `export const runtime = "nodejs"`, `maxDuration = 60`.

## 2. Pipeline map (verified paths and functions)

There is NO Conversation model. A thread is `ConversationMessage` rows grouped by (storeId, platform, authorId).

### Inbound (how WhatsApp does it: copy the shape, not the file)
- `src/app/api/webhooks/whatsapp/route.ts`: GET handshake, POST with HMAC `signatureValid`; finds Store by `Store.waPhoneNumberId`; `ingest()` creates the row; then `after(...)`: `transcribeVoiceNote` if audio, then `processMessage(id, ...)`. Always returns 200.
- `src/app/api/meta/webhooks/route.ts`: `ingestShop(storeId, ev)` (line ~109) does `db.conversationMessage.create({ data: { storeId, platform, direction: "INBOUND", status: "RECEIVED", content, audioUrl, channelType: "DM", externalMessageId, externalThreadId, authorId, authorHandle, parentCommentId: null } })` and swallows Prisma `P2002` (returns null = already seen, do NOT process again). Then `after(async () => { if (audioUrl) await transcribeVoiceNote(id, store.id, {kind:"url", url}); await processMessage(id, {delay, payload, samePostId}).catch(log) })`. If `store.automationEnabled` is false only voice notes are ingested.
- Dedupe key: `@@unique([storeId, externalMessageId])`. Telegram `message_id` is only unique per chat, so Telegram uses `externalMessageId = "${chat.id}:${message_id}"`.
- `src/lib/shop/webhook-parse.ts`: `MetaPlatform = "META_FACEBOOK" | "META_INSTAGRAM"`, `ShopPlatform = MetaPlatform | "WHATSAPP"`, `ShopEvent` union (`kind: "comment" | "dm"`; dm has `messageId, senderId, text, audioUrl, payload`). `"[audio]"` is the text of a voice note; words are filled in later.

### Processing
- `src/lib/shop/pipeline.ts`: `processMessage(messageId, opts:{delay?, classify?, payload?, samePostId?, late?})` (line ~73). Idempotent (returns if outcome set / not INBOUND). For `channelType === "DM"` goes to `planDm` (line ~355). `planDm` uses `msg.platform as ShopPlatform`, `senderId = msg.authorId ?? externalThreadId`, runs `gateDm` (src/lib/shop/gate.ts: store_off, store_paused, thread_paused, daily_cap), then order-detail collection, product binding (`const whatsapp = platform === "WHATSAPP"` at line ~375: WhatsApp uses `whatsappProduct`, everyone else `boundProduct` + `commentOrder`), owner rules, `compose.ts` `buildDmJobs`, `smartTry` (AI), sold-out (`fullySoldOut`, `soldOutLabelIn`), `createJobs` -> `OutboxJob`, `finish(id, outcome, reason)`.
- AI: `src/lib/shop/smart.ts` (pure), `smart-glue.ts` `smartTry`, `smart-gate.ts` (old/trial/blocked), quota in `src/lib/shop/quota.ts` (`countSmart`, `smartUsed`; Usage metric `shop_ai_smart`), AI credit `src/lib/ai/meter.ts`. All keyed by store/tenant, not platform: Telegram gets plan allowance, trial fence and daily cap for free by going through `processMessage`.
- needs_you pile = `ConversationMessage.outcomeReason` in `needs_you | unclear | ai_limit`, set in `finish()`. Sold-out also forces needs_you. All platform independent.
- Bot rest: `src/lib/shop/pause.ts`: `BOT_REST_MS = 30 min`, `pauseThread(tenantId, platform: ShopPlatform, threadKey, {forGood?})`, `resumeThread`, `activePause(now)`; `ThreadPause @@unique([tenantId, platform, threadKey])`. For Messenger/IG the pause is written from the owner's inbox send: `sendMessageAction` in `src/app/app/actions.ts` (line ~105) calls `pauseThread(ws.id, "META_...", recipientId)`. A Telegram bot cannot see the owner typing in the Telegram app, so for Telegram the pause is written ONLY from the Gituas inbox reply action. `src/lib/shop/missed.ts` catch-up is WhatsApp-only and stays so (Phase 2 maybe).

### Outbound
- `src/lib/shop/outbox.ts` `runJob(jobId, {immediate?})`: loads the job with a store `select` (line ~60, lists `fbPageId, igUserId, waPhoneNumberId`), skip rules, `acc = await accountFor(job.store, platform)`; lines ~103-125: `if (!acc && platform === "WHATSAPP") skip("whatsapp_disconnected")` and `if (r.failure === "token" && platform === "WHATSAPP") skip(...)`. These two WhatsApp lines exist so a broken WhatsApp link does not set `store.pausedReason = "token"` (which silences FB/IG). **Telegram must get identical lines.** Sweep: `src/app/api/cron/shop-outbox/route.ts`.
- `src/lib/shop/meta-client.ts`: `StoreAccount {platform: ShopPlatform; accountId; token}`; `MetaMessage` = `{text, quick_replies?, wa_buttons?}` | generic template | image attachment; `SendResult = {ok:true,id,recipientId} | {ok:false,failure: MetaFailure, error}`; `accountFor(store, platform)` (line ~58) picks accountId (fbPageId | waPhoneNumberId | igUserId), finds `OAuthCredential`, `vaultDecrypt`; `sendDm(acc, recipientId, message)` (line ~97) has `if (acc.platform === "WHATSAPP") return sendWaMessage(...)` first.
- `src/lib/shop/meta-errors.ts`: `MetaFailure = "token" | "rate" | "window" | "gone" | "duplicate" | "too_long" | "other"`, `retryable`, `backoffMs`, `isUnknownDelivery` (a timeout that may have been delivered is tagged `other` and never resent), `MAX_ATTEMPTS`.
- Quick replies: `src/lib/shop/quick-replies.ts` (`QuickReplyWire`, `MAX_QUICK_REPLIES = 13`, payload like `gt:price:ckb`, `tapText`). Telegram maps them to `inline_keyboard`; a tap arrives as `callback_query` and goes through `processMessage(id, {payload})` exactly like a Messenger quick reply.

### Voice and files
- `src/lib/shop/voice-note.ts`: `transcribeVoiceNote(messageId, storeId, src: VoiceSource)`; `VoiceSource = {kind:"url",url} | {kind:"wa",mediaId}`; private `download(store: StoreRow, src)` (line ~40) where `StoreRow = {tenantId, fbPageId, igUserId, waPhoneNumberId}`; `voiceSourceOf(audioUrl)`, `downloadVoiceOf(storeId, src)` (used by `src/lib/chat/message-file.ts`). WhatsApp keeps `audioUrl = "wa-media:<id>"`; Telegram will keep `"tg-file:<file_id>"`.
- `src/lib/whatsapp/media.ts` (`downloadWaMedia`, caps, `looksLike`, `keptExtension`) and `storeWaMedia` copy images/documents to our own storage; the Telegram twin is `src/lib/telegram/media.ts`.
- `src/lib/shop/forget.ts`: `MessagePlatform` type, `forgetStoredMessages(tenantId, platform, accountId)` used on disconnect.

### Accounts and secrets
- `OAuthCredential` (schema ~265): `tenantId, provider (OAuthProvider), providerAccountId, providerAccountName, tokenEncrypted, expiresAt?`, `@@unique([tenantId, provider, providerAccountId])`. `src/lib/vault.ts`: `vaultEncrypt` / `vaultDecrypt` (AES-256-GCM). Telegram: `provider = TELEGRAM`, `providerAccountId = bot id`, `providerAccountName = @username`, `tokenEncrypted = vaultEncrypt(botToken)`, no expiry.
- Store (schema ~990-1043) holds `fbPageId, igUserId, waPhoneNumberId, waBusinessId, waDisplayPhone, webhooksAt, pausedReason, automationEnabled, plan...`. Telegram adds `tgBotId String? @unique`, `tgBotUsername String?`, `tgWebhookSecretHash String?`.
- `src/lib/oauth/account-limit.ts` `COUNTED = [META_FACEBOOK, META_INSTAGRAM, TIKTOK, YOUTUBE]`: Telegram is deliberately NOT added (uncapped, one bot per store by design). Do not touch.
- `src/lib/oauth/registry.ts` `PROVIDERS` and `src/lib/integrations/probe.ts` loop over providers: do NOT add TELEGRAM there (a bot token is not OAuth; adding it would show/probe it in Settings unintentionally).
- Origin for URLs: `process.env.NEXT_PUBLIC_APP_URL` (see `src/lib/oauth/redirect-uri.ts`). Webhook URL = `${origin}/api/webhooks/telegram/${botId}`.
- Workspace/role helpers used by actions: `auth()` from `@/auth`, `can(ws.role, "engage")` from `@/lib/workspace/roles`, `auditUserId`, `db` from `@/lib/db`. Copy the pattern from `src/app/app/whatsapp/actions.ts` (connect/disconnect, `forgetStoredMessages`, `pauseThread`) and `src/app/app/actions.ts` (`sendMessageAction`, `session()`, `audit`).

## 3. Platform-switch inventory for TELEGRAM

MUST change (minimum): `prisma/schema.prisma` (enums `Platform`, `OAuthProvider`; Store columns); `src/lib/shop/webhook-parse.ts` (`ShopPlatform` += `"TELEGRAM"` only, type line; no parse change there); `src/lib/shop/meta-client.ts` (`accountFor`, `sendDm`); `src/lib/shop/outbox.ts` (store select + 2 skip lines); `src/lib/shop/voice-note.ts` (`VoiceSource` kind `tg`, `StoreRow`, `download`); `src/lib/shop/forget.ts` (`MessagePlatform`, provider mapping).

Leave alone in Phase 1 (check, but no edit): `src/lib/shop/rules/*` (`PLATFORMS` const: owner rules lint rejects Telegram cleanly), `missed.ts`, `smart-glue.ts` (its `platform: "WHATSAPP"` filter is only for imported WA history), `ai-notice.ts`, `bot-start.ts`, `src/lib/chat/**`, `src/lib/mcp/**` (MCP pin tests `tests/tools/mcp-surface.test.ts` and `mcp-served.test.ts` fail if any existing tool text/schema changes), `src/lib/oauth/**`, `src/app/app/messages/*` and `comments/*` (their `Platform` is a UI type `"FB"|"IG"|...` from `@/lib/merchant/types`, NOT the Prisma enum; the inbox for Telegram is its own screen like WhatsApp has).

Prisma enums become TS string unions; no code uses `Platform.X` and there are no exhaustive `never` switches, so adding a value should not break compile. Confirm with `npx prisma generate` then `npx tsc --noEmit`.

## 4. Flags

Read inline, `process.env.X === "1"`. New in `src/lib/telegram/flag.ts` (task TG1):
- `telegramEnabled(): boolean` = `TELEGRAM_ENABLED === "1"`.
- `telegramEnabledFor(tenantId): boolean` = enabled AND (`TELEGRAM_TENANTS` unset/empty OR comma list contains tenantId). The optional list lets the owner canary on his own workspace first. The webhook route only checks `telegramEnabled()`.
Env is set on Railway (service `web`) by the owner/orchestrator, not by tasks.

## 5. Schema-apply method (NOT prisma migrate)

Production schema is changed by hand-run additive scripts in `scripts/` (`apply-*.sql`, `apply-*.cjs`). Enum pattern (`scripts/apply-tiktok-ads-enum.sql`): `ALTER TYPE "OAuthProvider" ADD VALUE IF NOT EXISTS 'TIKTOK_ADS';` as its own statements, idempotent. Column pattern (`scripts/apply-trial-person.cjs`): `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS`. Agents write the script and do NOT run it against production; the owner/orchestrator runs it BEFORE the deploy (`scripts/ship.mjs` `checkSchema` fails the ship if production lacks a column or enum value). `ALTER TYPE ... ADD VALUE` cannot run inside a transaction block: separate statements.

## 6. Tests

- `npx vitest run tests/telegram` (new folder) then full `npx vitest run`. Setup file `tests/setup.ts` (sets PROOFREAD_ENABLED=0). Tests never touch the network: `vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, result: {...} }), { status: 200 })))`; db is mocked with `vi.hoisted` + `vi.mock("@/lib/db", () => ({ db: h }))` with per-model `vi.fn()`. Examples: `tests/whatsapp/send-core.test.ts`, `tests/whatsapp/status-webhook.test.ts`, `tests/shop/ops-log-webhook.test.ts`.
- Route tests import the route module and call `POST(new Request(...))`; mock `next/server` `after` as `(fn) => fn()` or collect callbacks.
- Golden cases (`tests/golden/cases.ts`, replay `scripts/golden.mts`) cover the OWNER CHAT assistant. Phase 1 does not touch the chat; only add a golden case if a task edits `src/lib/chat/**` (none should). If `pipeline.ts` is edited (TG9), add a vitest test in `tests/telegram/` proving the unchanged WhatsApp/Meta branches.
- Lint only changed files: `npx eslint <files>`.

## 7. Deploy (orchestrator only)

`npm run ship -- --check` runs everything except deploy: git state (master, committed, pushed), `checkSchema`, `tsc`, vitest, golden (needs golden run key, may be skipped with a reason), `npm run build`, live-site check. `npm run ship` deploys. Never `railway up` by hand. Order: apply `scripts/apply-telegram.sql` -> `npm run ship` with flag OFF -> verify live site -> set `TELEGRAM_ENABLED=1` (and `TELEGRAM_TENANTS=<owner tenant>`) -> test with a real bot -> widen.

## 8. Telegram Bot API facts (https://core.telegram.org/bots/api, https://core.telegram.org/bots/webhooks, https://core.telegram.org/bots/faq, https://core.telegram.org/bots/features)

- Every call: `POST https://api.telegram.org/bot<TOKEN>/<method>` with JSON; response `{ok:true,result}` or `{ok:false,error_code,description,parameters?:{retry_after,migrate_to_chat_id}}`. The token is a secret: never log URLs containing it, never put it in `lastError`.
- `getMe`: validates the token; read `id`, `username`, `is_bot`. (Since Bot API 10.5 it returns a fuller bot object; read only `id` and `username` and verify live.)
- `setWebhook`: `url` (HTTPS; ports 443/80/88/8443), `secret_token` (1-256 chars, `A-Z a-z 0-9 _ -`; Telegram sends it back in header `X-Telegram-Bot-Api-Secret-Token` on every request), `allowed_updates` (Phase 1: `["message","callback_query"]`; business updates are NOT delivered unless listed), `max_connections` (1-100), `drop_pending_updates`. `deleteWebhook` takes `drop_pending_updates`. A bot cannot use `getUpdates` while a webhook is set. `getWebhookInfo` shows `last_error_message`.
- Webhook retry/timeout is undocumented: answer 200 fast, do work in `after()`, be idempotent (P2002 dedupe on `chatId:message_id`).
- Update: `update_id` plus at most one of `message`, `edited_message`, `callback_query`, `business_message`... Message: `message_id`, `date`, `chat{id,type}`, `from{id,first_name,last_name?,username?,language_code?}`, `text?`, `caption?`, `photo?` (array of PhotoSize `{file_id,file_unique_id,width,height,file_size?}`, take the largest), `voice?{file_id,duration,mime_type,file_size?}`, `audio?`, `document?{file_id,file_name?,mime_type?,file_size?}`, `video?`, `sticker?`, `contact?`, `location?`. Phase 1 handles `chat.type === "private"` only (private `chat.id` = user id = the id `sendMessage` needs). `callback_query{id, from, message?, data}`: must be answered with `answerCallbackQuery({callback_query_id})` or the button spins; `data` is 1-64 BYTES.
- `/start` and `/start <payload>`: deep link `https://t.me/<botusername>?start=<payload>`; payload up to 64 chars `A-Za-z0-9_-`. Arrives as a text message `/start <payload>`.
- Send: `sendMessage{chat_id,text(1-4096),reply_markup?,parse_mode?}`; send plain text (no parse_mode) to avoid formatting errors on owner text. `sendPhoto{chat_id,photo(url or file_id),caption(<=1024)}` (URL max 5 MB). `reply_markup:{inline_keyboard:[[{text,callback_data}]]}`. `sendChatAction{chat_id,action:"typing"}` lasts <=5 s.
- Files: `getFile{file_id}` -> `file_path`; download `https://api.telegram.org/file/bot<TOKEN>/<file_path>`; cloud Bot API limit 20 MB for download, link valid >= 1 hour. Voice is OGG/Opus: fits the existing `transcribe(audio, mime)`.
- Errors: 401 Unauthorized = token revoked/wrong -> `token`; 403 "bot was blocked by the user" / "user is deactivated" -> `gone`; 400 "chat not found" -> `gone`; 400 "message is too long" -> `too_long`; 429 `parameters.retry_after` -> `rate` (honour it); 5xx / network -> `other` (unknown delivery rule applies). Limits: about 1 message/s per chat, about 30 messages/s per bot overall.
- Bots cannot start a chat: the buyer must press Start / write first. There is no 24-hour window for private bot chats, so no `window` failure.
- Business bots (Phase 2): BotFather Business mode, `business_connection` and `business_message` updates, replies carry `business_connection_id`, right `can_reply` (24 h), may need Telegram Premium on the owner side (sources conflict: do not hard-code). Channel posting (Phase 2): bot is channel admin with Post Messages right, `chat_id = "@channel"` or `-100...`.
