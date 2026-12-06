# STORY-0: map of the post flow, for adding a "story" surface

Read-only map, HEAD 018c690 (2026-12-06). Goal: a per-post `surface` (`FEED` | `STORY`) for Facebook and Instagram only, end to end.
Line numbers are exact for this HEAD; re-grep the symbol if a line has moved.

Naming warning. In this repo "story" already means two other things: (a) a documentary video, `make_video` / `set_daily_video` `kind: "story"` (STORY_VIDEO_RULES in `src/lib/assistant/tools.ts`, `src/lib/chat/system.ts`), and (b) a news story in the newsroom (`writes-news-story.ts`, `StaggerLater`, "story" in `src/lib/news/autopilot.ts`). The code value stays `surface: "STORY"` (already used by `src/lib/publishers/instagram.ts:107`), but every text the AI model reads must say "a 24-hour Instagram / Facebook Story (the round-ring story, not a story video, not a news story)". MCP/chat argument name: `surface` with values `"feed"` (default) and `"story"`.

## 0. Summary of the flow today

```
Publish page (PublishClient)  --publishAction-->  publishForWorkspace  --> publishToFacebookPage / publishToInstagram / YouTube / TikTok
        |                                               ^
        +--schedulePublishAction--> ScheduledPost.input (JSON) --cron/scheduled run()--+
Chat (SCHEMAS.post_now) --runShopTool perform()--> publishAction / schedulePublishAction
MCP post_now/schedule_post --wraps chat WRITE_TOOLS (same schemas + card + execute)--> same
Autopilots (shop, news, advideo) --> publishForWorkspace directly (never set surface: stay FEED)
```

One shared type carries a post: `PublishInput` (`src/lib/merchant/publish-core.ts:32`). It is also exactly what is stored in `ScheduledPost.input`. So adding `surface?: "FEED" | "STORY"` to `PublishInput` (plus keeping it in the `stored` object, see 3) threads the value through every path below. No other function signature has to change except the two publishers' inputs.

## 1. Publisher layer

### `src/lib/publishers/instagram.ts`
- `IgPublishInput` (101-110): already has `surface?: "FEED" | "STORY"` (107). No caller passes it.
- `publishToInstagram(tenantId, content, deadlineMs?)` (120): quota pre-flight, then container create, poll, `media_publish`.
  - 156-169: `isStory = content.surface === "STORY"`; `media_type = STORIES` for image or video; `image_url`/`video_url`; caption and `share_to_feed` are skipped for stories. This already matches the platform fact (media_type=STORIES, image_url OR video_url, no caption).
  - Poll loop 175-190: for images the first poll has no pause (`pause = i > 0 || isVideo ? POLL_EVERY_MS : 0`); a story video behaves like a Reel (polled up to MAX_POLLS=9 x 5 s, then `pending` is returned and parked). Nothing to change; `PublishResult.pending` (`src/lib/publishers/index.ts:16-23`) works for story containers because `media_publish` is identical.
  - Returns `{ ok, externalId, permalinkUrl }`; permalink is a best-effort `GET /{media}?fields=permalink` (253-262).
- Parking: `parkInstagramContainer` (`src/lib/publishers/instagram-finish.ts:19`) stores `IgPending` (prisma 784) with no surface; `finishPendingInstagram` just calls `media_publish`, so a parked story works unchanged. The audit row it writes (`app.publish`, `late: true`, ~line 109) should get `surface` only if we add it to `IgPending` (not needed; optional).
- Missing for stories: nothing in the publisher. Optional: reject a `STORY` with no media (IG story needs media) with a clear error in `publishToInstagram` (belt and braces; publish-core already requires media for IG, see 2).

