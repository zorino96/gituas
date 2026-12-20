# PLAN: Gituas site audit, December 2026

Read CONTEXT.md first. Dispatch order is by phase; tasks in the same phase own DISJOINT files and run in parallel. Models: haiku (easy), sonnet (medium), sonnet-high (hard, high effort). Opus only orchestrates and reviews. Retry once on the same model with the failure text, then escalate one step (haiku to sonnet, sonnet to sonnet-high). Coders never deploy, push, or run `prisma db push`.

## Task table

| id | title | status found | tier | model | depends on | phase | owner decision |
|----|-------|--------------|------|-------|-----------|-------|----------------|
| F1 | ChatGPT files: steer to add_chat_files, retry hint, honest tool text, refresh hint first, tools/list log, golden case | partly (no regression; steering weak, F2/F3/F4/F6) | medium | sonnet | none | 1 | y (refresh in ChatGPT, directory resubmit; see list) |
| S1 | Site facts consistency: one "checked on" date, launch and yearly MCP sentences on facts and mcp, "How payment works" heading, reads-per-day wording, stale note | wrong/partly (SF-4, SF-5, SF-7, SF-8) | easy | haiku | none | 1 | y (confirm prices before the date is set) |
| PR1 | Pricing: ONE catalog config (`PLAN_DEFS`), old exports derived, golden snapshot test, no value changes | partly (P2, P3, P9) | hard | sonnet-high | none | 1 | n |
| INV1 | Buyer AI replies honour sold-out variants and owner gets a flag | partly/missing (INV-3, INV-4) | medium | sonnet | none | 1 | n |
| F1b | ChatGPT: "Choose from ChatGPT files" button in the upload box | missing (F5) | hard | sonnet-high | F1 | 2 | n (manual test in ChatGPT by owner) |
| S2 | Social proof components (demo slot, trust bar, testimonials) that render nothing until real data is filled | missing (PC-6) | medium | sonnet | S1 | 2 | y (owner supplies real data later) |
| PR2 | Pricing proposal (UNPUBLISHED): proposal data, margin tests, proposal doc; no live change | missing (P12) | medium | sonnet | PR1 | 2 | y (approve every number) |
| INV2 | Sold-out from the owner chat per variant, one-tap sold-out on Products list, golden cases | partly/missing (INV-2, INV-6) | medium | sonnet | INV1 | 2 | n |
| S3 | Homepage jargon: remove "through MCP", OAuth and client lists from the selling flow (all 3 languages) | wrong (PC-2) | medium | sonnet | S1, S2 | 3 | n |
| PR3 | Top-up pack units shown with the +30% spend margin (accuracy fix on public and billing pages) | wrong (P8a) | easy | haiku | PR1, S1 | 3 | y (changes numbers shown publicly) |
| S4 | Defensive disclaimers out of the homepage, global (not Iraq-only) framing in ku/ar, structured data, Meta-ads/Wayl lines | wrong/partly (PC-3, PC-4, PC-7) | medium | sonnet | S3 | 4 | n |
| S5 | Homepage outcome rewrite: new h1/lead/steps, selling-flow feature order | missing (PC-5) | hard | sonnet-high | S4 | 5 | y (approve hero wording) |
| Z1 | Final verification: whole vitest suite, `npm run ship -- --check`, live-parity check list | n/a | easy | haiku | all above | 6 | n |
| D1 | DEFERRED, not dispatched: Agency tiers, annual billing (`*_YEAR`), add-ons | missing (P6, P7, P8b) | hard | sonnet-high | PR2 approved | later | y |
| D2 | DEFERRED, not dispatched: optional `ProductVariant.stockQty` | missing (INV-5) | easy | sonnet | INV1 | later | y (owner runs `prisma db push`) |

Order of work: F1 first (owner pain), then everything in phase order. Task F1 is first in every list.

## Owner decisions (collected)

1. ChatGPT: press Refresh on the Gituas connection and start a NEW chat (Settings, Apps/Connectors, Gituas, Refresh; or remove and add again). Check the tool list shows `add_chat_files`. If Gituas was added from the ChatGPT directory, decide whether to resubmit the listing with the current tools (F3).
2. Discriminating test after Refresh (owner, F1b follow-up): (1) ask ChatGPT to list the Gituas tools; (2) attach a picture by hand and ask to add it; (3) ask it to make a picture with Python and add it; (4) ask it to generate with the image tool and add it. If 2 works and 4 fails, it is the platform limit and F1b is the real fix; if 1 fails, it is a stale connection.
3. Confirm the prices on the day the single "checked on" date is set (S1). Optional: say "workspaces" instead of "customers" in the MCP launch sentence.
4. Approve the pricing proposal (PR2): Agency S/M/L prices, credits, accounts and seats; annual ten-times-monthly; add-on and pack prices; a different Max credit or price for NEW buyers only; whether AI Max is sold while Opus is off; go-live dates and flags. Nothing changes for current payers.
5. Approve correcting the top-up pack units on the public pricing page and billing page (PR3). They currently overstate what a pack buys by 30%.
6. Approve the new hero wording (S5).
7. Provide real social proof (S2): demo video, testimonials with written permission, true metrics with dates. Until then nothing shows.
8. Optional: stock counts (D2) and implementing Agency/annual/add-ons (D1).

---

# TASK BRIEFS

