# Full API coverage: plan

Date: 2026-12-06. Companion of GAPS.md (the per-platform tables). Shop app only.

Owner rule: whatever the platform API allows must be in BOTH the app and the MCP. Every task below therefore ships an app surface AND an MCP tool (or extends an existing one), unless the platform rule forbids it (listed under "By design" below).

Tiers: haiku = small mechanical edit with a clear pattern; sonnet = medium or hard work (default for M/L). Opus only orchestrates and reviews. One commit per task, in the style "G-n: ...". Paths are likely files, not exhaustive.

Common acceptance checks for every task: (a) `npx tsc --noEmit` and the existing test suite pass; (b) a new or extended unit test for the parser/builder; (c) the feature is reachable from the app screen AND from an MCP tool (check the tool list in `src/lib/mcp/tools/*`); (d) get_coming_soon and the owner-facing text are updated if the status changed; (e) a live test on a real connected account is noted in the commit (platform behaviour that docs do not settle is marked "verify live").

Counts: Batch 1 = 33, Batch 2 = 37, Batch 3 = 3, Batch 4 = 17 (incl. 3 "verify first"). Total 90 tasks. Plus a "Not possible via API" list and a "Do not build" list.

---

## Batch 1: we have the scope, high value (33)

Suggested order inside the batch (value over effort): G-31, G-18, G-5, G-12, G-6, G-7, G-9, G-28, G-1/2/3, G-13, G-17, G-4, then the rest. G-31 first because it is a silent message-loss risk, not a feature.

