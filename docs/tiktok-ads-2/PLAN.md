# TikTok Ads stage 2: Gituas creates the campaign (paused)

Status: **built behind the gate** (commit "TIKTOK-ADS-2"). Stage 1 (430ffeb) shipped the connection, the AI plan and the read
tool. Section 14 lists where the code differs from this plan and why. Any line marked **VERIFY** must still be checked on the
sandbox advertiser before `TIKTOK_ADS_CREATE_TENANTS` gets a real workspace.

## 0. Summary

- From a saved AI plan (`TT:<key>` in the boost cache), the owner opens **Create at TikTok**, can change the daily budget (in the
  ad account's currency), the days, the places and the ages, sees one confirmation screen with the exact numbers, and presses
  **Create (paused)**. Gituas then creates **campaign, ad group and ad, all with `operation_status: DISABLE`**. No money can be
  spent by anything Gituas does.
- **Turning it on happens only in TikTok Ads Manager.** Gituas shows an **Open in TikTok Ads Manager** button and no in-app
  switch. Chat and MCP have no "turn on" tool.
- **Creative = Spark Ads** (the owner's real TikTok post, `tiktok_item_id`), using the TikTok account the owner **linked to the ad
  account** (`TT_USER` / `BC_AUTH_TT`). If none is linked, the owner can paste a **Spark ad code** from the TikTok app
  (`AUTH_CODE`). Uploading the video under a made-up name (`CUSTOMIZED_USER`) is **not built**: TikTok is phasing Custom
  Identity out for new campaigns from early 2026 (section 2).
- Gate: `TIKTOK_ADS_CREATE=1`, or the workspace id in `TIKTOK_ADS_CREATE_TENANTS`. Otherwise everything stays exactly as today
  ("coming soon").
- New table `TikTokAdCampaign` (one row per create attempt, unique idempotency key, inserted **before** the first TikTok call).
- Chat gets one confirmed write tool, `create_tiktok_campaign` (card + Confirm, never auto-run). MCP gets **no** write tool in
  stage 2; the MCP read tool points to the Boost page.

## 1. Sources used

Official reference pages (TikTok API for Business, v1.3). The portal renders with JavaScript, so the parameter lists were read
from TikTok's own official SDK, which is generated from the same spec and links each method to the page below:
https://github.com/tiktok/tiktok-business-api-sdk (`java_sdk/docs/*.md`, `yml_files/*.yml`).

| Call | Official page |
|---|---|
| `POST campaign/create/` | https://business-api.tiktok.com/portal/docs?id=1739318962329602 |
| `POST campaign/status/update/` | https://business-api.tiktok.com/portal/docs?id=1739320994354178 |
| `POST adgroup/create/` | https://business-api.tiktok.com/portal/docs?id=1739499616346114 |
| `POST ad/create/` | https://business-api.tiktok.com/portal/docs?id=1739953377508354 |
| `GET identity/get/` | https://business-api.tiktok.com/portal/docs?id=1740218420781057 |
| `POST identity/create/` (Custom Identity) | https://business-api.tiktok.com/portal/docs?id=1740654203526146 |
| `GET identity/video/info/` (post info for AUTH_CODE / TT_USER / BC_AUTH_TT) | https://business-api.tiktok.com/portal/docs?id=1738958351620097 |
| `POST file/video/ad/upload/` | https://business-api.tiktok.com/portal/docs?id=1737587322856449 |
| `GET file/video/ad/info/` | https://business-api.tiktok.com/portal/docs?id=1740050161973250 |
| `POST file/image/ad/upload/` | https://business-api.tiktok.com/portal/docs?id=1739067433456642 |
| `GET tool/region/` | https://business-api.tiktok.com/portal/docs?id=1737189539571713 |
| `GET tool/interest_category/` | https://business-api.tiktok.com/portal/docs?id=1737174348712961 |
| `POST tool/targeting/search/` | https://business-api.tiktok.com/portal/docs?id=1761236883355649 |
| Placement enum | https://business-api.tiktok.com/portal/docs?id=1737174886619138 |
| Objectives | https://business-api.tiktok.com/portal/docs?id=1737585562434561 |
| Authentication (`Access-Token` header) | https://business-api.tiktok.com/portal/docs?id=1738373164380162 |

TikTok help centre (rules the API enforces the same way, **VERIFY** on sandbox):

- Budget minimums: https://ads.tiktok.com/help/article/budget?lang=en (campaign daily and lifetime > 50 USD; ad group daily
  > 20 USD; ad group lifetime >= days x 20 USD).
- Identity and Spark Ads: https://ads.tiktok.com/help/article/identity ,
  https://ads.tiktok.com/help/article/how-to-link-tiktok-accounts-as-ad-delivery-assets-in-ads-manager ,
  https://ads.tiktok.com/business/library/SparkAds.pdf
- Custom Identity phase-out: https://ads.tiktok.com/business/en-CA/blog/custom-identity-transition ("starting in early 2026",
  new campaigns must run from a real TikTok profile; Spark Ads named as the path).