Common rules for every brief (from CONTEXT.md): follow the CRLF rule, three languages together, no hard-coded prices, no secrets, no deploy, keep changes inside "files it owns". If you need a file that you do not own, stop and report instead of editing it.

---

## F1: ChatGPT files, steering and honest text (phase 1, sonnet)

Goal: a ChatGPT user who attaches or generates a picture in the chat gets it into Gituas through `add_chat_files`, with a clear retry, and sees the upload link only as the last step. Also make a stale connection visible.

Findings behind it: no regression exists (tests pass, schema intact). Likely causes are (a) ChatGPT's own image tool results may not be addressable through `openai/fileParams` (platform limit), (b) a connection that predates the tool, (c) steering that sends the model to the upload link on the first hiccup, and a `get_upload_link` description that wrongly says "Videos reach Gituas only through an upload."

Exact brief:
1. `src/lib/mcp/tools/chat-files.ts` `run()`: when `files` is missing, empty or invalid, return exactly this plain sentence (no addresses): "No file reached this tool. Call add_chat_files again with the same picture or video of this conversation (ChatGPT supplies the file; do not type an address). If it fails a second time, call get_upload_link." Also accept a single file object or a bare string for `files` and treat it as a one-item list (the declared schema stays the array of objects).
2. `src/lib/mcp/server.ts` `CHAT_FILE_RULE`: add "Try add_chat_files twice before get_upload_link." and, for a picture made by an image tool that has no file reference, say the upload link is the last step (not the first) and that a picture made with code (Python) is saved in /mnt/data and can be passed as that file. Keep the order "list_accounts first" untouched.
3. `src/lib/mcp/tools/text.ts`: in `TOOL_TEXT` for `get_upload_link` replace "Videos reach Gituas only through an upload." with the fact "A picture or video that is in the current conversation does not need this link: add_chat_files copies it." (facts only, no imperative; for apps that have no `add_chat_files` write the true fact: "add_file_from_url takes a public https address."). In `openAiText()` start the `add_chat_files` description with "The way a picture or video of the current ChatGPT conversation, attached by the user or generated in it, reaches Gituas." and describe the `files` parameter as "The file object ChatGPT supplies for each picture or video of the conversation."
4. `src/lib/mcp/server.ts` `offered()`: for `auth.client === 'openai'` list `add_chat_files` FIRST: `[...openAiTools, ...mcpTools]`.
5. Refresh hint first: in `src/lib/mcp/file-hints.ts` and the places that append it (`links.ts` `uploadLinkHint`, `reads.ts` around lines 252-253 for `list_media`), for client `openai` put the short refresh sentence BEFORE the rest of the result text, and add to the `get_upload_link` result for ChatGPT: "If add_chat_files is among your tools, use it for this file instead of this link." Non-ChatGPT output stays unchanged.
6. Log one line per ChatGPT `tools/list`: `mcp tools/list client=openai grant=<id> add_chat_files=yes|no` (grant id only, never tokens or URLs with tokens). Also log one line when `tools/list` or `add_chat_files` is called with `client` undefined but a ChatGPT-like name, to spot a mis-detected client. Do not change `clientFamily()`.
7. Tests: in `tests/mcp/chat-files.test.ts` add assertions that (a) the openai `get_upload_link` description names `add_chat_files`, (b) `add_chat_files` is the first openai tool, (c) calling `add_chat_files` with empty `files` returns the retry sentence, (d) a bare string and a single object are accepted as one file. Regenerate `tests/mcp/fixtures/default-plan-texts.json` with `WRITE_PLAN_TEXTS=1` ONLY for the corrected "Videos" sentence and state in your report that this was the only diff in the fixture.
8. Golden case in `tests/golden/cases.ts`: a ChatGPT-style chat "post the picture you just made" expecting `add_chat_files` before `get_upload_link`. No real customer data.

Files it owns: `src/lib/mcp/server.ts`, `src/lib/mcp/tools/chat-files.ts`, `src/lib/mcp/tools/text.ts`, `src/lib/mcp/tools/links.ts`, `src/lib/mcp/file-hints.ts`, `src/lib/mcp/reads.ts`, `tests/mcp/chat-files.test.ts`, `tests/mcp/fixtures/default-plan-texts.json`, `tests/golden/cases.ts`. (`src/lib/mcp/upload-app.ts` and the upload route belong to F1b.)

Acceptance checks:
- `npx vitest run tests/mcp` passes (4 original files plus new assertions); the directory test (descriptions must not match `/\byou(r)?\b|tell the user|ask the user/`) still passes.
- `tools/list` for non-ChatGPT clients is byte-identical to the fixture except the corrected "Videos" sentence.
- The first sentence of ChatGPT instructions still starts with the add_chat_files rule.
- `npx vitest run` whole suite passes.

Must not change: `openai/fileParams` = `['files']`; the four-property file object (download_url and file_id required; mime_type, file_name declared optional); scope `post`; refusal text stays free of addresses; `clientFamily()`.

---

## S1: Site facts consistency (phase 1, haiku)

Goal: the facts and MCP pages are as complete and as dated truthfully as the pricing page; the payment heading no longer says "Iraq".