| ID | Goal | Files likely touched | Tier | Acceptance checks |
|---|---|---|---|---|
| G-1 | Shared multi-media draft + Instagram carousel (up to 20, photo+video mix, caption, children containers, poll, one publish; no reels inside). Composer accepts several pictures. | `src/lib/publishers/instagram.ts`, `instagram-finish.ts`, `src/lib/merchant/publish-core.ts`, `src/app/app/publish/publish-client.tsx`, `src/lib/mcp/tools/writes.ts` (post_now/schedule_post accept `media[]`), `src/lib/chat/tools/writes*.ts` | sonnet | 2-10 images publish as one carousel on a test IG account; counts as one post in the 100/24h tracker; scheduled carousel creates containers at publish time (not 24h earlier); MCP `post_now` with 3 media returns a carousel permalink; single-image path unchanged. |
| G-2 | Facebook multi-photo post (upload published=false, then /feed attached_media), reusing the G-1 draft. | `src/lib/publishers/facebook.ts`, publish-core, MCP writes | sonnet | Same multi-photo draft yields a FB multi-photo post and IG carousel in one action; MCP equivalent works; partial upload failure cleans up or reports. |
| G-3 | TikTok photo carousel (up to 35 photos, cover index) from the G-1 draft. | `src/lib/publishers/tiktok.ts:271-313`, publish-core `:138-153`, `tiktok-section.tsx`, MCP personal-link payload (`writes.ts:227-268`, `links.ts`) | sonnet | All image URLs on the verified prefix; JPEG forced; cover choice in the form; MCP link page shows the carousel and the creator confirms settings (no hidden defaults); single photo still works. |
| G-4 | Finish Story composer UI (STORY-1..3 leftovers) for IG and FB: Post/Story choice, preview, no caption/sticker promises; TikTok refused with a clear message. | `src/app/app/publish/publish-client.tsx`, `story-ui.ts`, `src/lib/chat/tools/writes*.ts` | sonnet | UI committed; a story publishes to IG and FB from app, chat and MCP; UI text says no clickable link/price tag is possible; story media-reuse error for FB is explained. |
| G-5 | On-demand private reply tool (comment to DM, once, 7 days) for IG and FB in MCP and chat; app button in the comment inbox. | `src/lib/mcp/tools/writes.ts`, `reads.ts`, `src/app/app/comments/*`, `src/lib/shop/meta-client.ts:80-82` | haiku | `private_reply(comment_id, text)` works on both platforms; second reply on the same comment returns the platform error in plain words; IG text-only enforced; FB accepts an image. |
| G-6 | Send media in IG and FB DMs (image, video, audio, file, MEDIA_SHARE on IG) from the inbox and from MCP/chat `send_message` (media url or library id). | `instagram-engage.ts:225-247`, `facebook-engage.ts:255-280`, `writes.ts:474`, `src/app/app/messages/*` | sonnet | Product photo sent as DM from app and MCP; IG limits (8 MB image, 25 MB file) checked before send; 24h window error unchanged. |
| G-7 | WhatsApp image with caption plus media attachment in merchant reply and MCP/chat `send_message`. | `src/lib/whatsapp/cloud.ts:45-63`, `src/app/app/whatsapp/actions.ts`, `writes.ts:476-486`, `writes-wa.ts` | sonnet | Image+caption delivered; caption max respected; media from the library or an uploaded file; 24h check still applies; stored message shows the picture. |
| G-8 | Postback webhook handling plus quick replies (IG up to 13, FB) in manual sends and automation. | `webhooks/route.ts:218`, `webhook-parse.ts`, `meta-client.ts`, `compose.ts:148-152` | sonnet | App subscribed to messaging_postbacks; a tapped quick reply reaches the shop pipeline as a buyer message with its payload; titles max 20 chars; MCP `send_message` can pass `quick_replies`. |
| G-9 | Instagram ice breakers (4) and persistent menu management, with postbacks from G-8. | new `src/lib/shop/ice-breakers.ts`, store settings screen, MCP tool `set_ice_breakers`/`get_ice_breakers` | haiku | POST /{ig-id}/messenger_profile saves up to 4; shown on a fresh chat in the IG app (verify live); settings screen and MCP both edit them; Kurdish/Arabic text allowed. |
| G-10 | Complete IG account insights: add profile_links_taps and follows_and_unfollows; re-test the metrics that returned 0; use `views` not impressions. | `instagram-engage.ts:280-345`, `reads.ts:174`, `src/app/app/insights/page.tsx` | haiku | Account with recent activity returns non-zero values; app tile and MCP get_insights show the same numbers; under-100-followers case handled. |
| G-11 | Expose follower and engaged-audience demographics in MCP get_insights and the insights page. | `instagram-audience.ts:63-70`, `reads.ts`, insights page | haiku | breakdown age/gender/city/country in both; clear message below 100 followers; top-45 limit noted. |
| G-12 | Per-post insights (views, reach, saved, shares, follows, profile_visits; reels watch time) wired to the Posts/Boost screen and MCP list_media. | `instagram-engage.ts:351-365`, `src/app/app/boost/*`, `reads.ts:205` | sonnet | "Which post sold?" view lists last posts with metrics; carousels show "not available"; deprecated metrics not requested; MCP returns the same fields. |
| G-13 | Facebook Reels publishing through /video_reels (start, upload, finish; draft/scheduled states, is_ai_generated). | `facebook.ts:211-213`, publish-core, publish UI, MCP writes | sonnet | 9:16 3-90 s video lands as a Reel; 30/24h limit enforced; status polled; scheduling works through our scheduler; MCP post_now picks Reel for vertical video. |
| G-14 | TikTok MCP reads: creator_info (allowed privacy, max duration) and post status; store `publicly_available_post_id` after publish. | `tiktok.ts:75-136`, `reads-tiktok-ads.ts:62`, MCP reads, DB field on the publish record | haiku | MCP returns status of a publish_id; post id stored and surfaced as a link where possible; MCP still never posts TikTok directly (by design). |
| G-15 | TikTok upload-to-inbox drafts (video and photo MEDIA_UPLOAD) with video.upload re-added to the registry and a reconnect prompt. | `registry.ts:136-141`, `tiktok.ts`, publish-core, `tiktok-section.tsx`, MCP link flow | sonnet | New connects request video.upload; old tokens trigger "reconnect to enable drafts"; draft appears in the TikTok inbox; 5-pending-per-24h limit shown. The owner records the review video by hand (do not script it). |
| G-16 | TikTok scheduled draft: at the chosen time a draft is pushed to the inbox (consent wording confirmed) and the owner is notified. Depends on G-15. | `schedule-actions.ts:31,93`, `cron/scheduled/route.ts`, `publish-client.tsx:226`, `writes.ts:265-268`, `coming-soon.ts:144-160` | sonnet | TikTok selectable in scheduled mode; draft arrives at the time; MCP schedule_post accepts TikTok; "coming soon" text removed only after TikTok audit state allows it. |
| G-17 | TikTok account stats (followers, likes, videos) into get_insights, health checks and the growth coach. | `registry.ts:141`, new `tiktok-stats.ts`, `reads.ts:456-475`, insights page | haiku | Scope verified in the portal first; reconnect banner for old tokens; numbers shown in app and MCP. |
| G-18 | Turn on public YouTube uploads: test one public upload, set YOUTUBE_PUBLIC=1, remove the coming-soon text and the MCP private clamp. | `coming-soon.ts:38`, `writes.ts:318,342-344`, `links.ts:93-95`, env on Railway | haiku | One public and one unlisted upload verified on the owner's channel; MCP no longer says it stayed private; get_coming_soon no longer lists it. |
| G-19 | YouTube Shorts: detect vertical <= 180 s, show "will be a Short" in the app and MCP reply, add #Shorts. | `youtube.ts:86-142`, publish UI, `writes.ts:274-347` | haiku | A 9:16 60 s file shows the Short hint; a 16:9 file does not; description gets the tag once. |
| G-20 | YouTube quota truth: fix stale comment (1,600 units) and record the new buckets; read the quota-update mail before any write feature in Batch 4. | `youtube-engage.ts:10-11`, docs | haiku | Comment matches the Google doc (about 100 units + 100 uploads/day bucket); no code behaviour change. |
| G-21 | WhatsApp location message (shop pin) from the store profile; app button and MCP. | `cloud.ts:45-49`, store profile (lat/long), `actions.ts`, `writes-wa.ts` | haiku | Pin delivered; AI answer "where is the shop" can send it; MCP tool exists. |
| G-22 | WhatsApp interactive reply buttons (3) outbound and keep the button id inbound. | `cloud.ts`, `webhook.ts:45-48`, `pipeline.ts:363,402-408`, MCP tool | sonnet | "Confirm / Change address / Cancel" works; inbound carries id and title; AI pipeline treats a tap as a normal turn. |
| G-23 | WhatsApp inbound media: download image/video/document/sticker on arrival, store, show in inbox, offer to AI vision. | `webhook.ts:26-52`, `voice-note.ts:39-52`, storage layer, inbox UI | sonnet | Image visible in the inbox; stored (media id expires); payment-screenshot and product-photo cases handled; size caps. |
| G-24 | Parse WhatsApp referral (ad id, headline, ctwa_clid) and attach to the thread/order. | `webhook.ts:74-82`, thread model, order screen | haiku | Fixture payload with referral is stored; shown on the thread; MCP list_conversations includes `source`. |
| G-25 | Send templates with variables from the app and the MCP/chat; list templates in MCP. | `cloud.ts:65-67`, `actions.ts:218-246`, `writes-wa.ts:45-46`, MCP tools | sonnet | `send_whatsapp_template(name, lang, params)` works; "wrote first" and STOP checks stay; list tool returns status. |
| G-26 | Rich templates: variables with examples, header image/video/document, footer, buttons, edit, delete, status/quality webhooks. | `cloud.ts:122-164`, `whatsapp-client.tsx:267-390`, `webhook.ts`, MCP | sonnet | Template with {{1}} and a URL button is approved on a test WABA; status webhook updates the screen; 100/hour limit handled. |
| G-27 | Automatic order utility templates (confirmed, shipped, out for delivery), depends on G-25/G-26. | `src/lib/orders/*`, cron, `cloud.ts` | sonnet | Order status change sends the template once; opt-in respected; failure recorded; owner can switch it off; MCP can trigger one. |
| G-28 | WhatsApp ice breakers and slash-commands via conversational_automation. | `cloud.ts`, store settings screen, MCP tool | haiku | 4 prompts (80 chars, no emoji) saved; test on the owner's coexistence number (verify live; if unsupported, hide the control and say why). |
| G-29 | Marketing broadcasts on the Marketing Messages API (opted-in list, schedule, results). Plan MM API from the start (Cloud API marketing ends 2027-10-13). Paid-tier feature. | new `src/lib/whatsapp/broadcast.ts`, cron, UI, MCP | sonnet | Opt-in list required; per-message cost shown before send; owner confirms each broadcast (money rule); Iraq availability of MM optimisation confirmed or fallback documented. |
| G-30 | Import coexistence history and contacts (history, smb_app_state_sync webhooks) and store echoes. | `webhook.ts:67-88`, `route.ts:88-90`, DB models | sonnet | 180-day chats stored; contact list available for opt-in; AI context includes history; replies typed on the phone appear in the inbox. |
| G-31 | BSUID support: store user_id, key threads on it, send with `recipient`, handle user_changed_number/user_id; never drop messages lacking `from`. | `webhook.ts:77-79`, `route.ts:50-56`, `cloud.ts:53`, `meta-client.ts:95`, prisma | sonnet | Fixture webhook without wa_id creates a thread; reply goes out by BSUID; phone-only threads unchanged; REQUEST_CONTACT_INFO path for COD number. |
| G-32 | WhatsApp billing awareness: warn when no payment method; check live pricing page and the owner's WhatsApp Manager first. | `cloud.ts`, WhatsApp screen, MCP get_insights | haiku | Warning shown when the account reports no payment method; wording confirmed against the live pricing page. |
| G-33 | MCP WhatsApp bundle: richer list_accounts, media send, template list/send, WhatsApp section in get_insights, get_coming_soon entry. Overlaps G-7/G-25/G-69. | `links.ts`, `reads.ts:94-120,161`, `writes.ts:476-486`, `coming-soon.ts` | sonnet | Each WhatsApp feature in the app has an MCP tool; tool list documented in `docs/mcp`. |

