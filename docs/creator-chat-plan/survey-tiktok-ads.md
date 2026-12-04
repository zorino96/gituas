# Survey: tiktok-ads (2026-12-04, read-only)

## Summary
The branch is mostly obsolete, and only the OAuth plumbing (about 100 lines) is worth keeping. `tiktok-boost` is the Aug 2026 "boost brief" feature plus a TIKTOK_ADS OAuth provider. It touches 25 files (+4786/-883, most of it package-lock.json). Master already has everything the other 20+ files tried to build, in a different shape: `/app/boost`, the chat tool registry, and the MCP tools.

**What the branch adds**
- Docs: a spec and a plan.
- `src/app/ads/*` (layout, page, boost-client, actions): a standalone `/ads` page gated by `TIKTOK_BOOST_ENABLED`. It takes a pasted TikTok post link plus a free-text prompt and produces a boost brief (locations, age, gender, interests, objective, budget, days, Sorani ad copy, hashtags). It saves an `AdCampaign` row with status DRAFT. It does NOT call the TikTok Marketing API; the owner copies the brief into TikTok's Promote screen.
- `src/lib/ads/*`: `tiktok-brief.ts` (link parser and spend resolver), `tiktok-catalogue.ts` (hand-read Ads Manager lists), `tiktok-targeting.ts` (Gemini call), `prompt-spend.ts`, `wallet.ts`, plus tests.
- `src/lib/money.ts`: minor-unit helper for currencies with no subunit, like IQD.
- OAuth, the only part with lasting value: `OAuthProvider` enum gets TIKTOK_ADS (the only schema change; no tables or columns). `registry.ts` adds the TIKTOK_ADS entry (portal URL, token URL, `category: "ads"`, display-only scopes). `flow.ts` adds the authorize URL with ONLY `app_id`, `state` and `redirect_uri`, then a JSON POST token exchange that treats `code: 0` as the only success signal. The token has no expiry and no refresh. It then calls `/oauth2/advertiser/get/` with an `Access-Token` header to name the credential after the first advertiser. The callback reads `auth_code` as well as `code`.
- Env names: `TIKTOK_ADS_APP_ID` and `TIKTOK_ADS_SECRET` (these are the OAuth ones and are not in the branch's `.env.example`), and the old flag `TIKTOK_BOOST_ENABLED`.

**Difficulty of bringing it onto master**
- Branch point is 162b1a14 (Aug 2026), and master is far ahead.
- `git merge-tree` reports 5 conflicts: `.env.example`, `package-lock.json`, `package.json`, `vitest.config.ts` (add/add), and the oauth callback route.
- All 5 are trivial or should simply take master's side. For `package.json` and `vitest.config.ts`, master already has vitest ^3.2.7, a `test` script, and a tests/ directory. The branch's vitest ^2.1.9 and its src/**/*.test.ts config should be dropped.
- The callback conflict is one line. Master's callback was rewritten (publicUrl, errorHome, cross-origin hop), so re-apply only `?? url.searchParams.get("auth_code")`.
- `prisma/schema.prisma`, `registry.ts` and `flow.ts` auto-merge cleanly.
- Do NOT merge the branch wholesale. Cherry-pick the OAuth hunks only (commit 491b116 minus the callback/package noise).
- Anything else will not compile or is dead on master:
  - `src/lib/gemini` does not exist on master, so `tiktok-targeting.ts` breaks. The AI layer is now `src/lib/ai` (Anthropic Haiku via kurd.gg, DeepSeek stand-by).
  - `src/lib/money.ts` does not exist on master.
  - `/ads/layout.tsx` links to `/dashboard`, which was retired, and uses the old `auth()` plus `ownerId` tenant lookup instead of `currentWorkspace()`.
  - `wallet.ts` depends on the old Wallet and AdCampaign model. Ad spend is paid in TikTok, not Gituas.
  - The `TIKTOK_BOOST_ENABLED` / Meta-review-isolation rationale no longer applies.
  - The catalogue's interest list is explicitly only a seven-item "recommended categories" subset.

**What is obsolete on master today**
- The standalone `/ads` page. The product surface is now `/app/boost` (Facebook and Instagram post list plus AI analysis, `analyzePostAction`), chat tools in `src/lib/chat/tools/*`, and MCP tools in `src/lib/mcp/tools/*`.
- The Gemini brief generator, the Gituas wallet/hold logic, vitest 2 setup, and the standalone layout.
- Sorani-only copy and the per-prompt spend extractor (can be reused as ideas only).
- Master also has `src/lib/ads/meta-ads.ts`, a Meta campaign launcher that uses an `OAuthCredential` keyed by `act_<id>`. This is the template for a TikTok launcher.

**Smallest useful plan to ship "boost a post on TikTok" (two stages)**

Stage 1 is a brief plus a deep link, with no Marketing API writes. It is low risk and uses the approved app only for connecting the advertiser account.
1. Cherry-pick the TIKTOK_ADS OAuth pieces: enum value (needs `prisma db push`, which is additive; the agent may do it), registry entry, flow.ts branches, callback `auth_code`. Add `TIKTOK_ADS_APP_ID` and `TIKTOK_ADS_SECRET` to `.env.example`. On master, `src/app/mcp-link/connect/actions.ts` has a hard-coded PROVIDERS set (facebook, instagram, tiktok, youtube); add `tiktok_ads` there only if the MCP connect-link flow should offer it.
2. Add a "Connect TikTok Ads" row in `/app/settings` using the existing connect flow. Check how settings and `connections` enumerate providers so the new `category: "ads"` entry shows up (nothing on master currently filters by category).
3. Add a TikTok section to `/app/boost`: the shop pastes or picks a TikTok post, and the existing AI layer (not Gemini) returns a brief. Reuse the branch's `parseTikTokPostUrl`, `resolveSpend` idea, and catalogue. Put `toMinor` into a small local helper because IQD has no subunit. Master has no TikTok post list. TikTok posts made through Gituas are in `ScheduledPost`/publish records, and older posts need a pasted link or the `video.list` scope.
4. Add a chat tool (`src/lib/chat/tools/writes-*.ts`, using `defineWrite` so the card plus Confirm pattern applies) called e.g. `boost_tiktok_post`, and a matching read tool `get_tiktok_boost_brief`. For MCP, expose only the brief/read tool, or a `links.ts`-style personal link that opens a confirm page. The MCP header comment says "nothing destructive, standing or money is ever listed", so any launch must be confirmed in the Gituas app, not directly by the AI app.

Stage 2 creates the campaign through the Marketing API (v1.3). Needs the owner to confirm the approved scopes in the portal first.
5. Add `src/lib/ads/tiktok-ads.ts` modelled on `meta-ads.ts`. Load the TIKTOK_ADS `OAuthCredential` (token is permanent; decrypt with `vaultDecrypt`), then `campaign/create` → `adgroup/create` (budget, schedule, targeting with real location/interest ids fetched from `tool/region` and `tool/interest_category`) → `ad/create`. A post boost is a Spark Ad, so it needs an identity of type AUTH_CODE or BC_AUTH_TT. The creator generates the Spark Ads authorization code in the TikTok app (post settings → ad authorization) and the shop pastes it. Create everything as DISABLE/paused, store the ids in an `AdCampaign` row, and have the owner resume it in TikTok Ads Manager. The unverified bits are the exact approved scopes of "Gituas Ads" and the Spark Ad authorization path. Confirm both against the approved app before building.
6. Add a plan gate (for example Pro/Max, or a counted free allowance) and an audit log entry, following the `boost` allowance pattern (`dailyAllowance`).

Stage 1 plus the connect flow is roughly a day of work. Stage 2 is another 2 to 4 days, mostly because of Spark Ads authorization, targeting id mapping and review-risk testing.

## Steps
- Create a branch from master, e.g. `tiktok-ads-oauth`. Do not merge `tiktok-boost`. Cherry-pick only the TIKTOK_ADS OAuth hunks: the `prisma/schema.prisma` enum value, the `src/lib/oauth/registry.ts` entry, the `src/lib/oauth/flow.ts` authorize/exchange/advertiser branches, and the one-line `auth_code` fallback in the callback route (applied by hand onto master's rewritten callback). Skip package.json, package-lock.json, vitest.config.ts and `.env.example` conflicts (take master).
- Add TIKTOK_ADS_APP_ID and TIKTOK_ADS_SECRET to `.env.example`. Run `prisma db push` (additive enum change; the agent is allowed to do this) and regenerate the client. Add `tiktok_ads` to the PROVIDERS set in `src/app/mcp-link/connect/actions.ts` only if MCP connect links should offer it.
- Show a Connect TikTok Ads row in `/app/settings` and make sure the connect state's `redirectTo` returns the person to settings or boost. Test the full connect with the owner's own advertiser account in TikTok. Verify that `/oauth2/advertiser/get/` returns the advertiser and that the credential is stored as providerAccountId = advertiser_id.
- Stage 1: add a TikTok section to `/app/boost`. A shop pastes a TikTok post link (reuse `parseTikTokPostUrl` from the branch), the existing `src/lib/ai` provider (not Gemini) returns a brief restricted to a catalogue of real TikTok options, and it saves a DRAFT `AdCampaign` with the targeting JSON. Add a small local minor-unit helper for IQD instead of importing the branch's `money.ts`. Include a deep link to TikTok Ads Manager.
- Add a chat write tool `boost_tiktok_post` (card plus Confirm, via `defineWrite`) and a read tool for the brief. Add an MCP read tool and/or a personal-link tool so the AI app can prepare a boost and send the user to a Gituas confirm page. Do not let MCP spend or launch directly.
- Stage 2: add `src/lib/ads/tiktok-ads.ts` modelled on `meta-ads.ts` (campaign → ad group → ad, created paused, ids stored on the `AdCampaign` row). First confirm in the TikTok portal which scopes the approved app has and how Spark Ads authorization works for the app (AUTH_CODE pasted by the creator, or Business Center linking). Map targeting labels to real location and interest ids with the `tool/region` and `tool/interest_category` endpoints. Gate by plan, add an audit log entry and a daily or monthly cap.
- Write tests in `tests/` (master's vitest layout), covering the link parser, the OAuth exchange parsing (`code !== 0` must fail even on HTTP 200), and the tool card refusing a post from another workspace. Run `npm run build` and `npm test` before pushing.

## Risks
- Cherry-picking the wrong way pulls in stale code: the branch's Gemini import (`@/lib/gemini` does not exist on master), `/dashboard` links, the old wallet model and the vitest 2 config would all break the build or add dead code. Mitigation: cherry-pick hunks only, never merge.
- The approved app's actual scopes are unknown to me. The branch registry lists ad_account_management, ads_management, reporting, creative_management and ad_comments for display only; the real grant is whatever the portal approved, and it cannot be narrowed per connect. If Spark Ads or creative scopes were not approved, Stage 2 cannot launch ads.
- Boosting an organic TikTok post (Spark Ad) needs the creator's authorization code or Business Center link. The branch has no Spark Ads authorization logic at all. The API field names and flow here come from general knowledge of the Marketing API and must be checked against the portal docs before building.
- The branch's targeting catalogue is only seven interests read by hand from the Gituas0608 account in Aug 2026. TikTok's real taxonomy and location ids must come from the API, or the brief will name options that do not exist.
- No TikTok post list exists on master. Boost lists only FB and IG posts, so TikTok posts must come from a pasted link or from Gituas-published posts. Adding `video.list` would force every connected TikTok user to reconsent and could affect the TikTok app audit (follow-up sent 2026-12-04).
- The token has no expiry and no refresh. It is stored encrypted via vault like the others, but a revoked authorization will only show up as an API error, so surface a 'reconnect' state.
- Real money is spent on TikTok. Creating ads paused plus owner-resume in TikTok Ads Manager keeps Gituas out of payment flow. The MCP policy comment says money actions are never exposed, so launch must stay a confirmed in-app action.
- Per the owner's records, TikTok has rejected agent-recorded review videos. If the Gituas Ads app needs further review or demo for new scopes, the owner must record it by hand.

## Owner actions
- Put the app secret for 'Gituas Ads' (app id 7673436346869874708) into Railway as `TIKTOK_ADS_SECRET`, and the app id as `TIKTOK_ADS_APP_ID`. Also confirm the portal's redirect URI is the `https://gituas.com/api/oauth/tiktok_ads/callback` style address the registry builds (and the www/app domains used for the callback hop).
- Open the approved app in business-api.tiktok.com and tell me the granted scopes/permissions (and whether Spark Ads / Business Center authorization is included), so Stage 2 can be built against what is really approved.
- Provide or confirm a TikTok For Business advertiser account (the Gituas0608 account used in Aug 2026 is mentioned in the branch) linked to the same TikTok Business Center, for testing the connect flow. Each shop owner links their own advertiser account via the OAuth consent screen.
- Decide who pays for ads: the plan is that ad spend is billed by TikTok to the advertiser's own payment method in TikTok Ads Manager, and Gituas never touches or holds ad money. Each shop must add a payment method in TikTok. Gituas charges only its own plan fee.
- Decide the plan gate for boosting (e.g. Pro/Max only or a counted free allowance) and whether MCP exposes only the brief or also a personal confirm link.
- Run `prisma db push` for the enum addition, or tell me to run it (it is additive).

Effort: Stage 1 (connect TikTok Ads + AI brief in /app/boost + chat/MCP brief tool): about 1 day. Stage 2 (real campaign creation via Marketing API with Spark Ad authorization and ids mapping): about 2 to 4 more days, depending on the approved scopes. Merge conflicts themselves are minor (5 trivial files); the real work is rebuilding the UI and tools in the current chat-first app instead of porting the old /ads page.
