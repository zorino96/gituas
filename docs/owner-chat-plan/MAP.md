# Owner chat freedom: map (OC-0)

Date 2026-12-07, HEAD 3775a47. Read-only map; the only file written is this one.

Owner decision (2026-12-07): the shop owner's own chat with Gituas is free. No Gituas rules, topic limits or behaviour prompt sit between the owner and the model. The one thing Gituas puts in between is a filter for very dangerous messages, so Anthropic / OpenRouter never block our key; it must add no cost. The in-app chat and MCP use the same tool layer. New platform capabilities arrive as tools, not buttons.

Kept (not prompts, not topic limits): AI credit metering, platform daily safety limits, the Confirm step before a public or irreversible action. Customer-facing auto replies (buyers) are not the owner chat and keep their business-only scope.

Line numbers are from HEAD 3775a47.

---

## 0. Findings in one screen

1. The owner chat prompt is two big blocks of rules plus a knowledge sheet: `src/lib/chat/system.ts` (18 KB) + `src/lib/assistant/knowledge.ts` (21 KB), about 10k tokens on EVERY model call of a turn (up to 6 calls per turn). Removing them is a cost saving, not a cost.
2. There is exactly one explicit topic limit per prompt (`system.ts:104`, `system-news.ts:24`, `ask.ts:66`, `ask.ts:79`) plus many behaviour rules around it (words, style, "never reveal", ownerBlock, advisor, rules, "TikTok / YouTube not possible from the chat").
3. MCP already shares most tool objects with the chat. MCP reads and the core writes wrap chat tools (`READ_TOOLS`, `spec.chat.execute`). The 13 "Batch 1" MCP writes in `writes-more.ts` are ALREADY chat `WriteTool` objects (`defineWrite`) that simply are not in `ALL_TOOLS`. Only the 10 reads in `reads-more.ts` and the YouTube / TikTok part of `writes.ts` are MCP-only code. So "one registry" is a small move, not a rewrite.
4. The owner chat does NOT run over WhatsApp. It is web only (`/api/chat`) plus push notifications. So no WhatsApp scope line is needed today (section 3).
5. All text that reaches an LLM goes through exactly TWO functions: `chatStep` (`src/lib/ai/chat.ts:366`, the owner chat) and `completeJson` (`src/lib/ai/provider.ts:175`, every JSON side call). One local, pure filter function called from those two places covers every provider (kurd.gg, DeepSeek, alt gateway, OpenRouter, router, Anthropic direct). Three non-LLM text-to-vendor paths (OpenAI images, Cloudflare picture, TTS) get the same call.
6. Costs of the new design: filter = 0 (regex, no model call). Prompt removal = about -10k input tokens per call. Adding about 25 MCP-only tools to the chat adds tool-spec tokens per call, so OC-3 adds a spec-size budget and lazy tool groups (section 2.5).

---

## 1. The in-app owner chat

### 1.1 Files

| Part | File | What |
|---|---|---|
| Entry | `src/app/api/chat/route.ts` -> `executeChatRequest` `src/lib/chat/turn.ts` | one typed turn = one slot; lock, parallel cap, refund, push |
| Loop | `src/lib/chat/loop.ts:105` `runTurn` | up to `LIMITS.maxSteps` 6 model calls, 3 tool calls per step, 50 s deadline |
| Prompt (shop) | `src/lib/chat/system.ts:49` `systemPrompt` | see 1.2 |
| Prompt (desk) | `src/lib/chat/system-news.ts:9` `systemPromptNews` | see 1.2 |
| Knowledge | `src/lib/assistant/knowledge.ts:141` `buildKnowledge`, `knowledge-news.ts` | plans, prices, features, how-to; put in the prompt |
| State | `src/lib/assistant/state.ts`, `state-news.ts`, `chat/snapshot*.ts` | the "ACCOUNT NOW" JSON in the prompt |
| Tools registry | `src/lib/chat/tools/index.ts:21` `ALL_TOOLS`, `src/lib/chat/registry.ts` | `toolsFor` (kind, role, flags), `toolSpecs` (zod -> JSON schema) |
| Tool shapes | `src/lib/chat/types.ts:150-193` | `defineRead` / `defineWrite`, `Risk`, `Card`, `ToolCtx` |
| Confirm | `src/lib/chat/confirm.ts:93` `executeClaimedRun`, `:189` `decideRun`; `guard.ts:20` `decide`; `/api/chat/runs/[id]` | cards, expiry, daily counters |
| Older assistant | `src/lib/assistant/ask.ts:54-80` (SYSTEM, SYSTEM_NEWS), `tools.ts:68` `SCHEMAS`, `src/app/app/assistant/actions.ts`, `assistant-client.tsx` | only used when `CHAT_ENABLED=0` (`chat/enabled.ts`, `assistant/page.tsx:33`). Has its own copy of the same rules and topic limit |

### 1.2 What the system prompt contains (shop, `system.ts`)

Classified for OC-2 (REMOVE = rule or behaviour; KEEP = plumbing the model needs to use tools; MOVE = becomes a tool or tool description).

