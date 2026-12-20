# CONTEXT: Gituas site audit, December 2026

Shared background for every coder agent. Read this file and your own TASK BRIEF in PLAN.md. Do not read whole large files: use `grep -n` and `sed -n 'A,Bp'`.

Audit date: 2026-12-21. Repo HEAD at audit time: `9e79374` on `master`, clean, equal to what is live on https://gituas.com.

## 1. Stack

- Next.js 16 App Router (a modified build: APIs differ from older Next.js). Before writing any NEW route or component, read the relevant guide in `node_modules/next/dist/docs/`. The `AGENTS.md` block at the repo root says the same. New public components in this plan are plain server components.
- React 19, Prisma 7 (schema applied by additive `prisma db push`; there is no migrations directory), vitest, TypeScript.
- Hosting: Railway. Cloudflare DNS. Payments: Wayl (bank card, charged in IQD from a USD price).
- Live site: https://gituas.com (public pages may be fetched with curl). Never print secrets: env values, tokens, invoice `webhookSecret`.

## 2. Folder map (only the areas this plan touches)

Public site (copy lives in JSON per language, UI strings in `chrome.ts`):
- `src/app/(site)/[lang]/page.tsx` renders the homepage through `LandingView`.
- `src/app/(site)/_components/views.tsx`: `LandingView`, `PlanCards`, `Faq`, pricing page view (`checked(...)` line near lines 27, 208, 372). Also `aeo-views.tsx`, `mcp-views.tsx`, `site-frame.tsx`.
- `src/app/(site)/site.css`: styles (`.site-hero` ~81, `.site-steps` ~91, `.site-features` ~94, 3-to-1 column breakpoint ~99).
- `src/lib/site/content/landing.json` (keys `en`, `ku`, `ar`; for an English line N the Kurdish line is about N+185 and the Arabic about N+370, but search by key, not by number), `facts.json`, `mcp.json`, `aeo/*.json` (`home.json`, `connect-ai.json`, `pricing.json`, guide answers), `features/*.json`, `guides/*.json`, `compare/*.json`.
- `src/lib/site/chrome.ts`: `CHROME.en`, `CHROME.ku`, `CHROME.ar` (nav, footer, pricing labels, payment section, connect page strings).
- `src/lib/site/content.ts` (`CONTENT_UPDATED`), `pages.ts` (`SITE_PAGES`, sitemap dates), `pricing.ts` (`pricingFacts()`, `planRows()`, `mcpRows()`, `topupRows()`, `fillFacts`, `numberIn()`), `llms.ts` (builds llms.txt from the same facts), `seo.ts` (structured data), `feature-guides.ts` (`FEATURE_PAGE`/`FEATURE_GUIDE`, coupled BY INDEX to `landing.features`), `profiles.ts` (empty-until-filled precedent: `SOCIAL_PROFILES: string[] = []`).
- `src/lib/billing/mcp-offer-words.ts` (`mcpOfferLine`, `mcpYearLine`).

Pricing and billing:
- `src/lib/billing/prices.ts`: THE price table (`SHOP_USD`, `AI_USD`, `MCP_USD`, `MCP_LATER_USD`, `TOPUP_USD`, `TOPUP_MARGIN`, `usdToIqd`, `checkoutPrice`, labels).
- `src/lib/shop/plans.ts`: `SHOP_LIMITS`, `AI_PLAN_LIMITS`, `AI_TIER_CAPS`, `AiPlan`, `AI_PLANS`, `tenantLimits`.
- `src/lib/billing/units.ts` (`unitsFor`, `REPLY_TOKENS`, `SCRIPT_TOKENS`), `economics.ts` (worst-case margins, `RENDER_USD`), `invoices.ts` (checkout and webhook), `trial-limits.ts`, `plan-models.ts`, `mcp-offer.ts`, `refill.ts`.
- Satellites that restate plan data: `src/lib/oauth/account-limit.ts` (`SHOP_ACCOUNT_CAP`), `src/lib/upload-rules.ts` (`UPLOAD_GB_PER_MONTH`), `src/lib/boost/caps.ts` (`DAILY_ANALYSES`), `src/lib/ai/catalog.ts` (`PLAN_RANK`), `src/lib/chat/tools/reads-accounts.ts` (`PLAN_RANK`), `src/lib/assistant/knowledge.ts` (labels, prose), `src/app/billing/page.tsx`, `src/app/billing/ai-billing.tsx`, `billing-client.tsx`.
- Two plan families: per-shop (`Store.plan`, enum, MERCHANT $10 / PRO $16 / MAX $39, legacy, renew-only) and per-workspace Gituas AI (`Tenant.gituasPlan`, plain String, BASIC $9 / PRO $19 / MAX $39, what new customers buy). A new AI plan code needs no migration.