### `src/lib/publishers/facebook.ts`
- `FbPublishInput` (75-80): `message`, `mediaUrl?`, `mediaType?`. No `surface`.
- `publishToFacebookPage(tenantId, content)` (82-147): one `fetch` to `/feed` | `/photos` | `/videos` (endpoint chosen 93-105, timeout `VIDEO_TIMEOUT_MS=45_000` at line 30 for video else `CALL_TIMEOUT_MS=15_000`). Timeout/abort sets the doubt box (`doubtStore`, `watchInDoubt`, lines 36-40, 140-145) so the MCP write tools never repeat a post.
- Page token: `loadFbCred(tenantId)` (51-70); scoped by `accountWhere("META_FACEBOOK")` so the multi-account `withAccounts` wrapper in publish-core selects the Page.
- To add (new code in this file, or a sibling `facebook-story.ts` re-exported here; keep `FB_V` = `https://graph.facebook.com/v25.0`):
  - `surface?: "FEED" | "STORY"` on `FbPublishInput`.
  - STORY + IMAGE: `POST {pageId}/photos` `url=<image>&published=false` -> `{id}`; then `POST {pageId}/photo_stories` `photo_id=<id>` -> `{success, post_id}`. Two calls, each `CALL_TIMEOUT_MS`.
  - STORY + VIDEO: `POST {pageId}/video_stories` `upload_phase=start` -> `{video_id, upload_url}`; `POST upload_url` with headers `Authorization: OAuth <page token>` and `file_url: <public video url>`; `POST {pageId}/video_stories` `upload_phase=finish&video_id=<id>` -> `{success, post_id}`. Three calls; the upload call is the slow one (use `VIDEO_TIMEOUT_MS`).
  - No caption, no link, media required (a text-only FB story is impossible: return a clear error).
  - Doubt handling: a timeout after the `finish` (or after `photo_stories`) call is "may be live": set `doubtStore` box exactly as the feed path does. A timeout in an earlier step (unpublished photo, `start`, upload) leaves nothing live: plain failure, no doubt flag.
  - Result: `externalId = post_id` (story id); permalink fetch (`?fields=permalink_url`) may not work for stories: keep it best-effort and fall back to no URL.
  - Page story video limits: 3-60 s recommended, 9:16. The composer already knows `durationSec` (see 5). Server side nothing validates aspect ratio (no ffprobe); rely on the Graph error text surfacing in `error`.
- Permissions held: `pages_manage_posts`, `pages_read_engagement`, `pages_show_list`; Instagram `instagram_content_publish`. No new scope.

### `src/lib/publishers/index.ts`
- `PublishResult` (16-23): `{ ok, externalId?, permalinkUrl?, error?, pending? }`. No change.

### Other callers of the two publishers (all keep FEED by omitting `surface`)
`src/lib/advideo/publish.ts` (via `publishForWorkspace`), `src/lib/shop/autopilot.ts:133`, `src/lib/news/autopilot.ts:472`, `src/lib/chat/health/shop.ts` (reads only), `src/app/mcp-link/tiktok/actions.ts:81` (TikTok-only `publishAction`).

## 2. `src/lib/merchant/publish-core.ts` (303 lines)