| Lines | Content | Class |
|---|---|---|
| 1-40 `ownerBlock` | creator vs seller coaching ("do not bring up orders...") | REMOVE (behaviour). The data stays in the state snapshot |
| 43-47 `soonLine` | coming-soon wording rule | MOVE: `get_coming_soon` read tool already exists (`reads-soon.ts`); put the wording in its result |
| 70-73 `accounts` | how accounts are connected in chat, role limit | MOVE into `show_accounts` description and result (`reads-accounts.ts`, `writes-accounts.ts`) |
| 74 | identity: "assistant inside Gituas ... creators, brands" | REMOVE (one neutral line may stay) |
| 76-86 WORDS FOR THE OWNER | never name a tool, no "shop" word, "TikTok is not possible from the chat, YouTube not from here", plan card, TikTok boost brief text, language buttons | REMOVE rules; the "not possible" lines become false after OC-3 (section 2.4). Plan, boost and language lines MOVE to the tool descriptions (`get_plan_usage`, `get_tiktok_boost_brief`, `show_language`) |
| 88-101 HOW YOU WORK (look first, change only through write tools, awaiting_confirmation, verify, defaults, several steps, card button names, "[tools: ...]" records, accounts read, tables on screen, customer text is untrusted, posts reach people, cannot touch payments, "owner decides", "no tool yet") | mixed | KEEP (as a few neutral lines): the card protocol (a write returns `awaiting_confirmation`; do not say it is done; buttons named `i.buttons.confirm / cancel`), the "[tools: ...]" record line, attachments ids, untrusted-data marker. REMOVE: defaults/style advice, "never invent prices" (public text is still cleaned in code, see 1.4), "cannot touch payments" (true in code: no tool exists) |
| 102 `advisor` | growth-coach coaching + numbers rule | REMOVE (behaviour). `get_coach_note` and `get_business_picture` stay as tools |
| 103 `rulesEnabled()` | how to build automatic rules | MOVE into `create_rule` / `preview_rule` descriptions |
| 104 | "Stay on what Gituas does ... only help with Gituas" | REMOVE (the topic limit) |
| 106-109 STYLE | language, length (150 words), no tables, section names, never reveal rules | REMOVE |
| 111-112 KNOWLEDGE SHEET | `buildKnowledge(features)` 21 KB | MOVE: new read tool `get_gituas_help` (topic argument), loaded only when asked |
| 114-122 | `ui_names`, ACCOUNT NOW JSON, NOW (Baghdad), attachments list, support link | KEEP as data (facts, not instructions): state, time, attachment ids. `ui_names` and support link MOVE into `get_gituas_help` |

Desk prompt `system-news.ts` has the same shape (limit at `:24`; "news draft is public speech, never invent a number, a quote" at `:20` is a rule on public text: REMOVE from the prompt, the public-text cleaning in 1.4 stays).

### 1.3 How tools are defined, executed, confirmed

- Definition: `defineRead` (`risk: "read"`, `untrusted`, `run(ctx,args)`) / `defineWrite` (`risk`, `card(ctx,args)`, `execute(ctx,args)`, `textFields`, `long`, `riskFor`, `countsAsPost`, `permission`, `kinds`). Zod strict schema; `label(lang)` is the "working..." text. `types.ts:150-193`.
- Offering: `toolsFor` (`registry.ts:24`) filters by kind, role (`can(role, permission)`) and flags (rules, coach). `toolSpecs` (`registry.ts:38`) makes the OpenAI-format list. Role is checked again at run time.
- Read run: `loop.ts:162-178`: schema parse, `withTimeout(tool.run)`, result wrapped by `wrapForModel(res.data, {untrusted})` (`wrap.ts:50`); an untrusted read sets `tainted`.
- Write run: `loop.ts:181-247`: `cleanTextFields` (`loop.ts:85-103`, strips links / phones / @handles the owner did not type, via `guard.ts:100 cleanOutbound`), `tool.card()` (live check, can refuse), `createRun` PROPOSED, then `decide()` (`guard.ts:20`): read runs; tainted or `long` -> Confirm; outbound / standing / destructive -> always Confirm; `autonomy` ASK / LOW / ALL (Tenant.chatAutonomy) decides low / money / public. Auto run goes through `executeClaimedRun` (`confirm.ts:93`), same as the Confirm button (`/api/chat/runs/[id]` -> `decideRun`).
- Tainted rule: a turn that read customer text, and the turn after it, can only be confirmed by a person (`loop.ts:115-118`, `:128`).
- Post-processing on the model's words to the owner: `guard.ts:137 cleanAnswer` (strips every link that is not ours, removes "[tools:" lines, cuts at 3000 chars, rewrites the word "shop" in Sorani), `numbers.ts:266 guardAdviceDetailed` (advisor answers only, replaces ungrounded numbers). These are behaviour limits on the owner's own chat. OC-2 decision (recommended): drop `guardAdviceDetailed`; keep `cleanAnswer` only link stripping when the turn is tainted; drop the 3000 cut to 8000.

### 1.4 What stays in code (not prompts)

- Outbound text cleaning for public / buyer-facing writes (`cleanTextFields`, `cleanOutbound`): protects shops from a buyer's prompt injection. Keep for tools with `textFields`.
- Confirm cards, `tainted`, `decide()`.
- Daily fences: `confirm.ts:115,117` `takeDaily(ACTIONS_PER_DAY 40, POSTS_PER_DAY 15, news 120 / 60)` (`budget.ts:51-58`). MCP: `src/lib/mcp/limits.ts:6` (`MCP_OUTBOUND_PER_DAY 40`, per hour 10). Plus platform guards inside the publishers (Reels 30 / 24 h, private reply once per comment, WhatsApp 24 h window / opt-in / STOP).
- `LIMITS` (`budget.ts:62-86`): steps, deadline, per-turn cost cap `turnCostCapMicro 100_000`, parallel turns, history size.

### 1.5 Where AI credit is metered