Not found in the SDK and therefore **VERIFY** before coding: the Spark code endpoints `POST tt_video/authorize/` and
`GET tt_video/info/`, and `GET identity/video/get/` (list the posts of an identity). They are documented in the portal under
"Spark Ads"; their names here come from earlier knowledge of v1.3.

## 2. Creative: which way and why

| Way | What the owner must do | Works with our scopes | Verdict |
|---|---|---|---|
| **A. Spark, linked account** (`TT_USER` or `BC_AUTH_TT`) | Once: link their TikTok account to the ad account (Ads Manager > Assets > Identity, or Business Center > TikTok accounts; QR or login). | Yes: `identity/get` and `identity/video/info` are Ads management / Creative management calls. **VERIFY** on sandbox. | **Primary.** Real post, real profile, likes and follows go to the shop's account. Any post of that account works, including ones published outside Gituas and pasted-link plans. |
| **B. Spark, ad code** (`AUTH_CODE`) | Per post: in the TikTok app, post > ... > Ad settings > turn on "Ad authorization" > Generate code; paste it in Gituas. | Yes (Creative management). **VERIFY** `tt_video/authorize`. | **Fallback** when no account is linked. One paste, no Business Center needed. The code's expiry limits the campaign's end date. |
| C. Upload by URL + Custom Identity (`CUSTOMIZED_USER`) | Nothing. | Yes. | **Not built.** TikTok is removing Custom Identity for new campaigns from early 2026 (blog above), so this path would break or be refused now (Dec 2026). It would also need the media path Gituas does not record for TikTok posts today (`publish-core.ts` keeps only target/accountId/url/publishId), and the ad would show a fake profile instead of the shop's own. |

Why our OAuth tokens are not enough on their own: the organic TikTok login (provider `TIKTOK`) grants Content Posting scopes,
and the Gituas Ads app grants ad account / ads / reporting / creative / comments scopes. Neither lets Gituas *authorize a post
for ads* by itself; TikTok requires the post owner's own step (linking the account, or making a code). Both steps are short and
done once (A) or once per post (B).

Consequence: **no change to `publish-core.ts` or to the MCP TikTok link flow is needed.** The stage-1 note about recording
`mediaPath` is dropped.

### Finding the post's `item_id`

- Plan made from a Gituas post (`source.kind = "post"`, `ref = publishId`): call `fetchTikTokPostStatus(publishId)`
  (`src/lib/publishers/tiktok.ts`) with the organic TikTok token; `publiclyAvailablePostId` is the `item_id`. If it is missing
  (post still private or processing) the confirm screen says so and offers way B.
- Plan made from a pasted link (`kind = "link"`): `parseTikTokPostUrl(ref)` gives the video id = `item_id`.
- Way A: `GET identity/get/?advertiser_id=..` (no type filter), keep `TT_USER` and `BC_AUTH_TT`. Pick the one whose
  `display_name` / username matches the connected organic TikTok account (`OAuthCredential` provider `TIKTOK`,
  `providerAccountName`); if several and no match, the owner picks on the confirm screen. Then
  `GET identity/video/info/?advertiser_id&identity_type&identity_id[&identity_authorized_bc_id]&item_id` must succeed: that proves
  the post belongs to that identity and gives caption + cover for the confirm screen. Failure -> "This post is not on the linked
  account" + way B.
- Way B: `POST tt_video/authorize/ {advertiser_id, auth_code}` then `GET tt_video/info/?advertiser_id&auth_code` -> `item_id`,
  `identity_id`, authorization end time, caption, cover (**VERIFY** field names). If the code's `item_id` differs from the plan's
  post, the confirm screen shows the code's post (cover + caption) and says "This code is for this post" so the owner sees what
  will run. If the authorization ends before the campaign's last day, refuse: "The code ends on <date>. Make a code for at least
  N days."

## 3. The calls, in order

Base `https://business-api.tiktok.com/open_api/v1.3/`. Header `Access-Token: <vaultDecrypt(cred.tokenEncrypted)>`,
`Content-Type: application/json`. Every answer is HTTP 200 with `{ code, message, request_id, data }`; `code !== 0` is an error.
Timeouts: 15 s per call, whole create <= 50 s (chat tool is `long: true`, so it has its own request).

### 3.1 Prepare (no writes at TikTok, used by the confirm screen and the chat card)