Exact brief:
1. One date: make `CONTENT_UPDATED` in `src/lib/site/content.ts` the single source. Derive `updated` for `facts.json`, `mcp.json` (page "Updated" line) and the `SITE_PAGES` entries of `/`, `/pricing`, `/mcp`, `/facts` in `pages.ts` from it (or from the latest of them) instead of four hand-typed values. Set `CONTENT_UPDATED` to `'2026-12-21'`. The orchestrator will not deploy until the owner confirms prices (decision 3); say in your report which value you set.
2. `facts.json` (en, ku, ar): next to the MCP Unlimited row add the launch sentence and the yearly sentence, rendered from code with `mcpOfferLine(lang)` and `mcpYearLine(lang)` from `src/lib/billing/mcp-offer-words.ts` (not typed text). Same two sentences in the pricing block of `mcp.json` (the yearly price is missing on /mcp in all three languages). Keep "$4" only inside the launch sentence ("first month of the first 100 paying customers"); never "$4 a month".
3. `src/lib/site/chrome.ts` `payTitle` (en line ~212, ku ~360, ar ~508): "Paying in Iraq" becomes "How payment works" / "چۆنیەتی پارەدان" / "طريقة الدفع". First check `tests/site/outside-iraq.test.ts` and `tests/site/pricing-usd.test.ts` do not assert the old heading and update them if they do.
4. Free MCP reads: wherever a pricing-page FAQ or summary (in `aeo/pricing.json`, `src/lib/site/llms.ts`, `chrome.ts` pricing FAQ) says only "fair-use limit", add the number through the `{mcpReadsPerDay}` token filled from `FREE_MCP_READS_PER_DAY` (300) via `fillFacts` in `src/lib/site/pricing.ts` (add the token to `fillFacts` if missing; you may edit only that token plumbing in `pricing.ts`). The homepage FAQ in `landing.json` is handled in S4, do not edit `landing.json`.
5. Delete the stale line in `docs/money-lang-plan/MAP.md` (~line 101: old $1/$5 Haiku price with "about 1,66x" example).
6. New test `tests/site/dates.test.ts`: fails when `facts.json` / `mcp.json` / `SITE_PAGES` dates differ from the shared constant. Add a test that renders facts, pricing and landing text in all 3 languages and asserts every credit number equals `unitsFor(AI_PLAN_LIMITS[p].aiUsd)` for the plan (extend `tests/site/pricing.test.ts` if it already does part of this; avoid duplicating).

Files it owns: `src/lib/site/content.ts`, `src/lib/site/pages.ts`, `src/lib/site/content/facts.json`, `src/lib/site/content/mcp.json`, `src/lib/site/content/aeo/pricing.json`, `src/lib/site/llms.ts`, `src/lib/site/chrome.ts`, `src/lib/site/pricing.ts` (token plumbing only), `docs/money-lang-plan/MAP.md`, `tests/site/dates.test.ts`, `tests/site/pricing.test.ts`, `tests/site/outside-iraq.test.ts`, `tests/site/pricing-usd.test.ts`.

Acceptance checks: `npx vitest run tests/site` passes; grep shows no "Paying in Iraq" / "پارەدان لە عێراق" / "الدفع في العراق" in `src`; `/en/facts` data (render or JSON) contains the launch and yearly sentences in all 3 languages; llms.txt output still lists $10 and $110.

Must not change: any price or credit value, `unitsFor()`, `MCP_USD`; the ban on dinar amounts; `landing.json`.

---

## PR1: One catalog config for plans (phase 1, sonnet-high)

Goal: one `PLAN_DEFS` object per plan drives the values that today live in several tables, with every exported name and every value exactly as today. This is a refactor, not a price change.

Exact brief:
1. Create `src/lib/billing/catalog.ts` exporting `PLAN_DEFS` (array or record) with, per plan: `code`, `kind` ('AI' | 'SHOP' | 'MCP' | 'PACK'), `priceUsd`, `yearUsd?`, `aiUsd`, `opusUsd`, `accounts` (per platform), `uploadGb`, `mcp` (bool), `rank`, `labels {ckb, ar, en}`. Include the legacy shop plans (MERCHANT, PRO, MAX, UNLIMITED test) and keep the AI-versus-shop account-cap difference (AI 2/5/15, legacy shop 5/15/30, `account-limit.ts` takes the max of both): keep both numbers, source both from the catalog, add a comment that legacy shop plans are not sold to new buyers.
2. Make these existing exports derive from it with the same names and values (no caller changes): `AI_USD`, `SHOP_USD` (prices.ts), `AI_PLAN_LIMITS` (plans.ts), `SHOP_ACCOUNT_CAP` (account-limit.ts), `UPLOAD_GB_PER_MONTH` (upload-rules.ts), `PLAN_RANK` in `ai/catalog.ts` and `chat/tools/reads-accounts.ts` (one shared export), `DAILY_ANALYSES` (boost/caps.ts, only if it reduces to a catalog field without changing values; otherwise leave and list it in the report), `PLAN_LABEL`, `PLAN_LABEL_AR`, `PLAN_LABEL_EN`. Do not touch `SHOP_LIMITS` values beyond moving literal duplicates; `SHOP_LIMITS` may stay as is if deriving it would be risky (say so in the report).
3. Replace literal plan lists in `src/app/billing/page.tsx` (the hard list `['BASIC','PRO','MAX']`) and `billing-client.tsx` (`PLANS`) with loops over the catalog, same order and same output.
4. Tests: `tests/billing/catalog.test.ts`, a golden snapshot asserting every derived value equals today's literal (write the literals out in the test: AI_USD 9/19/39, SHOP_USD 10/16/39, AI credits 4/10/25, accounts AI 2/5/15 and shop 5/15/30/100, upload GB 10/50, labels, ranks). It must fail if a value moves. Also assert the AI tier's account cap is never lower than its store twin's unless listed in an explicit allow-list with the comment.
5. Run `tests/billing` and the whole suite.