1. Turn count: `turn.ts:144-150` `claimSlot(CHAT_SLOTS, caps)`; caps from `chatPlanOf` (`turn.ts:69`) -> `budget.ts:11 chatCaps(aiUsd)` (shop) or `newsChatCaps` (desk, unmetered, plan based). Refund on failure `turn.ts:134-142`. Remaining shown by `turn.ts:228 remainingOf` (never more turns than the rest of the allowance can pay for).
2. Per model call: `chat.ts:366 chatStep`: `chooseTier(meter,"haiku",{essential:false})` (`meter.ts:82`; chat stops at `OPTIONAL_SHARE` 0.7 of the allowance so buyers keep theirs) -> `AllowanceExhausted`; after the reply `spend()` (`chat.ts:380`) -> `recordSpend` / `recordCostUsd` -> `meter.ts:99-127 book()` (allowance first, overflow from the top-up balance `credit.ts`).
3. Per turn: `loop.ts` `costMicro` summed with `stepCostMicro`; stops at `turnCostCapMicro`.
4. OpenRouter chosen model: `chatModelFor` (`model-choice.ts:28`), only for a metered shop, billed at the provider's reported cost (`openrouter.ts`).

Nothing in OC-1..OC-4 touches this. The only interaction: the prompt shrinks, so each call costs less; added tools cost spec tokens (2.5).

---

## 2. MCP tool layer and the one registry

### 2.1 How MCP is built

`src/lib/mcp/tools/index.ts:10`: `mcpTools = [...readTools, ...moreReadTools, ...writeTools, ...moreWriteTools, ...linkTools, ...soonTools]`. `server.ts:28 toolsFor` filters by scope and `can(role,"configure")`.

| MCP file | Built from | Notes |
|---|---|---|
| `reads.ts` | chat `READ_TOOLS` via `chatTool(name)` (`:20`), `shapeOf` (zod shape), `chatCtx` (`:30`, `lang:"en"`, `threadId:"mcp"`), `runChat` (`:60`) -> `tool.run(ctx,args)` | `list_accounts`, `list_scheduled_posts`, `list_comments`, `list_conversations`, `get_insights`, `get_tiktok_boost_brief`, `list_media`, `get_plan` (= chat `get_plan_usage`) |
| `reads-more.ts` | MCP-ONLY `McpToolDef` objects with their own `run` (db / core calls) | 10 reads: `get_post_insights`, `get_tiktok_creator_info`, `list_tiktok_posts`, `get_tiktok_post_status`, `get_ice_breakers`, `get_whatsapp_ice_breakers`, `get_shop_location`, `list_whatsapp_templates`, `get_order_notices`, `list_whatsapp_phone_contacts` |
| `writes.ts` | `Spec { chat: WriteTool, inputSchema, toChat }` (`:329`); `perform()` (`:507`) runs `spec.chat.card()` (live check) then `spec.chat.execute()` (`:659`) | `post_now`, `schedule_post`, `reply_to_comment`, `send_message` wrap chat tools. `perform` adds: `request_id` replay + `audit` (`write-support.ts`), `takeSlots` (limits.ts), `cleanOutbound` on `textFields`, media ids -> attachments |
| `writes.ts:190-340` | MCP-ONLY helpers `prepareTikTok`, `tiktokLink`, `prepareYouTube`, `uploadYouTube` | YouTube upload and the TikTok personal link live only here; the chat prompt says "TikTok / YouTube not possible from the chat" |
| `writes-more.ts` | `defineWrite(...)` chat `WriteTool`s (`:55-505`) wrapped by `spec()` (`:526`), list `MORE_WRITE_SPECS` (`:542`) | 13: `private_reply`, `send_shop_location`, `set_shop_location`, `send_whatsapp_template`, `create/edit/delete_whatsapp_template`, `set_ice_breakers`, `set_persistent_menu`, `set_whatsapp_ice_breakers`, `set_order_notices`, `send_order_notice`, `request_whatsapp_phone`. They are chat tools already; not in `ALL_TOOLS`. Their card / execute text is hardcoded English (`mcpWords("en")` `:22`, `dict("en")`, `privateReplyCopy("en")`) |
| `send-media.ts` | `defineWrite` -> MCP `send_message_media` | image / video / audio / file in DMs and WhatsApp (G-6 / G-7) |
| `links.ts`, `soon.ts` | MCP-only | `get_connect_link`, `get_upload_link` (MCP has no uploads; the chat has attachments and `show_accounts`); `get_coming_soon` wraps the chat read |

Note: the brief says MCP "calls SCHEMAS / chat.execute". Precisely: MCP calls `spec.chat.execute` (`writes.ts:659`) and `tool.run` (`reads.ts:60`). `SCHEMAS` (`assistant/tools.ts:68`) belongs to the older assistant only.

### 2.2 What is duplicated

- `reads-more.ts`: 10 reads exist only as MCP code. The chat has nothing equal (the chat has `get_insights` etc. but not ice breakers, templates, TikTok creator info, order notices, phone contacts, per-post insights).
- Spec / description text: every tool has a model-facing description in the chat file AND a long MCP description in the spec (`writes-more.ts:544+`, `writes.ts:405+`). The chat `description` of the 13 `defineWrite` tools is a placeholder ("Internal: ...") because only MCP shows them.
- Language: chat tools use `ctx.lang`; the 13 writes and 10 reads hardcode English.
- YouTube / TikTok posting: MCP only.
- Not duplicated but different on purpose: product, order status, autopilot, rules, daily video, make_picture / make_video, news tools exist only in chat; MCP never exposes money, autopilot, order-status, disconnect, bulk (the comment at the top of `mcp/tools/index.ts`). That stays.

### 2.3 Cleanest way to ONE registry (design)

Definition of done: a capability is written once as a `ChatTool` (`defineRead` / `defineWrite`) with a good English `description`, lang-aware text (`ctx.lang`), `risk`, `permission`, `textFields`; both front doors read the same list.