MCP (the connector that Claude and ChatGPT use):
- `src/lib/mcp/server.ts` (`buildServer`, `offered()`, `instructionsFor()`, `BASE_INSTRUCTIONS`, `CHAT_FILE_RULE`), `auth.ts` (`appOf()`), `client-trust.ts` (`clientFamily()`), `file-hints.ts` (refresh hint, old-media note), `reads.ts`, `upload-app.ts` (the in-chat upload box HTML), `limits.ts`, `public-info.ts`.
- `src/lib/mcp/tools/`: `text.ts` (`TOOL_TEXT`, `openAiText()` ChatGPT-only wording), `chat-files.ts` (`add_chat_files`), `url-files.ts` (`add_file_from_url`), `links.ts` (`get_upload_link`).
- `src/app/api/mcp/upload/route.ts` (box POST steps and PUT bytes), `src/lib/web/read-page.ts` (`checkUrl`, guarded reader).
- Tests: `tests/mcp/chat-files.test.ts` (pattern: `buildServer(auth({client:'openai'}))` over `InMemoryTransport`), `claude-files.test.ts`, `openai-client.test.ts`, `discovery.test.ts`, fixture `tests/mcp/fixtures/default-plan-texts.json` (regenerate only on purpose with `WRITE_PLAN_TEXTS=1`).

Shop chat and buyer replies:
- Buyer DM flow: `src/lib/shop/pipeline.ts` (fixed answers, `alternativeProduct`, `inStockOf`, `smartFlag`), `smart.ts` (AI reply prompt, `checkReply` guard), `smart-glue.ts` (`productFacts`, `catalog()`), `compose.ts` (fixed texts, `COPY[lang].soldOut`).
- Owner chat tools: `src/lib/chat/tools/writes-new.ts` (`update_product`), `writes-shop.ts` (`add_product`), `reads-shape.ts`.
- Products UI: `src/app/app/products/products-client.tsx`, `src/app/app/automation/actions.ts`. Schema: `prisma/schema.prisma` (`ProductVariant.inStock`).
- Golden cases: `tests/golden/cases.ts`, replayed with the real model by `scripts/golden.mts`.

## 3. Shared components and patterns

- `LandingView`, `PlanCards`, `Faq`, `AeoSection`, `Definition` in `views.tsx`/`aeo-views.tsx`.
- Copy tokens: `{usd:PRO}`, `{cap:MAX}`, `{replies:BASIC}`, `{videos:BASIC}`, `{tokens}` are filled by `fillDeep`/`fillFacts`. Never type a price or credit number in copy; keep tokens intact.
- `numberIn(n, lang)` renders Arabic-Indic digits for `ku` and `ar`.
- Empty-until-filled config pattern: `src/lib/site/profiles.ts`.

## 4. i18n

- Public site languages: `en` (default, global), `ku` (Sorani, RTL), `ar` (RTL). All three use the same components; only the JSON and `chrome.ts` copy differ. Every change to copy must be made in all three languages in the same task. Three-language parity is tested by `tests/site/content.test.ts`.
- App UI strings: `src/lib/i18n/{en,ckb,ar}.ts`. Shop buyer-facing copy: `compose.ts` `COPY` (ckb, kmr, ar, en).
- RTL: `ku` and `ar` render right to left; do not hard-code left/right in new CSS (use logical properties such as `margin-inline-start`, `padding-inline`).
- Owner rules for copy: worldwide positioning (never "only Kurdistan/Iraq" on the website); prices in US dollars only (no dinar amounts or rates; `tests/site/content.test.ts` bans them, and only "Wayl charges in dinar" may be said); KRI strengths (Sorani, Badini, Latin-script Kurdish, Wayl) stay prominent on `/ku`; MCP is $10 a month, $110 a year, and $4 only for the first month of the first 100 paying workspaces (never show "$4 a month").