Files it owns: `src/lib/billing/catalog.ts` (new), `src/lib/billing/prices.ts`, `src/lib/shop/plans.ts`, `src/lib/oauth/account-limit.ts`, `src/lib/upload-rules.ts`, `src/lib/boost/caps.ts`, `src/lib/ai/catalog.ts`, `src/lib/chat/tools/reads-accounts.ts`, `src/app/billing/page.tsx`, `src/app/billing/billing-client.tsx`, `tests/billing/catalog.test.ts`. Not owned: `wayl.ts`, `invoices.ts`, `src/lib/site/*`, `src/lib/assistant/knowledge.ts`.

Acceptance checks: `npx vitest run tests/billing tests/site` and the whole suite pass; `tests/billing/economics.test.ts:74` (SHOP MAX 39, 59,750 IQD) still passes; a diff of `usdToIqd` results for 9, 19, 39, 10, 16 is zero; `git diff` contains no change to a numeric price or credit literal other than moving it into the catalog.

Must not change: any price, credit, account cap, upload GB, label, rank value; Wayl code; `invoices.ts`; `Store.plan` enum; exported names.

---

## INV1: Sold-out honoured in buyer AI replies (phase 1, sonnet)

Goal: the AI smart reply never offers or confirms a sold-out variant, suggests in-stock alternatives, and the owner is flagged when a buyer asks for a sold-out thing.

Findings: the flag `ProductVariant.inStock` exists and fixed answers honour it. The smart-reply prompt has no sold-out rule: out-of-stock variants arrive only as a price line with the localized word "sold out", and the catalog lists sold-out products as on sale. No sold-out owner signal exists.

Exact brief:
1. `src/lib/shop/smart-glue.ts`: extend `SmartProduct` with `soldOut: string[]` (labels of out-of-stock variants) and `allSoldOut: boolean`; in `catalog()` put in-stock products first and drop (or clearly tag) products where `allSoldOut`.
2. `src/lib/shop/smart.ts`: in `buildUser` print "Sold out right now: <labels>" and "In stock alternatives: ..." under the asked product; in the system prompt add: "A size, colour or product listed as sold out must never be offered, confirmed or added to an order. If the buyer asks for it, say plainly it is not available now, suggest the in-stock options from the facts, and set needsOwner to true." Add the sold-out labels to `allowedWords` so the guard does not reject the reply. Do NOT change `checkReply`/`allowedNumbers` logic.
3. `src/lib/shop/pipeline.ts`: when the buyer's asked product is matched and fully sold out (`!inStockOf(product).length`) or the order step names a sold-out label, set `smartFlag = 'needs_you'` deterministically (not model-dependent), reusing the existing flag channel (read how `smartFlag` is persisted at ~line 278 and ~487 first). If the flag column cannot hold a reason, do not add a column: just use the flag. Never send extra messages to buyers; `rule.reply` (the owner's own text) stays verbatim with no alternative appended.
4. Tests: `tests/shop/ai.test.ts` (scripted model: facts with L sold out and M in stock; buyer asks "is L available?"; assert the prompt has the sold-out block, the reply does not offer L, needsOwner true; `catalog()` omits or de-ranks fully sold-out products) and `tests/shop/pipeline.test.ts` (fully sold-out asked product yields the alternative line and the `needs_you` flag). Use no real customer words, names or numbers.

Files it owns: `src/lib/shop/smart-glue.ts`, `src/lib/shop/smart.ts`, `src/lib/shop/pipeline.ts`, `tests/shop/ai.test.ts`, `tests/shop/pipeline.test.ts`. (Not `tests/golden/cases.ts`; that is INV2.)

Acceptance checks: `npx vitest run tests/shop` and the whole suite pass; no schema change; `git diff` leaves `checkReply`/`allowedNumbers` bodies untouched.

Must not change: the numbers/links/words guard and fixed-answer path; owner's `rule.reply` text; `ProductVariant.inStock` default true.

---

## F1b: "Choose from ChatGPT files" in the upload box (phase 2, sonnet-high)

Goal: when a generated picture cannot be passed through `fileParams`, the upload box lets the user pick it from the ChatGPT file library in one tap, instead of downloading by hand.

Exact brief:
1. `src/lib/mcp/upload-app.ts` (`uploadAppHtml`): feature-detect `window.openai?.selectFiles`. If present, show a second button "Choose from ChatGPT files" (all three languages, follow the strings already used in the box). On pick call `window.openai.getFileDownloadUrl({fileId})`, then POST `{t, step: 'fetch', url}` to `/api/mcp/upload`. Reuse the existing `ui/message` "said" path so the media id reaches the chat. Keep the device picker; the box must still work in Claude and other MCP Apps hosts without `window.openai` (the button is simply absent).
2. `src/app/api/mcp/upload/route.ts`: add the `fetch` step. It runs the same guarded `download()` + `readyFile()` + `uploadRuleFor` + `takeUploadSpace` + store as `add_chat_files` (import and reuse those functions from `chat-files.ts`; export them there only if not already exported, a minimal export change is allowed), returns the `mediaId`, and uses the same token and CORS rules as the PUT.
3. Tests: a unit test for the new step with a fake transport (pattern of `tests/mcp/chat-files.test.ts`); a test that the HTML contains no reference to `window.openai` outside the feature-detected branch; the existing upload tests pass.
4. In your report list the manual test the owner must run in ChatGPT (generated image, then the button).