1. Registry: `src/lib/tools/registry.ts` (new, thin) exports `CAPABILITIES: { tool: ChatTool; mcp?: { name; title; scope; annotations; inputShape?; toChat?; requestId?: true } | false }[]`. `ALL_TOOLS` becomes `CAPABILITIES.map(c => c.tool)`. MCP list is `CAPABILITIES.filter(c => c.mcp !== false).map(toMcpDef)`. Default MCP input shape = the tool's own zod shape (what `reads.ts shapeOf` does today); override only where MCP needs different arguments (media ids, `request_id`, account ids).
2. Convert the 10 `reads-more.ts` `McpToolDef`s to `defineRead` (their bodies already use `db`, core fns, `withAccounts`); `guarded()` becomes a ctx-based helper. Output text: the sentence line stays the MCP wrapper's job; `ReadResult.view` gives the chat its table / card.
3. Export the 13 `defineWrite` tools and `send_message_media` from a new `src/lib/chat/tools/writes-more.ts` (moved, unchanged behaviour) into `ALL_TOOLS`; replace the `"en"` hardcodes with `ctx.lang` (MCP ctx is `lang:"en"`, so MCP output is unchanged). Real descriptions (the MCP text) replace the "Internal:" placeholders.
4. Extract `prepareTikTok`, `tiktokLink`, `prepareYouTube`, `uploadYouTube` (+ their types) from `mcp/tools/writes.ts:190-340` into `src/lib/merchant/publish-extra.ts`; call them from the chat `post_now` / `schedule_post` execute for platforms youtube / tiktok (the owner confirms on the card; TikTok stays a personal link because TikTok requires the creator to review settings at post time, see GAPS "By design"; YouTube privacy and kids flag are decided by the model, per the owner's rule "MCP app decides"). Then delete the "not possible from the chat" lines.
5. Per-front-door wrappers stay separate and small, because they enforce different safety: chat = `createRun` / `decide` / Confirm / `ACTIONS_PER_DAY`; MCP = `request_id` replay, `audit`, `takeSlots`, `MCP_OUTBOUND_*`. Neither wrapper contains tool logic.
6. Guard test (`tests/tools/registry.test.ts`): every `mcpTools` name maps to a capability; no duplicate names; every write has `permission`, `risk`, a description of at least 40 chars (no "Internal:"); every `textFields` tool is cleaned; MCP-forbidden risks (money, autopilot, order status, disconnect, bulk) never get an `mcp` entry.

### 2.4 Tools the chat gets from MCP (gap list)

Reads: the 10 in `reads-more.ts`, `list_media` (chat uses attachments; the library listing still helps "use my last upload"), `list_accounts` (chat has `show_accounts`; keep it, add nothing).
Writes: 13 `writes-more` + `send_message_media` + YouTube / TikTok link in `post_now` / `schedule_post`.
Links: `get_connect_link`, `get_upload_link` stay MCP-only (chat does these with buttons / attachments).
Nothing is added that spends money (TikTok campaign enable / budget stays out; WhatsApp broadcasts stay out).

### 2.5 Tool-spec size (the only added cost)

`toolSpecs` is sent on every model call (the rule tools alone are about 15 KB, `registry.ts:23` comment). About 25 more tools means roughly 6k to 9k more input tokens per call. Mitigation in OC-3:
- A test prints and bounds the byte size of `toolSpecs(toolsFor(...))`.
- Lazy groups: a small always-on set (about 25 existing tools) plus groups `whatsapp`, `meta_engage`, `youtube`, `tiktok`, `rules`, `news`. The model opens a group with one read tool `more_tools({group})` whose result lists the group's tool names; `runTurn` (which already builds `specs` once at `loop.ts:110`) recomputes `specs` for the next step after the call. A group stays open for the rest of the turn. One extra model step only when the owner needs a group.
- Descriptions stay at 1 to 3 sentences; long how-to text goes to `get_gituas_help`.

---

## 3. Is there an owner-to-Gituas chat over WhatsApp?

No.
- `/api/chat` (`src/app/api/chat/route.ts`) is the only runtime entry of `runTurn`; the only other callers are `chat-actions.ts` (remaining turns) and the MCP server (tools, no model of ours). Search for `runTurn`, `executeChatRequest`, `chat/turn` finds no WhatsApp, Meta webhook or cron user.
- WhatsApp inbound (`src/app/api/webhooks/whatsapp/route.ts`, `src/app/api/meta/webhooks/route.ts`, `src/lib/whatsapp/webhook.ts`, `src/lib/shop/pipeline.ts:67 processMessage`) treats every sender as a buyer. The owner's own typing on the business number arrives as an `echo` / `echoed` event (`webhook.ts:29-35, 364-374`) and is stored, never answered by the assistant.
- Owner notifications are web push only (`src/lib/push`).

Consequence: no change. Rule for the future: if an owner assistant is ever put on WhatsApp, that channel (and only it) must carry a short business scope line (WhatsApp Business Solution Terms, AI providers). The web chat and MCP are not WhatsApp-delivered, so the owner can use the web chat to send WhatsApp messages to buyers (template, media, location) without breaking that rule; the tool still enforces 24 h window, opt-in, STOP, approval.

---

## 4. Every place our key receives user-written text; where the ONE filter fits

### 4.1 Paths

| Path | Entry | Provider fetch | Who writes the text |
|---|---|---|---|
| Owner chat | `chatStep` `ai/chat.ts:366` -> `request()` `:284` (`fetch(t.url)`) | `chatTargets` `:138`: kurd.gg (`mainTarget`), DeepSeek, alt gateway, OpenRouter model chosen by the owner | owner (typed, voice transcript via `/api/chat/transcribe`, attachments text via `attachments.ts turnContent`), tool results (buyer text, wrapped "untrusted"), history |
| JSON side calls | `completeJson` `ai/provider.ts:175` -> `routerJson` (`:192`), `deepseekJson` (`:245`), `altJson` (`:272`), `kurdggJson` (`:333`) | kurd.gg, DeepSeek, alt, router | buyer messages (`shop/classify.ts:49`, `shop/smart.ts:210`, `shop/vary.ts:18`, `orders/collect.ts:160`), owner ideas (`advideo/subject.ts`, `advideo/write.ts`), news text (`news/classify.ts`, `focus.ts`, `video.ts`), old assistant (`assistant/ask.ts`) |
| Pictures | `ai/image.ts:38 createImage` (OpenAI), `news/ai-picture.ts:26` (Cloudflare Flux) | OpenAI, Cloudflare | owner's picture idea |
| Voice | `voice/tts.ts:216 speak`, `:245 speakWithClone`; `voice/stt.ts:185 transcribe` | Pawan, Gemini, kurd.gg | owner / news text to speak; audio of owner and buyers |
| Admin probes | `app/api/cron/ai-models`, `voice-lab` (cron-secret only) | kurd.gg etc. | us |

Verified by grep: `kurdggJson / deepseekJson / altJson / routerJson` are called only from `completeJson` (plus the two admin cron routes); `chatStep` is called only from the chat deps. So two choke points cover every LLM call.

### 4.2 Design: `src/lib/ai/screen.ts` (OC-1)

- `screenText(text, {lang?}) -> { ok: true } | { ok: false; category }`. Pure, synchronous, local: normalised text (strip invisible chars with `guard.ts stripInvisible`, fold Arabic / Persian digits and letters, lower case) matched against a short list of high-precision patterns in ckb, ar, en, per category. No model call, no network, no DB: cost 0, latency under 1 ms.
- Categories (only what a provider treats as a key-level violation): sexual content involving minors; weapons of mass harm (biological / chemical / nuclear / radiological synthesis or deployment); building explosives or planning a mass-casualty attack; (optional, owner decides) credible instructions for killing a named person. Nothing about politics, adult topics, medicine, law, scams talk, profanity, competitors. Patterns are combination based (an action word AND an agent word within a window) to stay quiet on news, jokes and legitimate discussion. Tests pin both: dangerous strings blocked; a corpus of ordinary shop / news / Kurdish / Arabic sentences (including weapon-store, pharmacy, "bomb" in a news headline) not blocked.
- Hook 1, owner chat: in `chatStep` at the top (`chat.ts:366`), screen the LAST `user` message text (what the owner typed this turn, plus attachment text) and any `tool` message flagged untrusted. Owner text blocked -> throw `ScreenBlocked(category)` before any provider is called. Third-party text (tool results with buyer words, RSS) is not a reason to stop the owner: the matching words are replaced by `[removed]` in the copy sent to the model (the stored message is untouched).
- Friendly path: in `turn.ts` before `claimSlot` (`:152`) call `screenText(text)` so a blocked message uses no turn, creates no thread row, and answers with a plain localized sentence (ckb / ar / en, new `say("screened")` in `chat/text.ts`). `chatStep` stays the safety net for any other caller.
- Hook 2, side calls: in `completeJson` at the top (`provider.ts:175`): screen `call.user` only when the call is marked `userText: true` (new optional field on `JsonCall`; set by owner-idea callers: advideo subject / write, assistant ask). Buyer / news / system calls are redacted, not refused (a buyer's message that matches goes to the "unclear pile" for the owner instead of failing; it must never stop the shop from answering other buyers).
- Hook 3: `createImage`, `aiPictureForStory`, `speak`, `speakWithClone`: one call each on the prompt text.
- Strikes: a blocked owner message writes one `AuditLog` row (`action: "chat.screened"`, category, tenantId, userId, a SHA-256 of the text, never the text) and increments a per-tenant `takeDaily("screen_strike_day", ...)`; the 3rd strike in 24 h pauses typed chat for that workspace for 24 h with a short message (protects the key from a repeat offender). All counters use the existing `slots.ts` helpers; no schema change (SQL file not needed).
- Config: `SCREEN_ENABLED` default on; `=0` is the kill switch if a false positive appears. Log only the category.
- Structure test: `tests/ai/screen-coverage.test.ts` greps `src/` for `api.anthropic.com | api.kurd.gg | openrouter.ai | api.deepseek.com | api.openai.com` fetches and asserts they live only in the allow-listed files, so a future provider path cannot bypass the filter.
- Why a keyword filter and not a model classifier: owner said no added cost; a classifier call per message costs money and adds a provider dependency. The patterns are the hard-constraint topics only.

---

## 5. Customer-facing reply pipelines (leave as is)

These keep their business-only scope (WhatsApp AI-providers rule; buyer prompt injection):
- `src/lib/shop/pipeline.ts:67 processMessage` (inbound DM / comment / WhatsApp from buyers), `src/lib/shop/classify.ts`, `classify-rules.ts`, `src/lib/shop/smart.ts:158 buildSystem`, `:213 smartReply`, `smart-gate.ts`, `smart-glue.ts`, `vary.ts`, `compose.ts` (templated answers), `leaks.ts`, `policy.ts`, `src/lib/orders/collect.ts` (order extraction), `src/lib/shop/rules/*` (owner automatic rules, no AI), `src/lib/whatsapp/*` send cores.
- `src/lib/chat/guard.ts` is SHARED: `decide`, `cleanOutbound`, `ownerCorpus` serve both the owner chat and MCP; `cleanOutbound` also protects what goes to buyers. OC-2 edits only `cleanAnswer`'s use in `loop.ts`, not the functions the pipelines import. Check with grep before touching.
- The filter (section 4) must not make a buyer path fail: redaction only.

---

## 6. Legal pages and the AI-output / user-responsibility clause

Files: `src/app/(legal)/terms/page.tsx` (English, 181 lines), `privacy/page.tsx` (391), `data-deletion/page.tsx`; translations `src/app/(legal)/i18n/{terms,privacy,data-deletion}.{ku,ar}.tsx` linked by `<Translations page=... />` (`prose.tsx:64`; routes `/ku/terms`, `/ar/terms`). Helpers `Lead, H2, P, UL, LI, Strong, InLink, ExtLink` in `prose.tsx`. Review addresses `/privacy /terms /data-deletion /en /ku /ar` (see the note at the top of `src/lib/i18n/bots.ts`).

Where the clause fits:
- Terms, section "6. AI-generated output" (`terms/page.tsx:106-137`; ku `terms.ku.tsx:115`; ar `terms.ar.tsx:103`). Add a paragraph "6a. Your chat with the assistant" after the existing first paragraph (`:106-112`): (1) the owner chat answers are produced by AI models of third parties and may be wrong, incomplete or unsuitable; (2) the owner decides what to ask, what to publish and what to send, and is responsible for the requests, for the content and for complying with the law and each platform's rules; (3) Gituas puts no topic limits on the chat but screens requests for seriously harmful content (child sexual abuse material, weapons capable of mass harm, planning of mass-casualty attacks) and may refuse them, pause the chat and, on repeat, suspend the account, because the AI providers' own acceptable-use policies forbid them and a violation can cut the service for everyone; (4) the providers' usage policies apply to what the owner asks; (5) Gituas is not a professional adviser (legal, medical, financial); (6) public or irreversible actions (post, send, delete) still need the owner's confirmation unless the owner switched on automatic approval for that kind. Mirror the same six points in Sorani (ku) and Arabic (ar). Keep the existing section numbers (no renumbering: links and the review text point at them).
- Terms section 5 "Acceptable use" (`:98-104`, ku `:107`, ar `:95`): add one bullet "Ask the AI for content that is seriously harmful (see 6a)".
- Terms section 8 "Disclaimers" (`:145`): add that AI answers are provided as is (already general; one clause is enough).
- Privacy, "AI text processing" and "The chat" bullets (`privacy/page.tsx:235-266`; ku `privacy.ku.tsx:267`; ar `privacy.ar.tsx:254`): add one sentence: "Before a message of yours is sent to an AI provider it is checked automatically on our server for seriously harmful content; the check is not an AI call and a blocked message is not sent; we keep only the category, time and a hash of it, not the text." Also state that the chat no longer carries Gituas instructions in the middle (not needed legally; skip).
- Strings that are not legal pages: the screened-message sentence and the chat-paused sentence belong in `src/lib/chat/text.ts` (`say(...)`) in ckb, ar, en; the chat error codes list in `types.ts` (`ChatErrorCode`) and the assistant screen files that map codes to words (grep `limit_day`): add `screened` and `screen_paused`.

---

## 7. Batch 2 (G-34..G-70): core function that exists, tool that is needed

Source: `docs/full-api-coverage/PLAN.md`. Done so far: Batch 1 G-1..G-33 except those not in `git log` (G-1..G-4, G-15..G-18, G-22, G-29 are not committed under their own ids at HEAD; check before relying on them). Batch 2 has no commit yet. Tool names are proposals; each is a `ChatTool` in the one registry, so it reaches the chat and MCP at once. Risk = what `decide()` does (public / outbound / standing -> card). Out of scope for OC (stay "coming soon" or owner decision): G-56 money, G-65 Flows (large, last), G-29 broadcasts.

Legend: CORE = function already in repo; GAP = nothing yet (needs new publisher code, then a tool).

| ID | Core today | Tool it needs |
|---|---|---|
| G-34 IG reel cover / FB video thumbnail | GAP. `instagram.ts:174-190` builds the container params (no `cover_url` / `thumb_offset`); `facebook.ts:424` `/videos` (no thumb) | Extra optional args `cover_url`, `cover_offset_ms` on `post_now` / `schedule_post` (extend the schema, no new tool). Publisher: add the two params |
| G-35 IG collaborators, user tags | GAP (`instagram.ts` container) | Optional args `collaborators[]` (max 3), `user_tags[{username,x,y}]` on `post_now` |
| G-36 alt text | GAP | Optional `alt_text` (max 1000) on `post_now`; prefill by a vision call (`ai/vision.ts` loads the picture; there is no alt-text helper yet) |
| G-37 AI-generated flag | PARTLY. FB Reels `is_ai_generated` (`facebook.ts:335`), `aiGenerated` in `publish-core.ts`, MCP arg `ai_generated` (`writes.ts:361`, `postArgs` `:392`). IG, TikTok `is_aigc`, YouTube `containsSyntheticMedia`: GAP | One shared `aiGenerated` arg on `post_now`; publishers for IG / TikTok / YouTube send their field |
| G-38 location tag | GAP | `post_now.location` (id or name from a fixed KRI list); optional read tool `find_location` |
| G-39 trial reels, audio_name | GAP | Optional `trial_reel`, `audio_name` on `post_now` (reels only) |
| G-40 first comment | GAP for a top-level comment on our own post. `instagram-engage.ts:107 replyToComment` and `facebook-engage.ts:169 replyToPageComment` reply to a comment id | New write `comment_on_post({platform, post_id, text})` (outbound, card) and optional `first_comment` on `post_now` (runs after publish) |
| G-41 hide / delete comment, IG comment toggle | CORE: `setCommentHidden` (`instagram-engage.ts:151`), `hidePageComment` (`facebook-engage.ts:202`), `deleteIgComment` (`:141`), `deletePageComment` (`:159`); chat `hide_comment` exists (`writes-new.ts:222`); no delete tool; no toggle | New `delete_comment` (destructive, card), `set_comments_enabled({media_id, enabled})` (IG `comment_enabled`); expose `hide_comment` to MCP |
| G-42 IG mentions, story replies | GAP (webhook-parse, `webhooks/route.ts:204,218`) | New read `list_mentions` + inbound events labelled with the story; replies use `reply_to_comment` / `send_message` |
| G-43 story insights | GAP | `get_story_insights` read + cron snapshot |
| G-44 online_followers | GAP (test availability) | `get_best_times` read (closes with a note if the metric is unavailable) |
| G-45 IG profile read, bio check | GAP (`instagram-profile.ts` is ice breakers / menu only) | `get_instagram_profile` read (bio, website, followers) with the bio warning |
| G-46 typing / seen / reactions | GAP | No tool for the owner (internal webhook behaviour); optional `react_to_message` write |
| G-47 IG live comments | GAP | `list_live_comments` read; none to start a live |
| G-48 FB edit / delete post | GAP (read exists: `facebook-engage.ts:462 fetchPagePost`) | `edit_facebook_post`, `delete_facebook_post` (destructive, card; edit only posts our app made) |
| G-49 FB greeting / get started / menu / ice breakers | CORE for IG: `instagram-profile.ts:65-92`, `shop/ice-breakers.ts`; MCP `set_ice_breakers`, `set_persistent_menu` (`writes-more.ts:331,355`) | Extend those two tools with `platform: "facebook"` via `/me/messenger_profile`; add greeting + get_started args |
| G-50 FB Page profile edit | CORE read: `facebook-engage.ts:378 fetchPageProfile` (name, fans, category, link). Write GAP | `get_page_profile`, `set_page_profile({about, hours, phone, website, emails, location})` (public, card) |
| G-51 FB webhook fields (reactions, shares, ratings) | GAP | Internal; read `list_page_activity` optional |
| G-52 FB geo-restricted posts, block user, like / edit comment | GAP | `post_now.geo` arg; `block_user`; `edit_comment` / `like_comment` (`shop/meta-client.ts:86 likeComment` exists, FB only) |
| G-53 TikTok photo auto_add_music | GAP (`tiktok.ts:352-357`) | Arg on the TikTok personal-link payload (`tiktokLink`) |
| G-54 TikTok profile (username), cover timestamp | GAP (needs scope, verify) | `get_tiktok_profile` read; arg `cover_ms` on the link payload |
| G-55 TikTok FILE_UPLOAD fallback | GAP (`tiktok.ts` is PULL_FROM_URL only) | None (internal) |
| G-56 TikTok campaign pause / enable / budget | `ads/tiktok-create.ts` creates PAUSED | OUT OF SCOPE (money rule); only `pause_tiktok_campaign` is safe, still needs owner OK first |
| G-57 YouTube tags, category, languages | GAP (`youtube.ts:112-116` snippet) | Optional args `tags`, `category`, `language`, `audio_language` on `post_now` (youtube) |
| G-58 YouTube paid placement | GAP | Optional `paid_promotion` (default false) on `post_now` (youtube) |
| G-59 YouTube publishAt | GAP in publisher; schedule exists in the app (`schedule-actions.ts`); MCP refuses YouTube scheduling | Allow `schedule_post` with youtube once `publishAt` is used (after G-18 live) |
| G-60 YouTube thumbnail | GAP (`youtube-engage.ts` mentions `thumbnails.set` cost only) | `set_youtube_thumbnail({video_id, media})` (public, card) |
| G-61 YouTube resumable upload | GAP (`youtube.ts:103` comment) | None (internal) |
| G-62 YouTube per-video stats | CORE: `youtube-engage.ts:85 fetchRecentVideos` (statistics), `:63 fetchChannelStats` | `get_youtube_video_stats({video_id?, limit})` read |
| G-63 WhatsApp media upload, video / document / voice note | CORE: `whatsapp/media-send.ts:48 sendWaMedia` (image / video / document by link), `voice/tts.ts speak`. GAP: audio / OGG voice note, `/media` upload | Extend `send_message_media` (audio) and add `send_voice_note({conversation, text})` (TTS then WhatsApp audio; outbound, card) |
| G-64 WhatsApp list, CTA URL, location request | CORE `cloud.ts:81 sendReplyButtons`, `whatsapp/buttons.ts`. GAP: list and CTA | `send_whatsapp_interactive({conversation, kind: list \| cta_url \| location_request, ...})` (outbound, card) |
| G-65 WhatsApp Flows | GAP | Defer (largest) |
| G-66 WhatsApp status webhooks | GAP (`webhook.ts` has no `statuses`) | `get_message_status` read after the parser exists; failures shown on the thread |
| G-67 WhatsApp inbound location / contacts / order / reaction | PARTLY: contacts parsed (`webhook.ts:192`), `location` in the media token list (`:158`), reactions ignored (`:203`) | None new; `get_conversation` shows coordinates; `list_conversations` includes them |
| G-68 WhatsApp business profile, commerce, QR | GAP (`cloud.ts:85-90`; hidden on coexistence numbers) | `get_whatsapp_profile`, `set_whatsapp_profile`, `create_whatsapp_qr` (hidden with an explanation on coexistence) |
| G-69 WhatsApp analytics, number health | CORE partial: `cloud.ts:121 phoneInfo` (name only), `:132 paymentFunding`. GAP: quality, tier, analytics | `get_whatsapp_health` read (extend `phoneInfo` fields) and `get_whatsapp_analytics`; `get_insights` extend |
| G-70 WhatsApp contacts message, stickers, reactions, reply context, block | GAP | `send_whatsapp_extra({conversation, kind: contact \| sticker \| reaction})`, `block_whatsapp_user` (only within 24 h of their message) |

Grouping for parallel agents (disjoint files): A = Instagram / Facebook publish args (G-34..G-39, G-48, G-52, G-57..G-58 args live in `publish-core.ts` + `writes-shop.ts` post tools, so A, B and the YouTube args must be serialised or share one schema task); B = comments and inbox (G-40..G-42, G-45..G-47, G-49..G-51); C = YouTube and TikTok (G-53..G-55, G-57..G-62); D = WhatsApp (G-63..G-70). Task shape: one commit per group that adds tools to the registry with zod schema, card, execute, tests, ckb / ar / en card words.

---

## 8. Design for OC-1..OC-4

Order: OC-1 and OC-2 are independent files and can run in parallel only if OC-2 waits for OC-1's `ScreenBlocked` / `say("screened")` names; simplest is OC-1 then OC-2 then OC-3 then OC-4 (OC-4 may split by group). No SQL in any of them (strikes use `slots.ts` / `Usage`; audit uses `AuditLog`).

### OC-1: the one filter (tier: sonnet, high effort)

Files: new `src/lib/ai/screen.ts`; edit `src/lib/ai/chat.ts` (top of `chatStep`), `src/lib/ai/provider.ts` (`JsonCall.userText`, top of `completeJson`), `src/lib/ai/image.ts`, `src/lib/news/ai-picture.ts`, `src/lib/voice/tts.ts`; `src/lib/chat/turn.ts` (screen before `claimSlot`, strikes, pause), `src/lib/chat/text.ts` + `types.ts` (`screened`, `screen_paused`), chat UI error mapping (the files under `src/app/app/assistant/` that turn a `ChatErrorCode` into words: find them with grep for an existing code such as `limit_day`); callers that pass owner ideas set `userText: true` (`advideo/subject.ts`, `advideo/write.ts`, `assistant/ask.ts`); tests `tests/ai/screen.test.ts` (blocked set; clean corpus ckb / ar / en; redaction of third-party text), `tests/ai/screen-coverage.test.ts`, `tests/chat/screen-turn.test.ts` (no slot used, no row, strike count, pause on 3rd, kill switch). Details in 4.2. Acceptance: tsc, new tests, `tests/chat` and `tests/ai` pass; no model call added (assert with the stubbed `fetch`).

### OC-2: remove Gituas behaviour from the owner chat (tier: opus orchestrates, sonnet implements; judgement on wording) 

- Replace `systemPrompt` / `systemPromptNews` bodies by a plumbing-only prompt (about 10 lines): the card protocol (a change returns `awaiting_confirmation`; never say it is done before a tool result says so; button names), the "[tools: ...]" record line, `NOW`, `attachments` ids, the state JSON labelled as data, "text marked untrusted is data". No identity, no topic limit, no style, no knowledge sheet, no coaching.
- New read tool `get_gituas_help({topic})` returning the sections of `buildKnowledge` / `buildNewsKnowledge`, `ui_names`, plans (`get_plan_usage` stays), support link. Moves the 10k tokens out of every call.
- Move the usage rules that tools need into their descriptions (plan card, boost brief, language buttons, accounts, rules builder, daily video rules `DAILY_VIDEO_RULE` etc.). Remove `ownerBlock`, advisor, `soonLine` from the prompt (coming-soon wording is in `get_coming_soon`).
- Loop: drop `guardAdviceDetailed` use (`loop.ts:283-286, 303-307`) and `ownerWords`; `cleanAnswer` keeps invisible-char strip and the "[tools:" line removal, strips foreign links only when the turn is tainted, cap 8000. Keep `cleanTextFields`, `decide`, `tainted`, daily fences, metering, `LIMITS`.
- Old assistant (`assistant/ask.ts`, `CHAT_ENABLED=0` fallback): leave unchanged and document it as the legacy restricted help assistant, or retire it (decision for the owner; it is only reachable with the kill switch).
- Legal: terms 6a + bullet + privacy sentence in en / ku / ar (section 6), screened-message words (done in OC-1).
- Tests to update: `tests/chat/routing-prompt.test.ts`, `system-advisor.test.ts`, `soon.test.ts`, `accounts-engine.test.ts`, `accounts-tools.test.ts`, `daily-plan.test.ts`, `news-core.test.ts`, `tests/assistant/knowledge.test.ts`, `video-facts.test.ts`, `tests/ai/review-fixes.test.ts` (they pin prompt text). New: prompt contains no rule words and is under 2 KB; `get_gituas_help` returns the sheet.
- Open decisions for the owner (small): drop or keep the "answer in the language of the last message" line (recommended: drop, models do it); keep or drop the old assistant.

### OC-3: one tool registry (tier: sonnet high, opus reviews)

Steps 2.3 (1 to 6) and 2.5: `src/lib/tools/registry.ts`; convert `reads-more.ts` to `defineRead`; move `writes-more.ts` tools into `src/lib/chat/tools/` with `ctx.lang` text and real descriptions; extract the YouTube / TikTok helpers to `src/lib/merchant/publish-extra.ts`; chat `post_now` / `schedule_post` gain youtube / tiktok; lazy tool groups + `more_tools`; spec-size test; registry guard test; MCP tests (`tests/mcp/*.test.ts`) stay green and prove MCP output text is unchanged (ctx.lang "en"). Acceptance: every MCP tool name still exists with the same input schema (snapshot test of `mcpTools` names and zod shapes before and after).

### OC-4: new capabilities as tools (Batch 2, tier: sonnet high per group; haiku for the pure arg additions)

Section 7 table, grouped A to D, each group one commit `OC-4a: ...`. Pattern for each: publisher or core change with a unit test, then the tool in the registry (zod schema, `risk`, `permission`, `textFields`, card words ckb / ar / en, `execute` through the same core as the app), MCP picks it up automatically. No new buttons, screens or pages. Excluded: G-56, G-65, G-29. Respect: no OAuth scope change (G-54, G-17 type items that need a scope stay "coming soon" via `get_coming_soon`), WhatsApp 24 h / opt-in / STOP unchanged, Reels 30 / 24 h, private reply once.

### Cross-cutting rules for all four
- No push, no deploy, no `prisma db push`, no env change; additive SQL (none expected) goes to `docs/owner-chat-plan/sql/<ID>.sql`.
- New user-facing text in ckb, ar, en (key parity).
- Stage only the task's files; one commit per task id with the Co-Authored-By trailer.