Guardrail (no task, keep in review): WhatsApp AI providers clause. The bot answers only product, price, delivery and order questions (`pipeline.ts`, `chat/guard.ts`). Verify the primary terms before any open-ended WhatsApp assistant.

---

## Batch 2: we have the scope, medium or low value (37)

| ID | Goal | Files likely touched | Tier | Acceptance checks |
|---|---|---|---|---|
| G-34 | IG reel cover (cover_url from our card or thumb_offset) and FB video custom thumbnail/title. | `instagram.ts:158-166`, `facebook.ts:211-213`, publish UI, MCP | haiku | Cover chosen in app and MCP; cover_url overrides thumb_offset. |
| G-35 | IG collaborators (up to 3) and user_tags (x,y for images). | `instagram.ts`, publish UI, MCP writes | haiku | Invite appears for the invitee (verify live on Instagram Login); stories accept tags only. |
| G-36 | Alt text for IG photos and FB (alt_text_custom), prefilled from AI picture description. | `instagram.ts`, `facebook.ts`, publish UI | haiku | alt_text sent for images only (not reels/stories); max 1000 chars. |
| G-37 | AI-generated disclosure: one `aiGenerated` flag on media; send IG is_ai_generated, FB Reels is_ai_generated, TikTok is_aigc, YouTube containsSyntheticMedia. | media model, `instagram.ts`, `facebook.ts`, `tiktok.ts`, `youtube.ts`, `advideo/*`, `ai-image-action.ts`, MCP | sonnet | Gituas-made media sets the flag automatically; user can override; flag shows on all four platforms' API calls in tests. |
| G-38 | IG location tag (and FB place): fixed KRI city list or pasted place; verify scope first. | `instagram.ts`, publish UI | sonnet | Valid location_id accepted; Page without location returns the plain-language error; MCP param works. |
| G-39 | IG trial reels and audio_name. | `instagram.ts`, publish UI | haiku | trial_params sent for reels only; UI copy explains it. |
| G-40 | First comment on own post (IG, FB), with FB picture attach. | `instagram-engage.ts`, `facebook-engage.ts`, publish UI, MCP | haiku | Comment posted after publish; no pin promised. |
| G-41 | MCP hide_comment and delete_comment (confirm) for IG/FB; IG comment_enabled toggle. | `writes.ts`, `writes-new.ts:212`, `instagram-engage.ts:116-135` | haiku | Tool list includes both; delete needs a confirmation step; toggle works in app and MCP. |
| G-42 | IG mentions (/tags, /mentions) and story replies/mentions parsing as buyer messages labelled with the story. | `webhooks/route.ts:204,218`, `webhook-parse.ts`, `instagram-engage.ts` | sonnet | Mention listed and replyable; story reply appears as a buyer message with story context; verify live. |
| G-43 | IG story insights snapshot job within 24h plus stories edge listing. Depends on G-4. | cron, `instagram-engage.ts`, insights page, MCP | sonnet | Snapshot saved before 24h expiry; values under 5 handled; MCP list. |
| G-44 | IG online_followers: test availability on Instagram Login, then best-time suggestions. | `instagram-engage.ts`, `orders/targeting.ts` | sonnet | If the metric is unavailable, close the task with a note; else scheduler suggests times. |
| G-45 | IG profile read (bio, website), bio check warning, DM buyer profile (name). | `instagram-engage.ts:307`, order form | haiku | Warning when bio has no phone/order link; real name on order form. |
| G-46 | Typing/seen indicators (IG, FB, WhatsApp) when the bot will answer; reactions. | webhook handlers, `cloud.ts`, `meta-client.ts` | haiku | One call per inbound message in `after()`; not sent when thread paused. |
| G-47 | IG live comments webhook and live_media listing. | `webhooks/route.ts`, `instagram-engage.ts` | sonnet | live_comments handled during a broadcast; no start-live promised. |
| G-48 | FB edit and delete a published post (confirm step); "sold out" fix flow. | `facebook.ts`, post list UI, MCP | haiku | Edit works only for posts our app created; error otherwise explained; delete needs confirm. |
| G-49 | FB Get Started, greeting, persistent menu, ice breakers (mirror of G-9). | new `messenger-profile.ts`, settings, MCP | haiku | Saved via /me/messenger_profile; shows in Messenger. |
| G-50 | FB Page profile edit (about, hours, phone, website, location, emails) with "fix my Page info" assistant. | `facebook-engage.ts:335-345`, settings, chat tool, MCP | sonnet | Fields update on a test Page; cover/profile photo and CTA button only after their references are read. |
| G-51 | FB webhook fields beyond comments (reactions, shares, mentions, ratings). | `webhooks/route.ts:176-204`, `meta-client.ts:117` | haiku | Verify field names in docs; events stored; no spam of the owner. |
| G-52 | FB geo-restricted posts, block user, manual comment like, comment edit. | `facebook.ts`, `facebook-engage.ts`, UI, MCP | haiku | Each works on a test Page; low priority, batch together. |
| G-53 | TikTok photo auto_add_music toggle (visible, no hidden default). | `tiktok.ts:298-313`, `tiktok-section.tsx` | haiku | Toggle visible; param only for DIRECT_POST photos. |
| G-54 | TikTok user.info.profile (username, profile link) and video_cover_timestamp_ms. | `registry.ts:141`, `tiktok.ts`, boost cards | haiku | Scope approval verified in portal; @username shown in chat and boost cards. |
| G-55 | TikTok FILE_UPLOAD fallback (chunked PUT). | `tiktok.ts:236-239` | sonnet | Used only when PULL_FROM_URL verification fails or file is too large; 5-64 MB chunks. |
| G-56 | TikTok campaign pause now / enable (owner-confirmed card) / edit budget and dates. Money rule: needs explicit owner OK before building. | `tiktok-create.ts:407,504`, `writes-tiktok-ads.ts`, `boost/tiktok-create.tsx`, MCP | sonnet | Nothing turns on spend without a confirm card; MCP can propose but never enable on its own. |
| G-57 | YouTube tags, category, defaultLanguage, defaultAudioLanguage (optional, never forced). | `youtube.ts:86-111`, publish UI, MCP | haiku | Tags from smart hashtags offered; the user or AI app decides. |
| G-58 | YouTube paid product placement set explicitly (default false, user can choose). | `youtube.ts:106-111` | haiku | Field present on every upload; checked in Studio. |
| G-59 | YouTube native publishAt scheduling and MCP schedule_post for YouTube. Needs G-18 first. | `youtube.ts`, `schedule-actions.ts:77-100`, `writes.ts:452` | sonnet | Scheduled video goes public at the time; MCP no longer refuses YouTube. |
| G-60 | YouTube custom thumbnail (thumbnails.set, wait for processing). | `youtube.ts`, publish UI, MCP | sonnet | Thumbnail applied after processing succeeded; 50 units counted. |
| G-61 | YouTube resumable upload. | `youtube.ts:102-104` | sonnet | A large file uploads without buffering whole in memory; retry on drop. |
| G-62 | YouTube per-video stats in MCP (likes, comments, date range, one video). | `youtube-engage.ts:80`, `reads.ts:554` | haiku | MCP can answer for one video; uses videos.batchGetStats or list; not stored. |
| G-63 | WhatsApp media upload endpoint plus video, document, and voice-note (TTS, OGG/Opus) sends. | `cloud.ts`, `voice-note.ts`, TTS layer, UI, MCP | sonnet | Each media type sent from app and MCP; voice reply to a voice note works. |
| G-64 | WhatsApp interactive list, CTA URL button, location request message (verify address_message for Iraq). | `cloud.ts`, `pipeline.ts` | sonnet | Delivery-city list and "Track my order" button work. |
| G-65 | WhatsApp Flows (order form). | new flows module | sonnet | Flow JSON published; response parsed into an order draft. Largest item of the batch: do last. |
| G-66 | WhatsApp message status webhooks (sent/delivered/read/failed, pricing). | `webhook.ts:67,83`, `actions.ts:207-210` | sonnet | Real failures shown; read receipts in the inbox; per-message cost stored. |
| G-67 | WhatsApp inbound location/contacts/order/reaction parsing; store echo content. | `webhook.ts:26,49-54` | haiku | Coordinates stored on the order draft. |
| G-68 | WhatsApp business profile edit, commerce settings, message QR codes (profile and commerce hidden on coexistence numbers). | `cloud.ts:85-90`, settings, MCP | haiku | Controls hidden with an explanation on coexistence; QR code per product downloads. |
| G-69 | WhatsApp analytics (messaging, pricing, template) and phone-number health (quality, tier, name status) with warnings. | `cloud.ts`, insights page, MCP get_insights | sonnet | is_enabled_for_insights confirmed by the owner (irreversible); quality drop warning. |
| G-70 | WhatsApp contacts message, stickers, reaction messages, reply context, block users. | `cloud.ts`, UI | haiku | Each callable from MCP; block only for users who wrote in the last 24h. |