Files it owns: `src/lib/mcp/upload-app.ts`, `src/app/api/mcp/upload/route.ts`, `tests/mcp/upload-fetch.test.ts` (new), plus the minimal export edit in `src/lib/mcp/tools/chat-files.ts` (allowed because F1 is finished).

Acceptance checks: `npx vitest run tests/mcp` and the whole suite pass; the guarded reader still rejects private addresses and non-http(s) in the new step (add a test).

Must not change: the PUT byte path and its 10 MB proxy fix (commit e691da9); the `openai/fileParams` schema; SSRF protections (`checkUrl`).

---

## S2: Social proof components (phase 2, sonnet)

Goal: slots for a demo, a trust bar and testimonials that render NOTHING until the owner fills real data.

Exact brief:
1. `src/lib/site/proof.ts` (pattern of `profiles.ts`, typed, all empty): `DEMO_VIDEO: { src?: string; poster?: string; captions?: Partial<Record<SiteLang,string>> } = {}`; `TESTIMONIALS: {quote: Record<SiteLang,string>; name: string; role: string; business?: string; avatar?: string; permission: true}[] = []`; `TRUST_METRICS: {id: string; value: string; label: Record<SiteLang,string>; asOf: string}[] = []`; `CASE_STUDIES` likewise. Comment: "a made-up number or quote is worse than none".
2. `src/app/(site)/_components/proof-views.tsx`: server components `DemoSlot`, `TrustBar`, `TestimonialCards`, each `return null` when its data is empty or any required field is blank. `DemoSlot` shows a `<video controls poster>` (or a youtube-nocookie embed) captioned with the four steps (comment, DM reply, voice note, order) in the page language.
3. Insert in `LandingView` (`views.tsx`): `DemoSlot` after the hero, `TrustBar` between the hero and "How it works", `TestimonialCards` before pricing (after audience). Add `.site-proof-*` rules to `site.css` reusing the feature-card styles and the 3-to-1 column breakpoint; use logical CSS properties for RTL.
4. Do NOT emit Review or AggregateRating JSON-LD. No new dependencies.
5. Test `tests/site/proof.test.ts`: (a) render `LandingView` with the empty config and assert no proof markup appears; (b) every testimonial has `permission: true` and all three languages; every metric has `asOf` and both a value and a label (run the checks against a fixture array, since the real arrays are empty); (c) with a fixture filled in, the components do render.

Files it owns: `src/lib/site/proof.ts` (new), `src/app/(site)/_components/proof-views.tsx` (new), `src/app/(site)/_components/views.tsx`, `src/app/(site)/site.css`, `tests/site/proof.test.ts` (new).

Acceptance checks: `npx vitest run tests/site` passes; rendered homepage HTML is byte-identical to before for all 3 languages (compare before and after on the empty config).

Must not change: no fabricated content; no structured data for proof; existing sections' order and text.

---

## PR2: Pricing proposal, UNPUBLISHED (phase 2, sonnet)

Goal: a reviewable proposal and guards for new tiers, with no live effect: nothing is sold, shown, or charged differently.

Exact brief:
1. `src/lib/billing/proposal.ts`: typed data for the proposal below. It must not be imported by any runtime path (no page, no checkout, no catalog). Header comment: "PROPOSAL, NOT LIVE. Needs owner approval."
2. `docs/pricing-proposal-2026-12.md`: the table, the margin math, and the open questions. All numbers are proposals:
   - Keep Basic $9 / $4 credit / 2 accounts, Pro $19 / $10 / 5, Max $39 / $25 / 15 (existing payers unchanged). Optional for NEW buyers only: Max with $20 credit (share about 54%) or $49 with $25 credit (about 54%).
   - New Agency S $99 / $45 credit / 40 accounts / 10 seats; M $249 / $110 / 100 / 25; L $599 / $270 / 300 / 60; above that custom manual invoice.
   - Annual = ten times monthly (two months free): Basic $90, Pro $190, Max $390, Agency S $990, M $2,490, L $5,990. Note annual Max is thin (about 81% cost share); recommend skipping it or a lower credit.
   - Packs: keep $5/$10/$25; add $50 and $100. Add-ons: extra 5 accounts $9/month, extra 5 seats $5/month, 20-video pack $4.99.
   - MCP stays $10 / $110 (note: $100 would match "two months free").
   - Margin worst case at 3% payment fee, infra $0.25 (no Opus) / $0.50 (Opus) / $1 (Agency): Basic 48.7% cost share, Pro 57.0%, Max 67.4%; Agency S 47.9%, M 46.0%, L 46.6%.