- `PublishInput` (32-61): fields `caption, targets, media?, newsDraftId?, productId?, igDeadlineMs?, youtube?, accounts?, tiktok?`. Add `surface?: "FEED" | "STORY"`.
- `PublishOutcome` (63-76): add optional `surface?: "FEED" | "STORY"` (echo, for audit/UI).
- `publishForWorkspace(ws, input, t = ckb, opts)` (91-293). Validation block 98-156, account resolution 164-193, `runOne` 195-259, audit 275-286, product tagging 296-301.
  - 122: `needMedia` for IG/TT. With STORY: FB also needs media. New early checks, placed right after the targets/known-target checks (~line 108), before caption checks:
    1. `surface === "STORY"` and targets contain `TT` or `YT` -> `{ error: t.publish.storyOnlyFbIg(...) }` (the clear sentence in the user's language, see 7).
    2. `surface === "STORY"` and no `input.media` -> `{ error: t.publish.storyNeedsMedia }`.
    3. The caption is not sent for stories, so `blockNeedContent` (118: `!typedCaption && !input.media`) is already satisfied by the media; `captionProblems` (153) can stay (a caption that is stored but unused still has to fit, harmless) or be skipped for STORY.
    4. Unknown surface value (anything other than FEED/STORY/undefined) -> `m.unknownTarget`-style error. `surface` arrives from the browser (`publishAction` is a server action, input untrusted), so validate the enum here, not only in the UI.
  - 126-139: media checks. `isJpegPath` rule applies to IG images (IG story image_url must be JPEG too); FB story photo accepts PNG/WEBP but the shared rule is simplest to keep.
  - `runOne` FB branch (196-203): pass `surface: input.surface` into `publishToFacebookPage`. IG branch (204-211): pass `surface: input.surface` into `publishToInstagram` (the call is `publishToInstagram(ws.id, { caption, mediaUrl, mediaType }, input.igDeadlineMs)` at 205). Parking branch 206 unchanged.
  - Audit (275-286): `meta` object gets `surface` (only when STORY, to keep old rows identical). Action names unchanged (`app.publish`, `app.publish_failed`, `app.publish_pending`). `src/lib/chat/verify/shop.ts:674` `postNow` verifier reads these rows by `metadata.target` in a recent window and has no surface notion: a story and a feed post to the same target within the window are indistinguishable. Add `surface` to its comparison when threading (see 8).
  - Product tagging (296-301): `tagPublishedPost(... externalId ...)` is for comment/DM price replies on feed posts. A story id is not a post people comment on: skip tagging when `surface === "STORY"`.
  - News drafts (143-151): `newsDraftId` posts the draft's card as a feed post; stories are not offered there (see 5). `recordNewsPublish` unchanged.
  - Limits: `assertWithin(ws.id, "publish")` only for news drafts (105-112). Daily post counters are outside this file (chat `chat_post_day`, MCP `takeSlots(kind post)`), so a story counts as a post everywhere with no extra work.

## 3. Scheduled posts

### Prisma
`prisma/schema.prisma:1387` `model ScheduledPost { id, tenantId, createdById, input Json, runAt, status ScheduleStatus(PENDING|RUNNING|DONE|FAILED|CANCELLED, enum at 1378), result Json?, lastError, createdAt, updatedAt }`, indexes `[status, runAt]`, `[tenantId, runAt]`. `input` is the composer's `PublishInput` as JSON, so `surface` fits in `input` with no migration.

### Where rows are created
1. `schedulePublishAction(input, runAtLocal)` - `src/app/app/publish/schedule-actions.ts:31-103`. The row is built from a whitelist object `stored: PublishInput` at lines 83-90 (caption, targets, media, newsDraftId, productId, youtube, accounts). A new `surface` is DROPPED unless added here. Add `...(input.surface === "STORY" ? { surface: "STORY" } : {})`.
   - Validation duplicates publish-core (this action validates "as strictly as a live one"): add the same story checks here (TT/YT with STORY refused; media required; surface enum). Existing details to keep in mind: 62 `igNeedsMedia`, 70 pathname check uses a hard-coded `merchant/${ws.id}/` (publish-core uses `isOwnPathname`), 74 IG JPEG rule.
   - `scheduleProblem(targets, runAt, now, m)` (`src/lib/merchant/schedule.ts:17`) already refuses TT; YT is schedulable. A STORY post with YT must be refused before it.
   - Returns `{ ok: true, id, runAt }`; callers: composer, chat (`run-shop-tool.ts:344`), news chat (`writes-news-story.ts:523`).
2. `src/lib/news/autopilot.ts:520` `scheduleLaterPages` - `createMany` with `input: { caption, targets, media, newsDraftId, accounts, stagger: true }`. FEED only; no change.
3. Nothing else creates rows (grep `scheduledPost.create`). `src/lib/publishers/youtube-upkeep.ts:114-121` only updates `result` of rows with YT.

### Where rows are run
`src/app/api/cron/scheduled/route.ts` (GET at 49; called every minute by the Cloudflare clock worker). `run(tenantId, raw)` (26-41) casts `raw` to `PublishInput`, fails TT rows (28), then `publishForWorkspace({ id, kind, role: "OWNER" }, input, undefined, { continuation })` (33). So once `surface` is inside `input` the cron runs a story with no code change. Add one defensive guard in `run()`: STORY with TT/YT -> FAILED with the same sentence (a row written by an old/other path must never silently become a feed post). Claim/RUNNING/15-minute stuck logic (21, 65-69) unchanged; a story is never retried (same "may be live" rule).

### Where rows are read (decide whether to show surface)
- `listScheduled()` `schedule-actions.ts:110-130` -> `ScheduledRow` (15-23) and the composer list (`publish-client.tsx` ~833-850): add `surface?: "STORY"` to `ScheduledRow` and a small "Story" badge.
- Chat/MCP read: `src/lib/chat/tools/reads.ts:437-446` (`list_scheduled_posts`) -> `scheduledForModel` (`reads-shape.ts:286`, uses `postInput` at 276 which reads `caption, targets, hasMedia` only) and `scheduledView` (299). Add `surface` to `postInput`/`scheduledForModel` so the model can tell a story from a feed post. MCP `list_scheduled_posts` (`src/lib/mcp/tools/reads.ts:131-139`) uses the same chat tool, so it follows.
- Cancel card: `src/lib/chat/tools/writes-new.ts:325-338` shows targets/caption of a pending post (add the surface line).
- Verifiers: `src/lib/chat/verify/shop.ts:720-` `schedulePost` compares `when` and `targets` only; `src/lib/chat/verify/news.ts:392`; health `src/lib/chat/health/shop.ts:267-268`, `reads-news.ts:90-91` count by status only (no change).
- `src/lib/chat/jobs.ts:94` settles chat threads from `status` only (no change).

### Additive SQL
None is required: `input` is `Json`, so `surface` is stored inside it. A story row looks like
```json
{"caption":"","targets":["FB","IG"],"media":{"url":"...","pathname":"merchant/<tenant>/...","type":"IMAGE"},"surface":"STORY","accounts":{...}}
```
Old rows have no `surface` and mean FEED. Do not add a column unless a query needs it. If the owner wants one anyway (for filtering/analytics), the additive, idempotent statement is:
```sql
ALTER TABLE "ScheduledPost" ADD COLUMN IF NOT EXISTS "surface" TEXT NOT NULL DEFAULT 'FEED';
```
with the matching `surface String @default("FEED")` in the model (then `schedulePublishAction` must write the column AND keep it in `input`; the cron keeps reading `input`). Recommendation: skip the column.

Optional additive SQL for the audit trail: none (AuditLog.metadata is JSON). `IgPending` needs no column either (`media_publish` is the same for stories).

## 4. In-app chat / assistant tools

Two layers share the same schemas:

### `src/lib/assistant/tools.ts` (431 lines): schema + card wording
- `TOOL_NAMES` (8-24) includes `post_now`, `schedule_post`; `SHOP_TOOLS` derived 35.
- `const targets = z.array(z.enum(["FB", "IG"])).min(1).max(2)` (42). Stories are FB/IG only, so the chat can never express a TikTok/YouTube story in the schema; the model must be told to answer in words (see 7).
- `SCHEMAS.post_now = z.object({ caption, targets, media: attId.optional(), product })` (76); `SCHEMAS.schedule_post` (77-85) adds `when` (Baghdad `YYYY-MM-DDTHH:mm`). Add `surface: z.enum(["FEED", "STORY"]).optional()` (zod objects strip unknown keys, so without this the value is silently dropped everywhere downstream, including MCP).
- Story needs media: add a refine or leave it to the card check (see below).
- `parseProposal` (205-222): validates args with the schema, checks `media`/`references` ids are attached; unchanged.
- `FieldLabels` interface (226): has `targets, caption, media, when, product, shop...`; add `surface: string` (label) and the two value words. Filled from `t.assistant.fields` (`src/lib/i18n/en.ts:355`, ckb/ar same section; `assistant:` starts en 325, ckb 332, ar 328).
- `proposalLines` (298) `case "post_now"/"schedule_post"` at 353-360: lines `targets, caption, media, product, shop, [when]`. Add a `surface` line when `STORY` and hide/replace the caption line (a story has no caption).
- Model-facing text: line 184-185 (the tool descriptions list `post_now {caption, targets, media?, product?}` and `schedule_post {...}`); update with `surface?: "FEED"|"STORY"`.

### `src/lib/chat/tools/writes-shop.ts` (512 lines): the chat's real tool objects
- `checkPost(ctx, args)` (135-153): caption/media presence, `needFiles`, `captionProblems`, `scheduleProblem` (for `when`), `shopFor`, `postProblem`. Add: STORY needs media (FB too); STORY ignores the caption; refuse text must be a sentence the model relays.
- `defineWrite post_now` (343-359) and `schedule_post` (360-375): description strings (the model reads these), `schema: SCHEMAS.*`, `textFields: ["caption"]`, `card` -> `cardOf(ctx, tool, args, shop)`, `execute: runShop(ctx, tool, args)`.
- `cardOf` (~60-92): line 88 inserts the chosen-account line; add the surface line.
- `POST_PROBLEM` (121-132) maps `PostProblem` codes to model text; add codes if `postProblem` grows (below).
- `src/lib/chat/confirm.ts:39` `POST_TOOLS = Set(post_now, schedule_post)`, 116 `isPost`; unchanged (a story counts as a post).
- `src/app/app/assistant/actions.ts:211` classic assistant screen: `takeDaily(ws.id, "chat_post_day", 1, POSTS_PER_DAY)`; unchanged.

### `src/app/app/assistant/run-shop-tool.ts` (459 lines): execution
- `chosenPostAccounts(targets)` (198): account ids per target from the scoped choice.
- `postProblem(tenantId, args, atts, conns)` (224-236): not connected, several accounts unchosen, media attachment id, IG JPEG rule (235). It returns `PostProblem` (186). Add: surface STORY without media -> new code `needMediaForStory`; (IG image still needs JPEG).
- `perform` -> `case "post_now" | "schedule_post"` (327-370): builds `post` (line ~337):
  ```ts
  const post = { caption: String(args.caption ?? ""), targets, ...(m ? { media: {...} } : {}), ...(productId ? { productId } : {}), ...(accounts ? { accounts } : {}) };
  ```
  Add `...(args.surface === "STORY" ? { surface: "STORY" as const } : {})`, and for a story drop `productId` (not tagged). Then `schedulePublishAction(post, String(args.when))` (344) or `publishAction(... igDeadlineMs ...)` (351). Chat attachments carry no `durationSec` (media object at 337 has only url/pathname/type), so the chat cannot pre-check a story video's length; the Graph error is surfaced instead.
  - Result text: `a.done.posted`, `a.done.scheduled(when)`, plus per-platform lines (352-368). Add "Story" wording to the line (`a.done.postedStory`) so nobody reports a story as a feed post.
- Tests mock `publishAction` here, so the args passed are asserted directly (see 8).

### Newsroom chat tools (out of scope, noted)
`src/lib/chat/tools/writes-news-story.ts:382` `postPlan`, 475-489 `publishAction`, 523 `schedulePublishAction`: news-desk story posts; always FEED. `src/app/newsroom/run-desk-tool.ts` does not post.

## 5. Publish UI (`src/app/app/publish/`)

- `page.tsx` (146 lines): server component; loads `accountLists`, `connections`, drafts, `scheduled = listScheduled()`; passes `initial`, `accounts` ({FB,IG,TT,YT}: connected name or null), `accountLists`. `?to=TT,YT,FB,IG` preselects targets (35). No `surface` param needed (optionally `?surface=story`).
- `publish-client.tsx` (861 lines), client component `PublishClient`:
  - state: `on: Record<Target, boolean>` (105), `sel` accounts (113), `media` (84), `mode` now/later (151), `later` (157), `results` (146). TikTok/YouTube sub-forms (`on.TT`, `on.YT`).
  - effects 207-216: IG/TT need media, YT needs video, TT is switched off when `later`.
  - `blockers` (331-347) text list; `publish()` (349) calls `publishAction({caption, targets, media, tiktok, accounts: chosenAccounts(), youtube, newsDraftId, productId})`; `schedule()` (376) calls `schedulePublishAction({... no tiktok})`; `reset()` (422) clears the composer.
  - target switches rendered 650-697 (`gm-target`/`gm-knob`); "when" card 785-805; submit button 819-830.
  - Add: `const [surface, setSurface] = useState<"FEED"|"STORY">("FEED")` + a two-chip group ("Post" / "Story") near the targets, shown only when FB or IG is connected. While STORY: TikTok and YouTube switches are disabled with the sentence (see 7) instead of silently off; `needsMedia` also applies to FB; hide caption/hashtag/product/YouTube/TikTok blocks (a story has no caption or link); show a one-line hint: "A story has no caption; it stays 24 hours" and for video "3 to 60 seconds, vertical 9:16". Blocker: video `durationSec` outside 3-60 (FB story recommendation; Instagram story video max 60 s) as a soft warning; do not hard-block on aspect ratio.
  - Pass `surface` to both actions (only when STORY so old behavior is byte-identical) and reset it in `reset()`.
  - Results list (444-): show "Story" next to the platform name when the outcome came from a story (use `PublishOutcome.surface`).
  - Scheduled list (833-850): show the Story badge from `ScheduledRow.surface`.
- `draft.ts` (85 lines): local draft `PublishDraft` (8-16), `readDraft` (44) validates every field and drops the draft on any mismatch; `TARGETS` (23). Add optional `surface` (missing = FEED, so old saved drafts still load; tests in `tests/merchant/publish-draft.test.ts`).
- `schedule-actions.ts`: see 3.
- Server action `publishAction` (`src/app/app/actions.ts:345-352`): `session()` -> `can(role, "publish")` -> `publishForWorkspace(ws, input, t)`. The comment above it (336-338) is a hard rule: no `export type` re-exports in that "use server" file. Keep `PublishInput` imported from publish-core, never re-exported.
- Other publish UIs that call these actions: `src/app/dev/ad` (dev fixtures of `PublishClient` props, `src/app/dev/ad/data.ts:190`, `page.tsx:64-65`; props type changes must keep them compiling), `src/app/mcp-link/tiktok/actions.ts`.
- Newsroom (`src/app/newsroom`) has no separate publish form; news drafts open this same page with `?draft=` (no story option for them: hide the chips when `newsDraftId` is set).
- Dictionaries (3 files, exact key parity, `tests/i18n/dictionaries.test.ts`): `publish:` section (en 747, ckb 755, ar 749: `t.publish.*` composer words such as `ytVideoOnly` en 800, `blockPickTarget` en 846) and `actions.publish` (en 1767, ckb 1792, ar 1758: server error words such as `needMedia`, `igNeedsMedia`, `badFile`, `jpgOnly`, `igProcessing` 1777, `noTiktokSchedule` 1780).

## 6. MCP (`src/lib/mcp/tools/writes.ts`, 678 lines)

Tools `post_now` (SPEC at 413-440) and `schedule_post` (441-454) wrap the chat's `WRITE_TOOLS` entries (`chatTool(name)` 60), reusing `SCHEMAS`.
- Input schemas (zod shapes, 413-454): `post_now`: `platforms (postPlatforms enum facebook|instagram|tiktok|youtube, 371), caption (from chat shape, 410), media_id (368), media_url (369), youtube_title/privacy/made_for_kids, facebook_account, instagram_account, youtube_account, request_id`. `schedule_post`: `platforms (platforms enum facebook|instagram|tiktok, 370), caption, when, media_id, media_url, facebook_account, instagram_account, request_id`.
  - Add to both: `surface: z.enum(["feed","story"]).optional().describe("feed (default) or story: a 24-hour Instagram / Facebook Story. Stories need a picture or video and take no caption. Facebook and Instagram only; TikTok and YouTube have no story option: never use story with them.")`.
- `PLATFORM_CODE` (404) maps facebook->FB, instagram->IG; `postArgs(a, m)` (405-409) builds the chat args: `{ caption, targets, media? }`. Add `surface` mapping (`story` -> `"STORY"`, else omit). `schedule_post.toChat` (452) spreads `postArgs` + `when`. If `surface` is not added to `SCHEMAS`, `spec.chat.schema.safeParse` (line 539) strips it, so the schema change in 4 is a prerequisite.
- Descriptions (the model reads them, user-visible in connector lists): `post_now` 417-420, `schedule_post` 444-446. Add a sentence on `surface`, and say the TikTok/YouTube refusal text.
- `perform(spec, args, c, rid)` (482-636):
  - 500-505 `schedule_post` time -> Baghdad via `whenToBaghdad` (158).
  - 506-507 `resolveMedia` (116) -> `media.att` (kind image|video, `pathname`, `url`; no duration).
  - 510-517 YouTube split (`prepareYouTube`, 290), 520-535 TikTok split (`prepareTikTok`, 238; builds a personal link, never posts), then `viaChat` (539) runs the chat tool's `card()` then `execute()` with the parsed args. The parsed-args step (540-541) rejects unknown shapes: "Those arguments do not fit this tool".
  - INSERT the story gate right after `resolveMedia` (line ~508), before the YouTube/TikTok splits: if `args.surface === "story"` and `platforms` contains `tiktok` or `youtube`, `return refuse(w.refuse.storyNotThere(platform))` with a translated sentence ("TikTok does not allow apps to post stories; post it as a normal video instead?"); and if no media, refuse with `w.refuse.storyNeedsMedia`. Never silently drop the platform and never turn it into a feed post. YouTube-specific args (`youtube_*`) with story: same refusal.
  - Words live in `src/lib/i18n/mcp-words.{ckb,ar,en}.ts` (`refuse: { tiktokNoMedia, tiktokJpeg, ... }`, en lines 70-71; `McpWords = typeof mcpCkb`, `src/lib/i18n/mcp-words.ts:14`); `writes.ts:40` uses `mcpWords("en")` only, but `tests/i18n/mcp-words.test.ts` enforces identical keys in ckb/ar/en and script rules (Sorani-only letters must not be in ar; Arabic script not in en). Add the new keys to all three.
  - 576-581 `takeSlots(tenantId, spec.kind)` counts the call as a post (15/day shared with chat): a story counts as a post. Give back on failure (existing).
  - 588-600 execution under `watchInDoubt(doubt, ...)`: story calls must stay inside it so the FB story's doubt flag works.
  - 606-619 result: `posts` data from the chat result; `wrapForModel(body)`; add `surface` into `body` so the AI app sees it.
  - Idempotency (`request_id`, 10 min, `earlierResult` 174) and audit (`audit` 212) unchanged; the audit row must not hold the caption (it holds none today).
- Site copy of the tool list: `src/lib/site/chrome.ts:217-218` (en), 360-361 (ckb), 503-504 (ar) mention "Publishes to Facebook and Instagram now" - add "or a Story" lines in all three.
- Docs: `docs/mcp/GITUAS-SKILL.md` rows for `post_now` (36) and `schedule_post` (37) in the Tools table; rule 2 (12) lists tools needing a clear yes; add `surface` semantics ("story = no caption, picture or video, Facebook and Instagram only; TikTok/YouTube: offer a normal video") and that a story counts in the 15/day post limit (line 45). `docs/mcp/SETUP.md` / `directory-submissions.md` only if they list arguments (grep before editing).
- MCP read side: `get_plan`/`list_accounts` need nothing. `list_scheduled_posts` gets `surface` via 3.

## 7. Platforms with no story (the clear sentence, never a silent skip)

One sentence per platform in all three languages (ckb Sorani, ar, en), used in: composer (switch disabled hint + blocker), `publishForWorkspace` / `schedulePublishAction` error, cron guard, MCP refusal, chat model text.
- TikTok: "TikTok does not allow apps to post stories; post it as a normal video instead?"
- YouTube: no stories through our API: same shape ("YouTube does not allow apps to post stories; post it as a normal video instead?").
- WhatsApp: no publishing target exists; a "story/status" request must be answered in words by the chat (WhatsApp status is not in our API). WhatsApp is not a `Target` (`Target = FB|IG|TT|YT`, `src/lib/merchant/caption.ts:4-9`).
- Where each lives: UI/actions `t.publish` / `t.actions.publish` (3 dictionaries); MCP `mcp-words.*.refuse`; chat model: the `post_now`/`schedule_post` descriptions plus a rule in `src/lib/chat/system.ts` (near the story-video rules; the model must answer in the owner's language and offer a normal video). The chat schema only accepts FB/IG, so the model cannot even ask for a TikTok story: the rule makes it say the sentence instead of silently posting a feed post.
- Not a `coming-soon` item: `src/lib/platform/coming-soon.ts` (SOON_IDS) is for permissions we can still get; TikTok stories do not exist in the API, so do not add one.

## 8. Existing tests (what must keep passing, what to extend)

Run set: `npx vitest run tests/merchant tests/publishers tests/mcp tests/assistant tests/chat tests/api tests/i18n`.

- `tests/publishers/graph-timeouts.test.ts` (136 lines): IG (66-121) and FB (123-) timeouts/deadline. No story case today. Add: IG STORY image and video (assert `media_type=STORIES`, no `caption`, no `share_to_feed`); FB story photo (`published=false` then `photo_stories`) and video (start/upload/finish), timeout in doubt only after the finishing call.
- `tests/merchant/publish-pending.test.ts` (43 lines): mocks `db.auditLog.create`, publishers, `loadAccountLists`; `publishForWorkspace(ws, input)` returns `[{target, ok, pending}]` and the action list. Extend: surface passed to both publishers; STORY + TT/YT refused with the sentence; STORY without media refused; audit `meta.surface`; `tagPublishedPost` not called for a story. Model new file `tests/merchant/publish-story.test.ts` on this one.
- `tests/api/cron/scheduled.test.ts` (55 lines): mocks `publishForWorkspace`, `db.scheduledPost`; only checks sub-jobs and response keys. Add: a due row whose `input.surface = "STORY"` reaches `publishForWorkspace` with the surface; a STORY+TT/YT row FAILS.
- `tests/merchant/schedule.test.ts` (39 lines): `scheduleProblem`, `baghdadLocalToUtc`. Extend only if story rules go into `schedule.ts`.
- `tests/merchant/publish-draft.test.ts` (108): `readDraft/writeDraft`; add surface round-trip and a draft without `surface`.
- `tests/merchant/caption.test.ts` (145): `captionProblems`, `youtubeProblem`, targets.
- `tests/assistant/tools.test.ts` (278): schemas, `parseProposal`, `proposalLines` (add surface cases); `tests/assistant/run-tool.test.ts` (528): `post_now` through `runShopTool` mocking `publishAction` (90-124, "refuses a platform that is not connected"), `schedule_post` (384); assert `surface` reaches `publishAction`/`schedulePublishAction` and that `productId` is dropped for a story; `tests/assistant/action.test.ts` (125).
- `tests/chat/writes.test.ts` (1541): post cards and refusals (383-400), `post_now` execution (438-454), `schedule_post` (454). `tests/chat/verify-shop.test.ts` (993): `post_now` (674-) and `schedule_post` verifiers; add surface to the comparison. `tests/chat/reads.test.ts`, `reads-news.test.ts`, `health-*.test.ts`, `jobs.test.ts` read `ScheduledPost` rows (add surface to `scheduledForModel` expectations).
- `tests/mcp/writes.test.ts` (886): chat tools are mocked (`chat("post_now").execute.mock.calls[...]`); describe `schedule_post` at 528 (`whenToBaghdad`, Baghdad wall clock passed to the chat tool), TikTok link cases 582-640, account choice 692-. Add: `surface: "story"` passed through `toChat` as `STORY`; `story` + `tiktok`/`youtube` refused in the AI app's words and nothing is posted or counted (slots not taken); story + no media refused. `tests/mcp/reads.test.ts` for `list_scheduled_posts`.
- `tests/i18n/dictionaries.test.ts`, `tests/i18n/mcp-words.test.ts`: key parity and script rules for every new string.
- `tests/advideo/publish.test.ts`, `tests/news/autopilot.test.ts`: confirm autopilots still call `publishForWorkspace` with no `surface`.

## 9. Threading checklist (where `surface` must be added)

1. `src/lib/publishers/facebook.ts`: `FbPublishInput.surface`; story branches (new calls).
2. `src/lib/publishers/instagram.ts`: nothing (already supports it).
3. `src/lib/merchant/publish-core.ts`: `PublishInput.surface`, `PublishOutcome.surface`, validation (enum, media, TT/YT), `runOne` FB+IG pass-through, audit meta, skip product tagging.
4. `src/app/app/publish/schedule-actions.ts`: validation + `stored` whitelist (line 83) + `ScheduledRow.surface`.
5. `src/app/api/cron/scheduled/route.ts`: defensive guard only (the rest works through `input`).
6. `src/app/app/publish/publish-client.tsx` + `draft.ts` (+ `src/app/dev/ad/*` props fixtures): state, chips, disabling TT/YT with the sentence, story hints, badges.
7. `src/lib/assistant/tools.ts`: `SCHEMAS.post_now/schedule_post` `surface`, `FieldLabels`, `proposalLines`, tool help text (184-185).
8. `src/app/app/assistant/run-shop-tool.ts`: `postProblem`, `post` object in `perform`, result wording.
9. `src/lib/chat/tools/writes-shop.ts`: `checkPost`, descriptions, `cardOf` line; `src/lib/chat/system.ts` rule; `reads-shape.ts` (`postInput`, `scheduledForModel`, `scheduledView`); `writes-new.ts:325` cancel card; `verify/shop.ts` (postNow/schedulePost).
10. `src/lib/mcp/tools/writes.ts`: both inputSchemas, `postArgs`, story gate in `perform`, descriptions; `src/lib/i18n/mcp-words.{ckb,ar,en}.ts`; `src/lib/site/chrome.ts` (3 languages); `docs/mcp/GITUAS-SKILL.md`.
11. i18n dictionaries `ckb.ts`, `ar.ts`, `en.ts`: `publish` (composer), `actions.publish` (errors), `assistant.fields` + `assistant.done` (cards and results), same keys in all three; Sorani must be natural Central Kurdish.

## 10. Risks and decisions for the implementation tasks

- Same `surface` for every selected platform in one post (the UI/MCP/chat have one switch). A post to FB+IG as Story posts a story to both; mixing (FB feed + IG story) is two posts.
- Story with several accounts per platform works through the existing `accounts`/`withAccounts` path; the 5-per-post cap (`clampAccounts`) unchanged.
- Facebook story video is slow (3 calls) and the FB publisher's video timeout is 45 s; the MCP write budget is 50 s (`WRITE_BUDGET_MS`, writes.ts:42) and the cron function has `maxDuration = 60` (route.ts:16). Stay inside it by passing the page's single `VIDEO_TIMEOUT_MS` budget across the three calls rather than 45 s each.
- Instagram story video also uses the polling/parking path; `igDeadlineMs` behaves as for Reels.
- A story is not a feed post: no comments/DM auto-replies attach to it, so no `tagPublishedPost`, and the `chat/verify` `postNow` check should look for the surface in the audit metadata.
- `PublishInput` is untrusted when it comes from `publishAction` (a server action). Validate `surface` in `publishForWorkspace` and `schedulePublishAction`, not only in the client.
- Deploy notes for the orchestrator: no `prisma db push` is needed (JSON). If the optional column is added, run the SQL in 3 first (it is idempotent) and then `prisma db push` is a no-op.