---

## Batch 3: scope still in review (3). Keep "coming soon" until approved

| ID | Goal | Files likely touched | Tier | Acceptance checks |
|---|---|---|---|---|
| G-71 | Boost an existing FB/IG post via the Marketing API (paused ad, owner approves; Click-to-Messenger / Click-to-Direct). Blocked on ads review, not code. Expose in chat and MCP the way TikTok ads do (create paused boost, owner approves). | `src/lib/ads/meta-ads.ts:95-135`, `coming-soon.ts:11,127`, `boost/boost-cards.tsx`, MCP | sonnet | Stays "coming soon" until META_ADS_ADVANCED is on; on approval a paused ad is created from the app and from MCP; Gituas never turns on spend. |
| G-72 | FB Page insights: switch to page_media_view, page_total_media_view_unique, page_post_engagements, page_views_total, page_follows; verify in Graph Explorer; then INSIGHTS_FOR_ALL=1 after read_insights approval. | `facebook-engage.ts:355-405`, `facebook-config.ts`, `coming-soon.ts` (facebook_insights), `reads.ts:174` | haiku | No deprecated metrics requested; works in app and MCP get_insights once the flag is on. |
| G-73 | FB post-level and Reels insights, plus follower city/country, after read_insights approval. | `facebook-engage.ts:419-430`, insights page, MCP | sonnet | Valid metric list confirmed in Graph Explorer first; shown per post. |