3. A test `tests/billing/proposal-margins.test.ts` that imports the proposal data and asserts each proposed plan's worst-case cost share is at most `ASSUMPTIONS.maxAiPlanCostShare` (0.7) using the same formula as `economics.ts` (`aiPlanWorstCase`: credit plus infra over net price). Do not edit `economics.ts`.
4. In the doc list the touch list a later implementation (D1) needs: `prices.ts` `AI_USD` and labels, `plans.ts` union and limit tables, `ai/catalog.ts` rank, `boost/caps.ts`, billing page, `chrome.ts` plans in 3 languages, knowledge.ts, env flags `AGENCY_ENABLED` and `ANNUAL_ENABLED` (gate the sale), seat enforcement only on new tiers, `invoices.ts` AI branch with day length (template: MCP year, `mcpDaysOf`, `tests/billing/mcp-year.test.ts`). After PR1 this touch list shrinks to the catalog plus translated copy; say so.

Files it owns: `src/lib/billing/proposal.ts` (new), `docs/pricing-proposal-2026-12.md` (new), `tests/billing/proposal-margins.test.ts` (new).

Acceptance checks: the new test passes; `grep -rn "billing/proposal" src` returns only the file itself; `git status` shows only the three new files.

Must not change: everything else. No price, credit, flag, or page text changes.

---

## INV2: Sold-out from the owner chat, per variant (phase 2, sonnet)

Goal: the owner can mark one size/colour sold out (or everything sold out) in a chat sentence or one tap, and the golden suite covers it.

Exact brief:
1. `src/lib/chat/tools/writes-new.ts` `update_product`: add an optional `variant` argument (label) so `inStock` applies to that variant; keep every existing argument name and behaviour working (old calls must give identical results). With no `variant` on a multi-variant product, `inStock: false` marks all variants out (instead of refusing); keep the refusal only for price or other fields that are ambiguous. `add_product` stays as is.
2. `src/app/app/products/products-client.tsx`: add a one-tap "sold out" toggle per product row (sets all variants `inStock=false`; tapping again restores them) using the existing `pr.inStock` strings or add `pr.soldOutAll` to `src/lib/i18n/{en,ckb,ar}.ts` (all three). Do not change the saved-variants shape sent at ~line 110 or the existing per-variant checkbox.
3. `tests/golden/cases.ts` (owner-chat shape `{name, app, owner, state, tools, expect}`): (a) "sold-out-variant-from-chat": owner says size L of a multi-variant product is finished, `list_products` returns the product, expect `update_product` with `inStock:false` and the variant label, and a reply that says it was switched off and never says it cannot; (b) "sold-out-single-product": owner says the product is sold out, expect `update_product {product, inStock:false}`. Fake data only.
4. `tests/assistant/run-tool.test.ts`: old-argument calls unchanged; new variant call works.
5. Do not run the real-model golden replay (`scripts/golden.mts` needs a key the orchestrator holds); say in the report that it must be run before shipping.

Files it owns: `src/lib/chat/tools/writes-new.ts`, `src/lib/chat/tools/reads-shape.ts`, `src/app/app/products/products-client.tsx`, `src/app/app/automation/actions.ts` (only if the toggle needs it), `src/lib/i18n/en.ts`, `src/lib/i18n/ckb.ts`, `src/lib/i18n/ar.ts`, `tests/golden/cases.ts`, `tests/assistant/run-tool.test.ts`.

Acceptance checks: `npx vitest run tests/assistant tests/shop` and the whole suite pass; if the `update_product` change reaches the MCP surface, the old args still work and the refresh step is stated in a tool result (`file-hints.ts`) per the repo rule (it is a chat tool, so most likely not applicable; say which).

Must not change: existing `update_product`/`add_product` argument names; the products save payload; `ProductVariant.inStock` default.

---

## S3: Homepage jargon (phase 3, sonnet)

Goal: the homepage hero and selling flow stop saying "through MCP", OAuth and client lists; technical wording stays on `/mcp`, `/connect-ai` and llms.txt.

Exact brief (do en, ku, ar together):
1. `landing.json` `lead`: drop "through MCP": en becomes "Use it on the web, or ask Claude or ChatGPT to run your social media for you: write the post, schedule it, answer the comments." Do the same in `definition`, and in the `aeo/home.json` definition replace "through MCP" with "inside Claude and ChatGPT". Translate the ku and ar equivalents.
2. Homepage MCP section: stop printing `mcpHubFor(lang).answer` (which carries "After you sign in with OAuth ..." and the OpenCode / Claude Code list). Add a landing-only field `landing.mcpBlock {title, body}`, en title "Run it from Claude or ChatGPT", body "Add one address, sign in, and ask in plain words: schedule this week, reply to my comments, make a video ad. You approve every public post." Render it in `LandingView` (the MCP section at ~lines 121-132 of `views.tsx`), keeping the links to `/mcp` and `/connect-ai` and the Claude directory chip.
3. `mcp.json`: in the hub answer move the "OpenCode / Claude Code / Antigravity / Cursor / VS Code" list to the FAQ and connect page; platform page H1s become "Facebook MCP server for Claude and ChatGPT" (same for the other four platforms) and their metaDescriptions drop OpenCode/Claude Code. Rename the "What an MCP server is" section heading to "For developers" only if it reads naturally. Keep "OAuth 2.1" and "streamable HTTP" in that section and in FAQ.
4. `chrome.ts` connect-page metaTitle and `aeo/connect-ai.json`: keep the OAuth explanation (directory reviewers read it) but lead with "Claude and ChatGPT"; do not remove it.
5. `mcp.json` example "Publish a text post that only people in Iraq can see." becomes "only people in one country" (en, ku, ar).
6. Run `tests/site` and fix any test that asserted removed strings (update the assertion, do not weaken coverage).