1. `GET advertiser/info/?advertiser_ids=["<id>"]&fields=["currency","timezone","display_timezone","status","name"]`
   - `status` must be `STATUS_ENABLE` (else "Your ad account is not active at TikTok").
   - `currency`: stage 2 supports **USD only** (Iraq ad accounts bill in USD). Any other currency -> refuse with the plain
     message "Your ad account uses {currency}. Gituas can create campaigns only for USD accounts for now." plus the Ads Manager
     button. (Adding a currency later = add its row to the minimum/maximum table in `tiktok-limits.ts`.)
2. Identity + post (section 2).
3. Targeting ids (cached in memory 24 h per advertiser):
   - Locations: `GET tool/region/?advertiser_id&placements=["PLACEMENT_TIKTOK"]&objective_type=<obj>&level_range=TO_PROVINCE`.
     Match catalogue labels by English name (Iraq country; Erbil, Sulaymaniyah, Duhok, Halabja, Kirkuk, Baghdad, Basra, Mosul,
     Najaf, Karbala as provinces/cities; Mosul -> Nineveh, Sulaymaniyah spelling variants are mapped in the catalogue
     `aliases`). Unmatched labels are listed on the confirm screen as "not available at TikTok" and dropped; if nothing is left,
     refuse. If both Iraq and a city are chosen, send only Iraq (TikTok refuses parent + child).
   - Interests: `GET tool/interest_category/?advertiser_id&version=2&placements=["PLACEMENT_TIKTOK"]&language=en`, match by
     name, drop unmatched (shown).
   - Ages: catalogue `apiId`: `18-24 -> AGE_18_24`, `25-34 -> AGE_25_34`, `35-44 -> AGE_35_44`, `45-54 -> AGE_45_54`,
     `55+ -> AGE_55_100`. Gender: `GENDER_UNLIMITED | GENDER_MALE | GENDER_FEMALE`.
   - Objective `apiId`: Reach -> `REACH`, Video views -> `VIDEO_VIEWS`, Community interaction -> `ENGAGEMENT`,
     Traffic -> `TRAFFIC` **not offered in stage 2** (it needs a landing page; shops sell by message). A Traffic plan shows
     "Traffic needs a website link. Pick Video views or Reach, or finish in Ads Manager." with a goal picker.
4. Budget check (section 6) and the schedule: start = next 00:00 Asia/Baghdad after now + 1 h, end = start + days. Sent as
   `"YYYY-MM-DD HH:MM:SS"` in **UTC** (the API takes UTC+0; **VERIFY**).

The result is a `TikTokCampaignTerms` object (pure data) plus `termsHash = sha256(canonical JSON)`. The screen and the chat card
both render from it.

### 3.2 Create (only after the owner confirmed those exact terms)

Before any call: insert the `TikTokAdCampaign` row (status `PENDING`) with the unique key; on unique violation return the
existing row (section 7). Each TikTok `request_id` is derived from the row: `reqId(rowId, step)` = first 15 decimal digits of
`sha256(rowId + ":" + step)` (TikTok expects a numeric string; **VERIFY** length), so a retried step is de-duplicated by TikTok too.

**a. Way B only:** `POST tt_video/authorize/` was already done in prepare; nothing to do.

**b. Campaign**
```json
POST campaign/create/
{
  "advertiser_id": "<id>",
  "campaign_name": "Gituas · <shop name> · <yyyy-mm-dd>",
  "objective_type": "VIDEO_VIEWS",
  "budget_mode": "BUDGET_MODE_INFINITE",
  "operation_status": "DISABLE",
  "request_id": "<reqId(row,'campaign')>"
}
```
-> `data.campaign_id`. Saved on the row immediately.

**c. Ad group** (lifetime budget: the total is a hard ceiling, which is what the confirm screen promises)
```json
POST adgroup/create/
{
  "advertiser_id": "<id>",
  "campaign_id": "<campaign_id>",
  "adgroup_name": "Gituas · <yyyy-mm-dd>",
  "placement_type": "PLACEMENT_TYPE_NORMAL",
  "placements": ["PLACEMENT_TIKTOK"],
  "location_ids": ["<resolved ids>"],
  "age_groups": ["AGE_18_24", "AGE_25_34"],
  "gender": "GENDER_UNLIMITED",
  "interest_category_ids": ["<resolved ids>"],
  "budget_mode": "BUDGET_MODE_TOTAL",
  "budget": 140.00,
  "schedule_type": "SCHEDULE_START_END",
  "schedule_start_time": "2026-12-05 21:00:00",
  "schedule_end_time": "2026-12-12 21:00:00",
  "optimization_goal": "<per objective>",
  "billing_event": "<per objective>",
  "bid_type": "BID_TYPE_NO_BID",
  "pacing": "PACING_MODE_SMOOTH",
  "operation_status": "DISABLE",
  "request_id": "<reqId(row,'adgroup')>"
}
```
Per objective (**VERIFY** each pair on sandbox; adjust before merge):