## 5. Conventions

- CRLF: some files use CRLF line endings. Before editing a file run `git ls-files --eol <file>` and keep its existing endings. Prefer the Edit tool (exact replacement) over rewriting a whole file. Never convert a whole file's endings.
- The Write and Edit tools decode backslash-u escapes into real characters. If you need an invisible or special character, build it from its code point in code (`String.fromCodePoint(...)`), do not paste an escape into a string meant to stay literal.
- Tests: `npx vitest run <paths>` for the files you touch, then `npx vitest run` (whole suite) before you report. `npm run ship -- --check` runs every check without deploying; run it once at the end of your task if your brief says so.
- Golden cases: every fixed chat fault gets a golden case in `tests/golden/cases.ts` (no real customer words, names or numbers in cases). Page-copy-only changes need none.
- Deploy ONLY with `npm run ship` and ONLY the orchestrator (the human owner's agent) does it. Coders NEVER deploy, never run `railway up`, never run `prisma db push`, never push. Coders leave their changes in the working tree (or one local commit if the orchestrator's prompt says so).
- A new or changed MCP tool reaches a ChatGPT connection only after the person presses Refresh. Never make an everyday flow depend on a new tool alone: keep the old way working and put the refresh step in a tool RESULT that old connections already call (`src/lib/mcp/file-hints.ts`).
- Tool descriptions are facts-only (no "you", "tell the user", "ask the user"; a directory test enforces this). Behaviour rules live in server instructions.
- When page copy changes, bump the matching `updated` dates (see the date task) so sitemap and "checked on" lines stay honest.
- Never print or copy secrets into code, docs or reports.

## 6. What must NOT change (all tasks)

- Wayl integration: `src/lib/billing/wayl.ts`, `src/app/api/billing/wayl/route.ts`, invoice webhook verification (`link.total !== inv.amountIqd` check in `invoices.ts`). Read-only.
- Order export and the copyable order and courier texts, and order notices (under `src/lib/orders/` and the order notice code): not touched by any task here.
- Existing payers' prices and entitlements: `SHOP_USD` (MERCHANT 10, PRO 16, MAX 39), `AI_USD` (BASIC 9, PRO 19, MAX 39), AI credits (4, 10, 25), account caps, MCP $10 / $110 / launch $4 for the first 100, `TOPUP_USD` (5, 10, 25), `TOPUP_MARGIN` 0.3, `usdToIqd` rounding. Renewals keep charging today's amounts. No automatic migration of anyone to a new price.
- `unitsFor()` and the `REPLY_TOKENS` / `SCRIPT_TOKENS` / `RENDER_USD` constants.
- The `openai/fileParams` meta and the four-property file object schema of `add_chat_files`; `clientFamily()` stays based on registered redirect addresses only.
- The numbers/links/words guard in `smart.ts` (`checkReply`, `allowedNumbers`) and the fixed-answer path in `pipeline.ts`.
- Honesty guardrails in the product (price checking, haggling and complaints go to the owner, unclear voice notes flagged) and the deep pages that document them (`features/*`, `guides/*`, `compare/*`, `facts.json`, terms).
- No fabricated testimonials, names, numbers, logos or ratings anywhere.

## 7. Verified facts the briefs rely on (live 2026-12-21)

- Credit formula: `units = floor(credit_micro_USD / unit_cost_micro_USD)`; a reply costs 240 micro-USD, a video 110,330. Basic $4 gives 16,666 replies or 36 videos; Pro $10 gives 41,666 or 90; Max $25 gives 104,166 or 226. All 12 live pages and llms.txt agree; the earlier "10x contradiction" does not exist.
- The live site already says "any country" everywhere; no page says "not a fit outside Iraq".
- Real ChatGPT behaviour for pictures generated by ChatGPT's own image tool is unconfirmed by OpenAI docs; do not promise it works.