Files it owns: `src/lib/site/content/landing.json`, `src/lib/site/content/aeo/home.json`, `src/lib/site/content/mcp.json`, `src/lib/site/content/aeo/connect-ai.json`, `src/lib/site/chrome.ts`, `src/app/(site)/_components/views.tsx`, `src/app/(site)/_components/mcp-views.tsx`, `tests/site/content.test.ts`, `tests/site/connect-ai.test.ts`.

Acceptance checks: `npx vitest run tests/site` passes; grep of the rendered `/en` data shows no "OAuth", "OpenCode", "Claude Code" and no "through MCP" in the hero or homepage MCP section; `/mcp` and `/connect-ai` still contain the OAuth explanation; llms.txt unchanged.

Must not change: the MCP endpoint address `https://gituas.com/mcp`, `CLAUDE_DIRECTORY_URL` chip, the OAuth explanation on `/connect-ai`, `llms.ts` wording, honest claims about which clients work (do not claim more).

---

## PR3: Top-up pack units with the spend margin (phase 3, haiku, BLOCKED until owner approves decision 5)

Goal: the public pricing page, llms.txt, FAQ and billing page show what a pack really buys. Top-up spend is charged at cost +30%, so `$5` buys 16,025 replies, not 20,833. Price and balance logic do not change.

Exact brief:
1. `src/lib/site/pricing.ts` `topupRows` (~line 114): use `unitsFor(usd / (1 + TOPUP_MARGIN))`. `src/app/billing/page.tsx` `perDollar` (~line 83): same. Plan credit units (not marked up) stay as they are.
2. Update tests that pin the old pack numbers (`tests/site/pricing.test.ts`, `tests/billing/units.test.ts` only for the pack case) and add a test that a $5 pack shows `unitsFor(5/1.3)`. Add a test that plan units still equal `unitsFor(aiUsd)`.
3. List in the report every page and file whose shown pack numbers change (pricing page ×3 languages, llms.txt, JSON-LD, facts, billing page).

Files it owns: `src/lib/site/pricing.ts`, `src/app/billing/page.tsx`, `tests/site/pricing.test.ts`, `tests/billing/units.test.ts`.

Acceptance checks: `npx vitest run tests/site tests/billing` passes; no other number changes.

Must not change: `TOPUP_USD`, `TOPUP_MARGIN`, `creditCharge`, `Tenant.aiCreditUsd` balances.

---

## S4: Disclaimers and global framing on the homepage (phase 4, sonnet)

Goal: the homepage sells outcomes with the guardrail stated as a feature; defensive "cannot" wording lives in the deep pages that already hold it; ku and ar leads stop reading as Iraq-only sellers; the "Paying in Iraq" idea is gone from the home FAQ and notes.

Exact brief (en, ku, ar together, search by key not by line number):
1. DM feature card: replace "If your data holds a wrong price, the reply repeats it" with a positive sentence. en: "Replies in the language and script the buyer used (Sorani, Badini, Arabic, English, or Kurdish in Latin letters), in your tone and words. Prices come only from your product data: any reply with a number it cannot confirm goes to you instead of the buyer. Haggling, complaints and unclear messages go to you too." Same removal in the FAQ "Which languages does Gituas reply in?".
2. Voice card and FAQ: en "Buyers' voice notes on Instagram and Messenger are turned into text and answered, in Kurdish (paid plans). Anything unclear is flagged for you, never guessed." Remove "can mishear" from the homepage and from the `aeo/home.json` voice list item.
3. `pricing.note` on the homepage: shorten to "Each plan includes a monthly AI credit, shown as about N replies or about N videos. Longer replies and longer videos use more." (keep the tokens). The full "estimates at today's AI prices, rounded down" sentence stays on `/pricing` and `/facts`.
4. Add one trust line under the DM card or the features section: "How Gituas keeps replies safe: it checks every number against your product data and hands anything uncertain to you." linking to `/guides/ai-replies-without-inventing-prices`. Add a homepage FAQ item "Can it give a wrong price?" using the existing wording from `guides/automatic-replies-facebook-instagram-comments.json` (~lines 128-129) so the honest answer stays one click away and in FAQPage JSON-LD.
5. Free MCP reads in the homepage FAQ: use `{mcpReadsPerDay}` (token added by S1) instead of "fair-use limit".
6. Global framing: rewrite `ar` and `ku` `lead` and `definition` to mirror the English global lead (AI social media manager for creators and businesses anywhere; posts and schedules to Facebook, Instagram, TikTok and YouTube; makes AI pictures and video ads; answers in Kurdish, Arabic, English; collects orders). On `/ku` keep Sorani, Badini, Latin-script strength and Wayl as a prominent second sentence. Update `ku` and `ar` `metaTitle`/`metaDescription` to the five-platform global line used by English.
7. `seo.ts`: `areaServed` becomes `{"@type":"Place","name":"Worldwide"}` (remove the Kurdistan and Iraq entries); keep contactPoint languages.
8. Home FAQ "Does Gituas buy Meta ads for me?": "Paying for Meta ads needs a card Meta accepts; in some countries, such as Iraq, that means an international card." Outside note: "Plans are priced in US dollars and paid by bank card through Wayl." (drop "which charges in Iraqi dinar").
9. COD as one example, not the frame: feature card "It fits cash on delivery" becomes "Fits cash on delivery and prepaid orders."; audience card "Sellers who take cash on delivery" becomes "Sellers who take orders by DM" with cash on delivery as one line.
10. `guides/automatic-replies-facebook-instagram-comments.json` ~line 22: "Online selling in Kurdistan and Iraq" becomes "In many markets" (all 3 languages).
11. Bump `updated` in `aeo/home.json`, `pages.ts` for `/` and the changed guide (use the shared constant from S1).