---

## Batch 4: needs a new scope, review or approval (17)

For each, the "request" column says what to ask the platform. Do not start the code before the request is approved. Reviews with a demo video are human-recorded by the owner.

| ID | Goal | Request | Tier | Acceptance checks |
|---|---|---|---|---|
| G-74 | Human Agent tag: reply up to 7 days (IG and FB), "send late reply" path. | App Review: Human Agent feature for IG and Messenger. | sonnet | Late reply sends with tag after approval; wording tells owner it is for human replies only. |
| G-75 | FB one-time notifications, marketing messages, utility templates outside 24h. | Feature approval per product. | sonnet | Decide after G-74; order status stays on WhatsApp meanwhile. |
| G-76 | FB reviews/ratings and visitor posts. | pages_read_user_content (confirm scope name in the permission reference). | sonnet | Ratings listed in app and MCP. |
| G-77 | TikTok list own videos with metrics (best post for Spark Ads, publish_id to link). | video.list via App Review with a human-recorded demo; reconnect for existing accounts. | sonnet | `list_media` for TikTok in app and MCP; boost picker shows metrics. |
| G-78 | TikTok comments (list/reply/hide/delete/like) on organic videos. | New TikTok API for Business app, TikTok Accounts permission, business account, access application. Endpoint names unverified. | sonnet | Separate OAuth; comment inbox shows TikTok; auto-replies work. Largest approval risk. |
| G-79 | TikTok direct messages. | Business Messaging access and data-security review; check regions (not EEA/CH/UK per reports; Iraq not excluded). | sonnet | Only reply to users who wrote first. |
| G-80 | TikTok organic analytics (profile views, retention, audience). | Same Business API approval as G-78/G-79; do G-77 and G-17 first. | sonnet | Shown in insights and MCP. |
| G-81 | YouTube force-ssl bundle: edit video, delete (confirm), localizations, playlists, captions (400 units each), comments read/reply/moderate/top-level, channel updates. | Google OAuth re-verification of youtube.force-ssl (sensitive), new demo video, privacy policy update. Check quota (G-20) first. | sonnet | Re-consent for each channel; comment inbox shows YouTube; 50-unit costs counted. |
| G-82 | YouTube Analytics: channel/video reports, demographics, traffic sources. | yt-analytics.readonly (+ youtube.readonly) and enabling the Analytics API; classification of the scope to be confirmed. | sonnet | "Last 28 days" numbers in insights and MCP; low-count breakdowns handled. |
| G-83 | IG Facebook-Login extras: hashtag search, business discovery (competitor and Sorani/Arabic tag research). | Second (Page-linked) login, Instagram Public Content Access review; verify Instagram-Login support per page first. | sonnet | Hashtag research in the AI hashtag feature; 30 hashtags per 7 days tracked. |
| G-84 | YouTube video ads. | Google Ads API developer token + adwords scope. Slow; Iraq limits unverified. Until then the google-ads-video-views skill is the manual route. | sonnet | Defer; revisit after Meta and TikTok boosts are live. |
| G-85 | WhatsApp catalog and product messages (non-coexistence numbers only). | catalog_management / business_management review; confirm what the Gituas Chat app holds. | sonnet | Hidden for coexistence numbers; product sync to Meta catalog. |
| G-86 | VERIFY FIRST: TikTok ad reporting (spend, impressions, clicks, results). | Check in the TikTok ads portal whether the approved app has Reporting. | sonnet | If yes: result card on boost + MCP read; if no: request it. |
| G-87 | VERIFY FIRST: TikTok ad comments. | Check ad_comments in the portal; paths unverified. | sonnet | Same check, then decide. |
| G-88 | VERIFY FIRST: TikTok video.manage (edit/delete). | No endpoint reference found; confirm existence before any request. | sonnet | Close the task if no endpoint exists. |
| G-89 | FB live video. | publish_video; low value (owners stream from the app). | sonnet | Defer. |
| G-90 | IG product tags and caption add-ons (Facebook-Login only). | instagram_shopping_tag_products, catalog_management. | sonnet | Recommend skip: KRI sellers do not use Meta Shops. |