| objective_type | optimization_goal | billing_event | extra |
|---|---|---|---|
| `REACH` | `REACH` | `CPM` | `frequency: 3`, `frequency_schedule: 7` |
| `VIDEO_VIEWS` | `ENGAGED_VIEW` | `CPV` | none |
| `ENGAGEMENT` | `FOLLOWERS` | `OCPM` | `identity_type`, `identity_id` (+ `identity_authorized_bc_id`) of the post's account; Spark only |

`budget` is a decimal in the account currency's major unit (USD with 2 decimals). If TikTok refuses `BUDGET_MODE_TOTAL` for an
objective (**VERIFY**), fall back to `BUDGET_MODE_DAY` with `budget = daily` and the confirm text says "about {total} in all".

**d. Ad** (Spark)
```json
POST ad/create/
{
  "advertiser_id": "<id>",
  "adgroup_id": "<adgroup_id>",
  "creatives": [{
    "ad_name": "Gituas · <yyyy-mm-dd>",
    "ad_format": "SINGLE_VIDEO",
    "identity_type": "TT_USER | BC_AUTH_TT | AUTH_CODE",
    "identity_id": "<identity_id>",
    "identity_authorized_bc_id": "<only for BC_AUTH_TT>",
    "tiktok_item_id": "<item_id>",
    "call_to_action": "LEARN_MORE",
    "operation_status": "DISABLE"
  }],
  "request_id": "<reqId(row,'ad')>"
}
```
Spark ads use the post's own caption, so the plan's `adText` is **not** sent (it is shown on the confirm screen as "Suggested
caption, not used for Spark" only if the owner made a code for a post with no caption). `call_to_action` for VIDEO_VIEWS /
REACH: **VERIFY** whether it is required or must be omitted for Spark; for ENGAGEMENT omit it. -> `data.ad_ids[0]`.

**e. Read-back (safety net):** `GET campaign/get/?filtering={"campaign_ids":[..]}` and `GET adgroup/get/` -> every
`operation_status` must be `DISABLE`. If any is `ENABLE` (should never happen): immediately
`POST campaign/status/update/ {campaign_ids:[id], operation_status:"DISABLE"}`, mark the row, write an audit row
`ads.tiktok_campaign_forced_off`, and tell the owner.

### 3.3 Partial failure

| Fails at | Action | Row status | What the owner sees |
|---|---|---|---|
| campaign/create | nothing exists | `FAILED` | the plain error (section 8) |
| adgroup/create | `POST campaign/status/update/ {campaign_ids:[c], operation_status:"DELETE"}` (deletes children too; `campaign/delete` is not offered) | `FAILED` if the delete worked, else `PARTIAL` | FAILED: the error. PARTIAL: "An empty paused campaign {id} is left in Ads Manager. It cannot spend. You can delete it there." + button |
| ad/create | same DELETE of the campaign | same | same |
| timeout / network after a create call was sent | do **not** blindly retry; re-run the step with the same `request_id` once (TikTok de-duplicates); if still unknown -> `PARTIAL` with the ids known so far | `PARTIAL` | "We are not sure TikTok finished. Check Ads Manager; nothing there can spend while paused." |

Everything is created `DISABLE`, so even a PARTIAL leftover cannot spend money. Rows stuck in `PENDING` for > 5 minutes are shown
as PARTIAL ("check Ads Manager") by the loader.

## 4. Data

`prisma/schema.prisma` (relation `tiktokAdCampaigns TikTokAdCampaign[]` added to `Tenant` next to `auditLogs`):

```prisma
model TikTokAdCampaign {
  id               String   @id @default(cuid())
  tenantId         String
  tenant           Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  /// "ui:<nonce from the confirm screen>" or "chat:<sha256(threadId + pinned args)>"
  idemKey          String
  advertiserId     String
  briefKey         String
  status           String   // PENDING | CREATED | PARTIAL | FAILED
  objective        String
  currency         String
  dailyMinor       Int
  days             Int
  totalMinor       Int
  identityType     String?
  itemId           String?
  tiktokCampaignId String?
  tiktokAdgroupId  String?
  tiktokAdId       String?
  /// The terms exactly as confirmed (TikTokCampaignTerms) and termsHash.
  snapshot         Json
  error            String?
  createdBy        String
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  @@unique([tenantId, idemKey])
  @@index([tenantId, createdAt])
}
```

`scripts/apply-tiktok-ads-campaign.sql` (new, additive only, header "Owner runs this before the deploy; the agent did not."):
`CREATE TABLE IF NOT EXISTS "TikTokAdCampaign" (...)` with quoted camelCase columns, `"updatedAt" TIMESTAMP(3) NOT NULL`,
`"snapshot" JSONB NOT NULL`, FK `"TikTokAdCampaign_tenantId_fkey"` to `"Tenant"("id") ON DELETE CASCADE` (added in a `DO $$ ...
IF NOT EXISTS` block), `CREATE UNIQUE INDEX IF NOT EXISTS "TikTokAdCampaign_tenantId_idemKey_key"`,
`CREATE INDEX IF NOT EXISTS "TikTokAdCampaign_tenantId_createdAt_idx"`. Then `npx prisma generate` locally. Never `db push`.

Audit rows (as in `boost/actions.ts`): `ads.tiktok_campaign_created` (metadata: rowId, advertiserId, campaign/adgroup/ad ids,
currency, dailyMinor, days, totalMinor, objective, identityType), `ads.tiktok_campaign_failed`, `ads.tiktok_campaign_partial`.
Token never logged; TikTok error messages cut to 500 chars.

## 5. Gate

`src/lib/ads/tiktok-config.ts`:

```ts
export function tiktokAdsCreateTenants(env = process.env): string[]   // TIKTOK_ADS_CREATE_TENANTS, comma list, trimmed
export function tiktokAdsCreateAllowed(tenantId: string, env = process.env): boolean
  // tiktokAdsConfigured(env) && (env.TIKTOK_ADS_CREATE?.trim() === "1" || tiktokAdsCreateTenants(env).includes(tenantId))
```

Every entry point checks it server-side: `prepareTikTokCampaignAction`, `createTikTokCampaignAction`, the chat tool's `card()`
and `execute()`, and `page.tsx` (passes `createEnabled`). With the gate off: no form, no button, the chat tool refuses with the
coming-soon text, and all current behaviour (plan + Ads Manager link + coming-soon wording) is byte-for-byte unchanged.

Coming soon (`src/lib/platform/coming-soon.ts`): add `tiktokAdsCreateAllowed?: boolean` to `SoonFacts`;
`isSoon("tiktok_ads_create") = !on(env,"TIKTOK_ADS_CREATE") && !facts.tiktokAdsCreateAllowed` (same shape as
`facebook_insights`). `loadSoonFacts(tenantId)` (`coming-soon-facts.ts`) sets it from `tiktokAdsCreateTenants().includes(tenantId)`.
`reads-tiktok-ads.ts:87` must pass the workspace facts. The `SOON_TEXT` for `tiktok_ads_create` stays (still true while gated).
`tests/platform/coming-soon.test.ts` keeps passing (env-only lists unchanged).

## 6. Money limits

New `src/lib/ads/tiktok-limits.ts` (pure):

| Currency | ad group min per day | campaign min | default max per day | step |
|---|---|---|---|---|
| USD | 20.00 (lifetime: days x 20) | n/a (campaign is INFINITE) | `TIKTOK_ADS_MAX_DAILY` (default 50) | 1.00 |

- Below the minimum: "TikTok needs at least {min} {cur} a day."
- Above the maximum: "The most Gituas allows is {max} {cur} a day. Ask support to raise it." (stops typos like 500 for 50).
- Days 1..30 (brief's `DAYS`). Total = daily x days, shown and sent as the ad group lifetime budget.
- `TIKTOK_ADS_MAX_DAILY` parsed as a positive number; invalid or missing -> 50; it can never be raised above 1000 in code.
- Starting value in the form: the plan's IQD daily converted with `TIKTOK_ADS_IQD_PER_USD` (default 1310), rounded to whole USD,
  clamped into [min, max]. The confirm screen shows **only** the account currency; the IQD plan value appears as "Plan suggested
  about {iqd} IQD a day".
- Per workspace: at most 5 create attempts per day (count rows today) so a loop cannot fill an ad account.
- Permission: **OWNER only** (`can(ws.role, "team")`), because the ads can spend the owner's money once switched on. Admins see
  the plan and the Ads Manager button as today.

## 7. Idempotency

- UI: `prepareTikTokCampaignAction` returns `{ terms, termsHash, nonce }` (`nonce = randomUUID()`). The Create button sends
  `{ briefKey, edits, nonce, termsHash }`. The server recomputes the terms from the cache + edits + live TikTok data; if the hash
  differs ("something changed at TikTok") it returns the new terms for a fresh confirmation instead of creating. Then it inserts
  the row with `idemKey = "ui:" + nonce`. A second click with the same nonce hits the unique index and gets the first row back
  (whatever its status). The button is also disabled while pending (client side), but the server rule is the real guard.
- Chat: the card pins the resolved terms (`pin`), so the stored run args are exactly what the card showed; `claimRun` already
  stops a double Confirm. `execute` uses `idemKey = "chat:" + sha256(threadId + canonical(pinned args))`, so the same terms
  confirmed twice in one thread give back the first campaign.
- TikTok side: `request_id` per step (section 3.2).

## 8. Errors in plain words

`src/lib/ads/tiktok-api.ts` returns `{ ok: true, data } | { ok: false, kind, code, message }`. `kind` maps to a words key in all
three languages (**VERIFY** the code numbers against the portal's "Return codes" page before merge):

| kind | codes | owner sees (en) |
|---|---|---|
| `token` | 40104, 40105, 40102 | "TikTok Ads is disconnected. Connect it again." (+ link to Accounts) |
| `permission` | 40001 | "Your TikTok Ads account does not allow this. Check your role in Ads Manager." |
| `budget` | budget-related param errors (message contains "budget") | "TikTok did not accept the budget: {min rule}." |
| `targeting` | location/age/interest param errors | "TikTok did not accept the audience. Try fewer places." |
| `identity` | identity / item / auth code errors | "TikTok did not accept the post. Link your TikTok account or make a new ad code." |
| `rate` | 40100 | "TikTok is busy. Try again in a minute." |
| `server` | 5xxxx, HTTP != 200, timeout | "TikTok did not answer. Nothing was switched on. Try again later." |
| `other` | anything else | "TikTok said: {message}" (TikTok's English text, 200 chars) |

PARTIAL results always list what exists at TikTok (ids) and that it is paused.

## 9. UI

`page.tsx` passes into `tiktok`: `adAccount: {id, name} | null`, `createEnabled: boolean`, `campaigns` (last 10 rows:
status, ids, totals, createdAt). New client component `src/app/app/boost/tiktok-create.tsx`, mounted inside `PlanCard` after
the plan rows, only when `createEnabled && adAccount`.

1. **Button** "Create at TikTok (paused)" under the plan.
2. **Edit step** (prepare runs on open): daily budget (number, account currency shown next to it), days (1..30), places
   (checkboxes from the plan's resolved places), ages (checkboxes), and the post block: cover + caption from TikTok, or, when
   no linked account owns it, a field "Paste your Spark ad code" with a one-line "How do I get a code?" help.
3. **Confirm step** (one screen, all numbers final):
   - "Ad account: {name} ({currency})"
   - "Goal: {Video views}"
   - "Budget: {20} {USD} a day for {7} days"
   - "Most it can spend: **{140} {USD}**"
   - "Dates: {5 Dec} to {12 Dec} (Baghdad time). If you switch it on later, it still ends on {12 Dec}."
   - "Who sees it: {Erbil, Duhok} · ages {18-34} · {all genders} · {interests}" (+ "Not available at TikTok: {..}" if any dropped)
   - "Post: {cover} {caption}" ("from your linked account" or "from your ad code")
   - "It is created **paused**. It spends nothing until you switch it on in TikTok Ads Manager."
   - Buttons: **Create (paused)** / Back.
4. **Result**: "Created, paused." campaign / ad group / ad ids + **Open in TikTok Ads Manager**
   (`TIKTOK_ADS_MANAGER_URL` with `?aadvid=<advertiser_id>` if that query works, **VERIFY**, else the plain URL) + "Switch it on
   there when you are ready. TikTok will charge your payment method."
5. Errors/partials as in sections 3.3 and 8. A list "Campaigns Gituas made" shows the rows with their status.

No in-app "turn on" in stage 2. If ever added: UI-only server action, OWNER only, second confirm showing the max spend, never a
chat or MCP tool.

Words: a new `create` block in `src/lib/i18n/tiktok-ads-words.ts` for ckb, ar and en with identical keys (the
`TikTokAdsWords = typeof ckb` type enforces it): button, edit labels, confirm lines (with `{n}` placeholders as the file already
uses), paused note, result, open button, partial text, every error kind above, the USD-only and Traffic messages, the code help.
Short, plain, same tone as stage 1.

## 10. Chat and MCP

**Chat**: new `src/lib/chat/tools/writes-tiktok-ads.ts` exporting `TIKTOK_ADS_WRITE_TOOLS = [create_tiktok_campaign]`, joined in
`ALL_TOOLS` (`src/lib/chat/tools/index.ts`), not in `WRITE_TOOLS` (see section 14).

- `kinds: ["shop"]`, `risk: "standing"` (always waits for Confirm in `decide()`, and `NO_BUTTON_RISKS` in `push/decide.ts`
  keeps it off push notifications), `long: true` (runs from its own card request), not `countsAsPost`, no `textFields` (no free
  text is sent to TikTok). Not `"money"`: under autonomy ALL money changes run without a card.
- Args: `plan` (brief key or the post id/link; default the latest saved plan), `daily` (number, account currency), `days`,
  optional `places`, `ages`, `ad_code`.
- `card()`: gate + OWNER check (else `ToolRefusal`), runs the same `prepareTikTokCampaign()` as the UI, refuses on any limit,
  returns the confirm lines of section 9 and `pin`s the resolved terms (ids, cents, dates, identity, item id, termsHash).
- `execute()`: runs `createTikTokCampaign()` with the pinned terms; the reply text says "created paused" and gives the Ads
  Manager link. There is **no** activate / update / delete tool.
- `src/lib/chat/system.ts` lines 77/79: when the gate is on for the workspace, say "You can create a PAUSED TikTok campaign with
  create_tiktok_campaign after the owner confirms the card; it is switched on only by the owner in TikTok Ads Manager". When off,
  keep today's lines.
- Optional verify hook (`src/lib/chat/verify/`): read back `campaign/get` and report the status.
- `reads-tiktok-ads.ts`: `coming_soon` uses workspace facts; `next` says "create it paused here" when allowed.

**MCP**: no write tool in stage 2. Reasons: the header of `src/lib/mcp/tools/writes.ts` promises no money actions, MCP has no
real confirmation screen, and a new scope would change the consent screen and directory listings. `get_tiktok_boost_brief`
returns `create_in_app: "<APP_ORIGIN>/app/boost"` when the gate allows, and its description says the campaign is created (paused)
by the owner in Gituas. `docs/mcp/GITUAS-SKILL.md` row for `get_tiktok_boost_brief` updated accordingly; no new MCP row. The
coming-soon list keeps `tiktok_ads_create` until `TIKTOK_ADS_CREATE=1` (allowlisted workspaces get it removed through the facts).

## 11. Files

New: `src/lib/ads/tiktok-api.ts` (fetch wrapper, error kinds, request ids), `src/lib/ads/tiktok-limits.ts`,
`src/lib/ads/tiktok-targeting.ts` (region/interest lookup + cache), `src/lib/ads/tiktok-identity.ts` (ways A/B),
`src/lib/ads/tiktok-create.ts` (`prepareTikTokCampaign`, `createTikTokCampaign`, cleanup, read-back),
`src/app/app/boost/tiktok-create.tsx`, `src/lib/chat/tools/writes-tiktok-ads.ts`, `scripts/apply-tiktok-ads-campaign.sql`.

Changed: `prisma/schema.prisma`, `src/lib/ads/tiktok-config.ts`, `src/lib/ads/tiktok-catalogue.ts` (apiId for objectives, ages,
genders; `aliases` for places), `src/app/app/boost/actions.ts` (`prepareTikTokCampaignAction`, `createTikTokCampaignAction`),
`page.tsx`, `boost-client.tsx`, `tiktok-section.tsx`, `src/lib/i18n/tiktok-ads-words.ts`, `src/lib/platform/coming-soon.ts`,
`coming-soon-facts.ts`, `src/lib/chat/tools/writes.ts`, `reads-tiktok-ads.ts`, `src/lib/chat/system.ts`,
`src/lib/mcp/tools/reads.ts` (description + `create_in_app`), `docs/mcp/GITUAS-SKILL.md`, `.env.example` (three new variables
plus `TIKTOK_ADS_IQD_PER_USD`).

Not changed: `publish-core.ts`, the MCP TikTok link flow, OAuth registry/flow (scopes already granted).

## 12. Acceptance checks

Unit tests (`npx vitest run tests/ads tests/chat tests/platform tests/i18n`), `fetch`, `@/lib/db` and `@/lib/vault` mocked as in
the existing tests:

`tests/ads/tiktok-create.test.ts`
1. Gate off: prepare and create refuse; zero `fetch` calls; zero rows.
2. Gate by `TIKTOK_ADS_CREATE_TENANTS`: listed workspace allowed, other refused.
3. Happy path: calls in order advertiser/info -> identity -> campaign/create -> adgroup/create -> ad/create -> campaign/get;
   **every create body has `operation_status: "DISABLE"`**; ad group has `BUDGET_MODE_TOTAL` and `budget = daily x days`;
   schedule strings are UTC; header is `Access-Token`, never `Authorization`.
4. Row is inserted before the first create call; second call with the same nonce returns the first row and makes no fetch.
5. adgroup/create fails -> campaign/status/update with `DELETE` is called; row `FAILED`; if DELETE also fails -> `PARTIAL`
   with campaign id.
6. Read-back shows `ENABLE` -> status update `DISABLE` is sent and the audit row written.
7. `code != 0` with each kind -> the right words key in ckb/ar/en.
8. Non-USD account -> refused before any create.
9. Changed terms between confirm and create (hash differs) -> no create, new terms returned.
10. 6th attempt in a day -> refused.
11. Token never appears in thrown errors, audit metadata or row `error`.

`tests/ads/tiktok-limits.test.ts`: below 20 USD refused; above `TIKTOK_ADS_MAX_DAILY` refused; default 50; bad env -> 50; hard
ceiling 1000; IQD -> USD start value clamped; days 0 and 31 refused.

`tests/ads/tiktok-targeting.test.ts`: name matching incl. aliases; parent+child collapses to the parent; unmatched reported;
empty -> refuse.

`tests/ads/tiktok-identity.test.ts`: linked identity matched by name; post not on identity -> way B offered; AUTH_CODE expiring
before the end date refused; code for another post shows that post.

`tests/chat/tiktok-create-tool.test.ts`: `decide()` returns `confirm` for the tool under ASK, LOW and ALL; card refuses with the
gate off, for ADMIN, over the max; card pins the terms; execute uses the pinned terms; no tool named like activate/enable exists
in `WRITE_TOOLS`.

Existing tests must still pass unchanged: `tests/platform/coming-soon.test.ts`, `tests/i18n/tiktok-ads-words.test.ts` (plus new
`create` keys present in all three), `tests/oauth/tiktok-ads*.test.ts`, `tests/chat/tiktok-boost-brief.test.ts`,
`tests/ads/tiktok-b*.test.ts`, `tests/mcp/tiktok-link.test.ts`.

Then: `npx prisma generate`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.

Manual, on the sandbox advertiser before `TIKTOK_ADS_CREATE_TENANTS` gets a real workspace: create one campaign per objective
with way A and way B, confirm in Ads Manager that all three levels are paused and the totals match the confirm screen, then
delete them. Every **VERIFY** item above is ticked in this file when checked.

## 13. Rollout

1. Owner runs `scripts/apply-tiktok-ads-campaign.sql` on prod.
2. Deploy with the gate off (no visible change).
3. Set `TIKTOK_ADS_CREATE_TENANTS=<owner's test workspace>`; owner links the shop's TikTok account to the ad account; create one
   paused campaign; check in Ads Manager.
4. Only then `TIKTOK_ADS_CREATE=1` (also ends the coming-soon entry for everyone).

## 14. As built (corrections to the plan above)

- **Registry**: the chat tool is joined in `ALL_TOOLS` (`tools/index.ts`) like the rule and goal tools, not in `WRITE_TOOLS`:
  `tests/chat/writes.test.ts` pins that every tool in `WRITE_TOOLS` is offered to OWNER and ADMIN alike, and this one is OWNER only
  (`permission: "team"`).
- **Card pin**: the card pins `plan` (the resolved `TT:` key) and `terms_hash`, not the whole terms object (the schema stays small and
  the model cannot hand-craft ids). `execute()` recomputes the terms and creates only if the hash is the same; otherwise it says the
  terms changed and the model proposes a new card. The UI does the same with `nonce` + `hash`.
- **ad/create has no `request_id`** in the official SDK spec (`AdCreateBody`: advertiser_id, adgroup_id, creatives only), so none is
  sent and the ad step is not retried on a timeout (a failure deletes the campaign as in 3.3). Campaign and ad group keep theirs.
- **call_to_action is not sent** on the Spark ad (no landing page; omitting it is the safer default). VERIFY on the sandbox.
- **request_id** is 16 digits (`reqId` in `tiktok-api.ts`), not 15. VERIFY the accepted length.
- **Places abroad are never sent**: a name matches only a region whose parent is Iraq (the same name can exist in another country);
  anything else is listed as "not available at TikTok".
- **Ad code (way B)** is authorised (`tt_video/authorize/`) while preparing, i.e. when the confirm screen or the chat card is built.
  It creates nothing that can spend. A code authorised before fails that call; the following `tt_video/info/` decides.
- **Prepare time**: the chat card has a 10 s limit, so the card's prepare uses 4 s per TikTok call (UI 8 s, create 10 s).
- **MCP**: the chat read tool's data carries `plan_key` and `create_in_app` (`<NEXT_PUBLIC_APP_URL>/app/boost`) when the gate is
  open; the MCP wrapper's summary points there. Still no MCP write tool.
- **System prompt**: `systemPrompt()` takes `tiktokAdsCreate` (gate open for the workspace AND the person is the owner); the loop
  passes it.
- Checked in the official SDK (java_sdk/docs): `identity/video/info/` takes identity_type, identity_id, item_id and
  identity_authorized_bc_id (BC_AUTH_TT); `campaign/status/update/` takes campaign_ids + operation_status; ad creatives take
  identity_type, identity_id, identity_authorized_bc_id, tiktok_item_id, ad_format, operation_status; `tool/region/` takes
  placements, objective_type, level_range; `advertiser/info/` takes advertiser_ids + fields; adgroup/create has budget_mode,
  budget, schedule_*, age_groups, gender, location_ids, interest_category_ids, identity_*, operation_status, request_id.
  Still **VERIFY**: `tt_video/authorize/` and `tt_video/info/` (not in the SDK) and the response field names parsed defensively in
  `tiktok-identity.ts` / `tiktok-targeting.ts`, the optimisation/billing pairs, `BUDGET_MODE_TOTAL` for each goal, UTC schedule,
  `aadvid` in the Ads Manager link, the return-code numbers in `classify()`.
- `npm run lint` does not run on this repo today (`next lint` was removed in Next 16 and there is no ESLint config); typecheck and
  tests are the checks.