Files it owns: `src/lib/site/content/landing.json`, `src/lib/site/content/aeo/home.json`, `src/lib/site/content/guides/automatic-replies-facebook-instagram-comments.json`, `src/lib/site/seo.ts`, `src/app/(site)/_components/views.tsx` (only if the trust line needs markup), `tests/site/content.test.ts`, `tests/site/outside-iraq.test.ts`.

Acceptance checks: `npx vitest run tests/site` passes (3-language parity, no dinar amounts, meta lengths); grep of landing and `aeo/home.json` finds none of: "repeats it", "mishear", "Kurdistan and Iraq", "Paying in Iraq"; JSON-LD `areaServed` is Worldwide; the deep pages (`features/*`, `guides/ai-replies-without-inventing-prices`, `facts.json`) still contain their disclaimers.

Must not change: the behaviours and claims themselves; the disclaimers on the deep pages and terms/legal pages; the Iraq/Kurdistan guide and MangBot compare pages; `wontDo` lists; Wayl as the path; no claims about payment methods that are not live (bank card via Wayl only).

---

## S5: Homepage outcome rewrite (phase 5, sonnet-high, needs owner approval of wording)

Goal: the hero and steps sell the result (answer every comment and message in seconds, turn them into orders); feature cards start with the selling flow.

Exact brief:
1. h1 en: "Reply to every comment and message in seconds, and turn them into orders" (the platform list stays in the lead). Lead en: "Gituas is an AI social media manager. A buyer comments 'how much?': within about half a minute they get a short public reply and the price in a private message, day or night. Voice notes are understood, orders are collected in the chat, and you also post, schedule and make AI pictures and video ads. Use it on the web, or ask Claude or ChatGPT to run it for you." Translate ku (Sorani) and ar with the same meaning; keep the platform list; keep Sorani/Badini/Latin-script strength prominent on `/ku`.
2. Steps: 1 "Connect your accounts (2 minutes)", 2 "Add your products and say how you talk", 3 "Gituas answers; you only see what needs you".
3. Reorder `landing.features` so the first four are comments, DMs, voice notes, orders; then publishing, video, pictures; then insights, boost, assistant, page clean. Because `FEATURE_PAGE`/`FEATURE_GUIDE` in `src/lib/site/feature-guides.ts` are indexed by position, reorder those arrays in the same change and in all 3 languages; update `tests/site/aeo-views.test.ts` (~line 70) consistently. Add the reliability line "It answers with your prices only, and hands haggling, complaints and unclear messages to you." as a feature body.
4. Numbers: only claims already made on the site ("about half a minute", 24-hour WhatsApp window, plan numbers through tokens). No "guaranteed" or invented results.

Files it owns: `src/lib/site/content/landing.json`, `src/lib/site/content/aeo/home.json`, `src/lib/site/feature-guides.ts`, `tests/site/aeo-views.test.ts`, `tests/site/content.test.ts`.

Acceptance checks: `npx vitest run tests/site` passes; every feature card still links to the correct page (test or a manual list of index to page pairs in the report); 3-language parity.

Must not change: FAQ content, pricing tokens, S3/S4 results, no new numeric claims.

---

## Z1: Final verification (phase 6, haiku)

Goal: prove the whole set is consistent before the orchestrator ships.

Exact brief: run `npx vitest run` (whole suite), `npx tsc --noEmit` (or the repo's type check script), and `npm run ship -- --check` (this does NOT deploy). Then fetch with curl the live pages `/en`, `/ku`, `/ar`, `/en/pricing`, `/en/facts`, `/en/mcp` and `https://gituas.com/llms.txt` ONLY to record the current values for the report (live pages will not change until the orchestrator ships). From the local build or render, list: the "checked on" date on each page, the three credit numbers per plan, the MCP price sentences, and confirm none of the strings listed in the S3/S4 acceptance checks remain. Return a table of failures; do not fix anything. Never print secrets.

Files it owns: none (read-only).

---

## D1 and D2 (deferred, not dispatched)

D1: Agency tiers, annual billing codes (`BASIC_YEAR` etc., helpers `aiPlanOf`, `aiDaysOf`, `invoices.ts` AI branch with day length, refill and reminders using `aiPlanOf`), add-ons and bigger packs, behind `AGENCY_ENABLED` / `ANNUAL_ENABLED`. Only after PR2 numbers are approved. Pattern: MCP yearly (`prices.ts` `MCP_YEAR_PLAN`, `tests/billing/mcp-year.test.ts`). Seat caps enforced only on new tiers and never remove an existing member.

D2: nullable `ProductVariant.stockQty Int?` and `soldOutNote String?`; null means "unlimited, use `inStock` only"; when set and it reaches 0 on order confirmation, set `inStock=false` in the same transaction (`src/lib/orders/collect.ts`). Additive only; the owner runs `prisma db push`.