---

## By design (partial on purpose, no task)

- TikTok Direct Post and Photo Post through MCP: MCP returns a personal link because TikTok's guidelines require the creator to review settings at post time (writes.ts:227-268). Only add read tools (G-14) and drafts (G-15).
- TikTok campaign create in MCP: MCP gets the plan only; enable stays with the owner (money rule).
- Branded-content toggles on TikTok: complete in the app, link-based in MCP.

## Not possible via API (and what to offer instead)

| Platform | Cannot do | Offer instead |
|---|---|---|
| Instagram | Like a comment | Reply to it (works). |
| Instagram | Delete published media on Instagram Login; edit a caption | Tell the owner to delete or edit in the Instagram app; cancel unpublished posts in Gituas. |
| Instagram | Story link/poll/location stickers, clickable link or price tag in a story | user_tags or @mention; put the link in the bio or DM it. |
| Instagram | Pin a comment; edit profile by API | Put hashtags/price in the first comment (G-40); owner edits profile in the app. |
| Instagram | Start a live stream | Read and moderate live comments (G-47). |
| Facebook | Stickers, links or text overlays on a Page Story; reuse of media already posted | Post the picture as a normal post with the link. |
| TikTok | Native scheduling parameter | Scheduled draft in the inbox (G-16). |
| TikTok | Edit/delete post, collaborators (endpoints unverified); profile write; Research API; TikTok Shop/Local (no evidence for Iraq) | Owner does it in the TikTok app; say so plainly if asked. |
| TikTok | Comments and DMs with the current Login Kit app | Business API route (G-78, G-79). |
| YouTube | Creator DMs; pin a comment; Community posts (closed pilot, re-check 2027) | Put the order/WhatsApp link in the description; use comments. |
| YouTube | Start a live stream from the API | Schedule/read only; low priority. |
| WhatsApp | Payments in Iraq (IN/BR/MX only) | COD, Wayl billing stays separate. |
| WhatsApp | Business profile, catalog, groups on a coexistence number | Edit in the Business app, or move the number fully to Cloud API. |

## Do not build

- IG/YouTube "like" and "subscribe" as the channel (spam and policy risk).
- YouTube Reporting API bulk pipeline (not needed for a shop tool).
- TikTok Research API (non-commercial only).
- WhatsApp Groups API and Calling API for now (coexistence limits, voice stack).
- Meta Shops product tags on Instagram for KRI sellers (G-90).

## Open items to check before building

1. TikTok portal: are video.upload, user.info.stats, user.info.profile approved on the production app (memory says yes; registry does not request them).
2. YouTube quota-update mail (accepted audit 2026-12-04) before G-81.
3. WhatsApp: billing pages disagree; check the live pricing page and the owner's WhatsApp Manager (G-32).
4. Live tests needed (docs do not settle): IG collaborators on Instagram Login, IG story replies webhook, WhatsApp ice breakers on the coexistence number, IG insights metrics returning 0.
5. Memory for the next session: the app uses Graph v25.0 in `cloud.ts:15` while docs show v27.0.
