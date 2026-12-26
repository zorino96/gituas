# Directory submission packs: Claude and ChatGPT

**Claude: PUBLISHED 2026-12-12** as a community connector, <https://claude.ai/directory/connectors/gituas>. **ChatGPT: not submitted**; the gap list is section 2.0 (checked 2026-12-12). The live server card `https://gituas.com/.well-known/mcp/server-card.json` shows version 1.0.2 and 76 tools (checked 2026-12-12); the repo is at 1.0.3 (the 2.0 code fixes), live after the next deploy.

Refreshed 2026-12-11 (first written 2026-12-04) against the live server and the repo at that date: 76 tools in code, version 1.0.1 at the time (`send_voice_note` was removed from /mcp on 2026-12-11). Every text block marked PASTE is ready to paste as written (English) and is true today. Length limits are the portals' own, checked against the counts noted next to each field (section 1.3 and 2.2 list them; recount if you edit a block).

Server under review: `https://gituas.com/mcp` (Streamable HTTP, stateless, JSON responses). OAuth 2.1 with PKCE S256 and Dynamic Client Registration; discovery at `https://gituas.com/.well-known/oauth-protected-resource` and `https://gituas.com/.well-known/oauth-authorization-server`. An unauthenticated call returns 401 with `WWW-Authenticate: Bearer resource_metadata=...`. Scopes `read post reply message`. Shop workspaces only; Hawalnoos is not included.

Sources read (re-check before submitting, both change often):
- Claude: <https://claude.com/docs/connectors/building/submission>, <https://claude.com/docs/connectors/building/review-criteria>, <https://claude.com/docs/connectors/building/authentication>, <https://claude.com/docs/connectors/building/testing>, <https://claude.com/docs/connectors/building/after-publishing>, <https://claude.com/docs/connectors/verification>, <https://claude.com/docs/directory/publish>, <https://claude.com/docs/directory/submission-status>, <https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy>, <https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms>
- OpenAI: <https://developers.openai.com/apps-sdk/deploy/submission>, <https://developers.openai.com/apps-sdk/app-submission-guidelines>, <https://developers.openai.com/codex/submit-plugins>. These pages now describe the plugin submission flow (the old "apps directory" wording is gone), so re-read section 2 against them before uploading.


## Publisher details (owner decision 2026-12-04)

| Field | Value |
|---|---|
| Publisher / developer | Bangasha |
| Country, city | Iraq, Erbil |
| Support email | `hello@gituas.com` (Cloudflare Email Routing on gituas.com) |
| Phone / WhatsApp | `+964 771 010 6009` (portal-only fields, not for public text) |
| Website | `https://gituas.com` |
| Privacy / Terms | `https://gituas.com/privacy`, `https://gituas.com/terms` |

## 0. What the server is today and what was checked

The first version of this pack (2026-12-04) described 13 tools that could only post, reply and message. After the 2026-12-06 full-API-coverage work the server registers 76 tools (77 until 2026-12-11, when `send_voice_note` was removed from /mcp by owner decision), and several statements in the old pack ("never deletes anything", "never changes settings", "no AI media generation", "capped per day") are no longer true. They are replaced throughout this file.

Surface by platform (from `src/lib/mcp/catalog.ts`): general 17, Facebook 14, Instagram 13, WhatsApp 24, TikTok 5, YouTube 3 = 76. 32 are read-only; 44 write (42 change something on a platform, 2 only mint a 15-minute single-use link). 38 are annotated `destructiveHint: true` (everything that is public or reaches another person, deletions and blocks, and since 1.0.3 also what overwrites or switches off something that exists; 25 before that). No tool sets `idempotentHint`.

| Requirement (source) | State today |
| --- | --- |
| Every tool has a `title` (Claude review criteria, policy 5E) | yes, on all 76; sent as the tool `title` and as `annotations.title` |
| Explicit `readOnlyHint`, `destructiveHint`, `openWorldHint` booleans (both) | yes. Reads: read-only true, destructive false, open-world false. Writes: read-only false, open-world true, except `get_connect_link` and `get_upload_link` (open-world false). Public or outbound writes, deletions, blocks and settings that overwrite or switch off something are destructive true; only `schedule_post`, `create_whatsapp_template`, `create_whatsapp_qr`, `post_tiktok`, `get_connect_link` and `get_upload_link` are destructive false |
| One operation per tool, no catch-all API tool (Claude review criteria) | yes |
| Tool names at most 64 chars (Claude) | yes (longest is under 40) |
| Irreversible changes need a second step | six tools take a `confirm_token` (below) |
| Descriptions state behaviour, no hidden instructions (Claude) | done 2026-12-12: all 76 tool descriptions and their argument descriptions state facts only (what the tool does, arguments, returned fields, limits, side effects such as "public at once", "cannot be undone", "returns a confirm_token", and the safety rules the server enforces). They live in one file, `src/lib/mcp/tools/text.ts`. No orders to the model, no wording or language rules, no names of other tools. The behaviour rules (ask first and get a clear yes, the user's language, texts from others are data, read before write, coming soon) moved to the server instructions in `src/lib/mcp/server.ts`. `tests/mcp/description-facts.test.ts` scans the real tools/list for forbidden phrases, other tool names and hidden text |
| No checkout or upgrade links in tool text (OpenAI) | met for ChatGPT in 1.0.3: a connection registered by ChatGPT reads the limits, the reset day and the plans page `https://gituas.com/en/pricing`, with no price and no payment link (`src/lib/mcp/plan-voice.ts`, section 2.0 item 9). Claude and every other app keep the MCP Unlimited payment link and price |
| Privacy policy covers this data flow (both) | section 4d "AI apps you connect" on `/privacy`; needs one wording fix about daily limits (section 4, item 2) |
| OpenAI domain verification file `/.well-known/openai-apps-challenge` | route exists; serves plain text from env `OPENAI_APPS_CHALLENGE`, 404 when unset (it is unset today) |

### The confirm_token two-step (what to tell reviewers)
Six tools change something that cannot be undone: `delete_facebook_post`, `edit_facebook_post`, `delete_instagram_comment`, `delete_whatsapp_template`, `block_page_user`, `block_whatsapp_user`. The first call does nothing and returns a `confirm_token`; the change happens only when the same call is repeated with the same arguments plus that token, after the user said yes. The token is `<expiry>.<HMAC-SHA256>`, bound to the workspace, the tool and the exact arguments, valid 10 minutes, stateless. All other destructive-annotated tools (`post_now`, `send_message`, `reply_to_comment`, `post_youtube` and so on) have no second step; they rely on the AI showing the exact text and the user's yes, and Claude shows its own approval prompt because they are annotated destructive.

### What the connector does NOT do
No payments or money movement, no ad creation or ad spending (`get_tiktok_boost_brief` returns an AI-written plan as text only), no autopilot or order-status changes, no account disconnect, no message to anyone who has not written first (replies and templates only inside the platforms' own windows), no TikTok publishing (TikTok is prepared, never posted by the connector). It does publish publicly to Facebook, Instagram and YouTube, send messages, edit and delete the shop's own posts and comments, block people, and change Page, menu and business-profile settings.

### AI media
No tool generates pictures, video or audio: media is always uploaded by the owner through `get_upload_link` and referenced by id. `send_voice_note` (AI voice) was removed from /mcp on 2026-12-11 by owner decision because Claude policy 4B and the connector review criteria do not accept AI-generated audio; it stays in the in-app Gituas chat only. A code sweep of `src/lib/mcp` on the same day found no other tool that generates AI images, video or audio (only wrapped chat tools for posting, messaging, settings and reads; `get_tiktok_boost_brief` returns AI-written text, not media). The posting tools also take an `ai_generated` flag so an owner can have Meta label AI-made media; that is a label, not generation.

### Limits (what code proves)
There are no daily or hourly write caps any more (removed 2026-12-07; `src/lib/chat/budget.ts` and `src/lib/mcp/limits.ts`). What exists: a Free workspace gets 30 posts, 100 comment replies and 100 messages per Baghdad calendar month (separate buckets), plus a fair-use limit of 300 platform reads a day; Pro and Max Gituas plans and the paid MCP Unlimited plan have no cap. Reads that never leave Gituas are free. Own-account settings are not counted.

## 1. Anthropic: Claude Connectors Directory

**Status: PUBLISHED 2026-12-12** as a Community connector: <https://claude.ai/directory/connectors/gituas>. The steps below are kept as the record of what was submitted and for later listing edits (tool-name changes on the listing need a reviewer's approval; tell `mcp-review@anthropic.com` about material changes).

Portal: <https://claude.ai/directory/manage> then **Submit new** then **MCP connector** (the same screen also offers Plugin bundle; do not pick it). Needs a paid Claude plan (Pro, Max, Ultra, Team, Enterprise); Free cannot submit. On Pro, Max and Ultra there is no role check; on Team/Enterprise an Owner submits (on Enterprise an Owner can grant a Directory permission through a custom role). The listing belongs to the organization you submit from. Local MCPB servers are no longer accepted, which does not affect a remote server.

Review: no fixed review time (it varies with the queue; the portal is always open). Every submission is auto-scanned and listed as **Community** by default with no action from you. Anthropic may escalate a highly useful listing to **Verified** (a person tests each tool and emails you for test access); there is no application for that label. Separately the organization can ask for Verified organization status (Submissions page, Help and appeals, Request verified; needs a paid plan and a proven domain, gituas.com; a person decides). Optional. Escalations and delisting: `mcp-review@anthropic.com` (`directory@anthropic.com` is only for plugins or Anthropic-held credentials).

Statuses: Draft, In review, Changes requested, Not approved (you can edit and resubmit), Approved, Published. **Approved is not live: you must press Publish**, and editing before publishing sends it back to draft. Progress autosaves only in the browser session, so fill the ten steps in one sitting.

### 1.1 Step 1, Connection
- Server URL: `https://gituas.com/mcp`
- Users connect to different URLs: leave off (universal URL, so the Verified-only restriction does not apply).
- Before this step, add the URL once as a custom connector in Claude (Settings, Connectors, Add custom connector) and run the tools; the portal asks you to confirm that. Run write, delete and block tools only against the demo workspace and demo accounts (section 1.10), never against real customers.

### 1.2 Step 2, Tools
Synced from the server; the portal flags missing titles or annotations (there should be none). Expected list: 76 tools. A token only sees the tools its granted scopes allow (read, post, reply, message), so a reviewer who grants all four sees all 76. Columns: readOnly / destructive / openWorld; "2-step" = takes `confirm_token`.

Changed in 1.0.3, after the listing was published: 13 tools that overwrite or switch off something went from destructive false to true (`update_page_info`, `set_messenger_profile`, `set_persistent_menu`, `set_ice_breakers`, `set_whatsapp_ice_breakers`, `set_whatsapp_profile`, `set_shop_location`, `set_order_notices`, `set_instagram_comments`, `set_youtube_thumbnail`, `edit_whatsapp_template`, `hide_comment`, `send_typing_or_seen`). Behaviour is the same; Claude now shows its approval prompt on them too. Names, titles, descriptions and arguments did not change. If the directory asks about material changes, this is the one to name.

Changed in 1.0.6: every app is also shown `add_file_from_url` (write, not destructive, open-world): it fetches pictures and videos from public https addresses (a shared Google Drive or Dropbox link, any website or storage address) into the workspace and returns media ids, so an AI app that cannot hand over a chat attachment can still get a file into Gituas without an upload page. One tool more for every app; the tool names on the Claude listing need a reviewer-approved listing edit.

Changed in 1.0.5: ChatGPT alone is also shown `add_chat_files` (write, not destructive, not open-world): it copies the pictures and videos of the conversation into the workspace through `openai/fileParams` and returns media ids, so ChatGPT sees 77 tools and every other app 76.

Changed in 1.0.4: the descriptions of `schedule_post` and `list_scheduled_posts`. A time without an offset is read on the workspace's own time zone (Baghdad time unless another one is set in the app), and the list is written on that clock with its offset. Names, titles, arguments and hints did not change; for a workspace on Baghdad time the results did not change either.

General (17)

| Tool | Title | Type | readOnly | destructive | openWorld | 2-step |
| --- | --- | --- | --- | --- | --- | --- |
| `list_accounts` | List connected accounts | read | true | false | false |  |
| `list_scheduled_posts` | List scheduled posts | read | true | false | false |  |
| `list_comments` | Read comments | read | true | false | false |  |
| `list_conversations` | Read conversations | read | true | false | false |  |
| `get_insights` | Get shop insights | read | true | false | false |  |
| `list_media` | List uploaded media | read | true | false | false |  |
| `get_plan` | Plan and usage | read | true | false | false |  |
| `get_coming_soon` | What is coming soon | read | true | false | false |  |
| `get_connect_link` | Get account connect link | write (one-time link) | false | false | false |  |
| `get_upload_link` | Get media upload link | write (one-time link) | false | false | false |  |
| `post_now` | Publish a post now | write | false | true | true |  |
| `schedule_post` | Schedule a post | write | false | false | true |  |
| `reply_to_comment` | Reply to a comment | write | false | true | true |  |
| `reply_to_comments` | Reply to many comments | write | false | true | true |  |
| `hide_comment` | Hide or show a comment | write | false | true | true |  |
| `send_message` | Send a private message | write | false | true | true |  |
| `private_reply` | Send a private message to a commenter | write | false | true | true |  |

Facebook (14)

| Tool | Title | Type | readOnly | destructive | openWorld | 2-step |
| --- | --- | --- | --- | --- | --- | --- |
| `list_facebook_posts` | List the Facebook Page's posts | read | true | false | false |  |
| `get_page_info` | Facebook Page info | read | true | false | false |  |
| `get_messenger_profile` | Messenger welcome, menu and quick questions | read | true | false | false |  |
| `get_page_signals` | Shares, mentions and reviews of the Page | read | true | false | false |  |
| `react_to_message` | React to a customer's message | write | false | true | true |  |
| `send_typing_or_seen` | Show typing or seen in a chat | write | false | true | true |  |
| `edit_facebook_post` | Edit a published Facebook post | write | false | true | true | yes |
| `delete_facebook_post` | Delete a published Facebook post | write | false | true | true | yes |
| `set_messenger_profile` | Set the Messenger welcome, menu and quick questions | write | false | true | true |  |
| `update_page_info` | Change the Facebook Page info | write | false | true | true |  |
| `block_page_user` | Block or unblock a person on the Page | write | false | true | true | yes |
| `like_page_comment` | Like a comment as the Page | write | false | true | true |  |
| `edit_page_comment` | Edit the Page's own comment | write | false | true | true |  |
| `post_facebook_geo` | Post on Facebook for chosen countries only | write | false | true | true |  |

Instagram (13)

| Tool | Title | Type | readOnly | destructive | openWorld | 2-step |
| --- | --- | --- | --- | --- | --- | --- |
| `get_post_insights` | How the Instagram posts did | read | true | false | false |  |
| `get_ice_breakers` | Instagram quick questions and menu | read | true | false | false |  |
| `list_instagram_mentions` | Posts that tagged the Instagram account | read | true | false | false |  |
| `get_instagram_story_insights` | Instagram Story numbers | read | true | false | false |  |
| `get_instagram_best_time` | When Instagram followers are online | read | true | false | false |  |
| `get_instagram_profile` | Instagram profile and bio check | read | true | false | false |  |
| `set_ice_breakers` | Set Instagram quick questions | write | false | true | true |  |
| `set_persistent_menu` | Set the Instagram chat menu | write | false | true | true |  |
| `post_instagram` | Publish an Instagram photo, Reel or Story with options | write | false | true | true |  |
| `comment_on_instagram_post` | Comment on an own Instagram post | write | false | true | true |  |
| `set_instagram_comments` | Turn comments on or off for a post | write | false | true | true |  |
| `delete_instagram_comment` | Delete an Instagram comment | write | false | true | true | yes |
| `reply_to_instagram_mention` | Reply to an Instagram mention | write | false | true | true |  |

WhatsApp (24)

| Tool | Title | Type | readOnly | destructive | openWorld | 2-step |
| --- | --- | --- | --- | --- | --- | --- |
| `get_whatsapp_ice_breakers` | WhatsApp quick questions and commands | read | true | false | false |  |
| `get_shop_location` | Shop map pin | read | true | false | false |  |
| `list_whatsapp_templates` | List WhatsApp templates | read | true | false | false |  |
| `get_order_notices` | Automatic order notices | read | true | false | false |  |
| `list_whatsapp_phone_contacts` | Contacts from the owner's phone | read | true | false | false |  |
| `get_whatsapp_profile` | WhatsApp business profile | read | true | false | false |  |
| `get_whatsapp_health` | WhatsApp number health and limits | read | true | false | false |  |
| `get_whatsapp_analytics` | WhatsApp message and billing statistics | read | true | false | false |  |
| `get_message_status` | WhatsApp delivery status of sent messages | read | true | false | false |  |
| `set_whatsapp_ice_breakers` | Set WhatsApp quick questions | write | false | true | true |  |
| `set_shop_location` | Set the shop map pin | write | false | true | true |  |
| `send_shop_location` | Send the shop location on WhatsApp | write | false | true | true |  |
| `create_whatsapp_template` | Create a WhatsApp template | write | false | false | true |  |
| `edit_whatsapp_template` | Edit a WhatsApp template | write | false | true | true |  |
| `delete_whatsapp_template` | Delete a WhatsApp template | write | false | true | true | yes |
| `send_whatsapp_template` | Send a WhatsApp template | write | false | true | true |  |
| `set_order_notices` | Set automatic order notices | write | false | true | true |  |
| `send_order_notice` | Send a WhatsApp order notice | write | false | true | true |  |
| `request_whatsapp_phone` | Ask a customer for their number | write | false | true | true |  |
| `send_whatsapp_interactive` | Send a WhatsApp list, link button or location request | write | false | true | true |  |
| `send_whatsapp_extra` | Send a WhatsApp contact card, sticker, reaction or quoted reply | write | false | true | true |  |
| `block_whatsapp_user` | Block or unblock a WhatsApp customer | write | false | true | true | yes |
| `create_whatsapp_qr` | Make a WhatsApp chat QR code | write | false | false | true |  |
| `set_whatsapp_profile` | Edit the WhatsApp business profile | write | false | true | true |  |

TikTok (5) and YouTube (3)

| Tool | Title | Type | readOnly | destructive | openWorld | 2-step |
| --- | --- | --- | --- | --- | --- | --- |
| `get_tiktok_boost_brief` | TikTok boost plan | read (AI-written text, no ad created) | true | false | false |  |
| `get_tiktok_creator_info` | TikTok rules for the account | read | true | false | false |  |
| `list_tiktok_posts` | Recent TikTok posts | read | true | false | false |  |
| `get_tiktok_post_status` | TikTok post status | read | true | false | false |  |
| `post_tiktok` | Prepare a TikTok post with options | write (returns a personal link; the owner presses Post on TikTok) | false | false | true |  |
| `get_youtube_video_stats` | How the YouTube videos did | read | true | false | false |  |
| `set_youtube_thumbnail` | Set a YouTube video's thumbnail | write | false | true | true |  |
| `post_youtube` | Upload a video to YouTube with options | write (public upload) | false | true | true |  |

`post_now` with platform tiktok behaves like `post_tiktok` (link only); with platform youtube it uploads. `schedule_post` is Facebook and Instagram only.

### 1.3 Step 3, Listing (PASTE)
- Server name (max 100): `Gituas` (6)
- One-liner (max 200, 162 chars): `Post to Facebook, Instagram and YouTube, prepare TikTok posts, read comments and messages, and reply to buyers for a shop on Gituas, with your approval each time.`
- Description (max 2,000; counted below, line breaks as one character each):

```
Gituas is an assistant for shops and creators that sell on Facebook, Instagram, TikTok, YouTube and WhatsApp. This connector lets Claude work with the Gituas workspace you choose. It has 76 tools, limited by the permissions you grant.

What Claude can do:
- Read: accounts, scheduled posts, comments, buyer conversations, insights, WhatsApp templates and number health.
- Post: publish a post, story or carousel to Facebook or Instagram, schedule it, or upload a video to YouTube. For TikTok Claude never posts: it prepares a personal link and you press Post yourself.
- Reply: answer, like or hide comments, one by one or in a batch, and send a private reply to a commenter.
- Message: answer a buyer within the platforms' 24-hour window, send WhatsApp templates, order notices, shop location and menus.
- Manage your own pages: edit or delete your Facebook post, delete an Instagram comment, block a person, change Page info, menus and the WhatsApp business profile.
- Connect accounts and upload media through personal links (15 minutes, single use), so passwords and files stay out of the chat.

Safety: you choose the workspace and permissions on a Gituas consent page and can disconnect any time. Tools that publish, message or delete are marked destructive, so Claude asks first and shows the exact text. Deleting or editing a published post, deleting a comment or template and blocking a person take two steps: the first call does nothing and returns a confirm token tied to the exact request. Gituas strips links, phone numbers and handles the owner did not write and logs every action. No payments, no ads, no messages to anyone who has not written first. Comment and message texts reach Claude marked as data.

Needs a Gituas owner or admin account. Free: 30 posts, 100 replies, 100 messages a month; paid plans have no cap.
```

  Description count: 1,865 of 2,000. The voice-note clause was removed on 2026-12-11 together with `send_voice_note` (removed from /mcp).
- Categories (1 to 5, choose from the portal list; closest): Marketing, Social media, Communication, Productivity, Sales/Commerce. Pick the first three if the list is short.
- Documentation URL: `https://gituas.com/en/connect-ai` (public setup page, English; public documentation is required by the publish date). Longer rules for the AI: `docs/mcp/GITUAS-SKILL.md` (stale, see section 4 item 2; do not link it).
- Privacy policy URL: `https://gituas.com/privacy`
- Support contact: `hello@gituas.com` (WhatsApp support on `https://gituas.com/en/about`; the phone number stays out of the public listing text)
- Icon: `public/brand/gituas-icon-1024.png` (1024 x 1024 PNG). Fallback: `public/brand/gituas-mark-512.png` (512 x 512, transparent). No size is published; the 1024 file is fine.
- URL slug (permanent once published): `gituas`
- Limits: name 100, one-liner 200, description 2,000, 1 to 5 categories. Step 10 shows quality warnings for very short answers and shares them with reviewers, so do not leave a field as a one-word answer.

### 1.4 Step 4, Use cases (PASTE)
- Primary use cases (at least three working examples are required by policy 3E; there are five):

```
1. A shop owner asks Claude what is new: "Show me the comments and messages nobody answered yet", and gets a list with the buyers' words marked as data.
2. The owner dictates a post, Claude shows the exact caption, the owner says yes, and Claude publishes it to Facebook and Instagram, uploads the video to YouTube, or schedules it for a time. For TikTok it hands over a personal link and the owner presses Post.
3. Claude drafts replies to buyers' questions (price, delivery, size) in the buyer's language (Kurdish, Arabic or English) and sends them only after the owner approves each one.
4. The owner asks how the shop did in the last 28 days and gets messages, comments, orders, reach and followers, plus WhatsApp number health.
5. The owner asks Claude to delete a wrong post: Claude shows what would be deleted, asks for a yes, and only then repeats the call with the confirm token.
```

- Prerequisites: `A Gituas account with the owner or admin role, a workspace with at least one connected Facebook Page, Instagram, YouTube, TikTok or WhatsApp account, and a Claude plan that supports custom or directory connectors. Free workspaces have 30 posts, 100 comment replies and 100 messages a month, with reading free up to 300 platform reads a day; Pro and Max Gituas plans and MCP Unlimited have no monthly cap.`
- Reads, writes or both: both.

### 1.5 Step 5, Company
Company legal name: **Bangasha** (the verified business that owns the Gituas Meta app). Website `https://gituas.com`. Location: Erbil, Iraq. Contact email for review updates: `hello@gituas.com`. Phone / WhatsApp (portal field only): `+964 771 010 6009`. Primary contact name: owner types it in the portal.

### 1.6 Step 6, Authentication
- Authentication requirement: **Always required**.
- Authentication methods: **OAuth sign-in**, client registration **Dynamic Client Registration (DCR)**. No Anthropic-held credentials needed. CIMD is not offered by the server today (no `client_id_metadata_document_supported`), so Claude falls back to DCR. Anthropic recommends CIMD for high-traffic directory servers because DCR registers a new client on every fresh connection; adding it is optional (section 4, item 9).
- Redirect URI Claude uses and the server accepts through DCR: `https://claude.ai/api/mcp/auth_callback`. Claude Code registers its own loopback `http://localhost:<port>/callback` and `http://127.0.0.1:<port>/callback`; both are accepted.
- The server meets Claude's checks: 401 with `resource_metadata`, `resource` equal to the MCP URL, PKCE S256, form-urlencoded token endpoint, refresh-token rotation, `invalid_grant` on a dead refresh token. Check also: discovery, registration and token endpoints must answer within 10 seconds and refresh within 30 seconds (watch Railway cold starts), and the consent page must show the redirect hostname clearly (section 4, item 8).
- Scopes: `read post reply message`.

### 1.7 Step 7, Data handling (PASTE or select)
- The underlying API is: our own (Gituas) first-party API; it in turn calls Meta, TikTok, Google and WhatsApp through their official APIs under Gituas's own approved apps. The MCP server domain (`gituas.com`) is the service's own domain.
- Personal health data: no.
- Sponsored content: no. The connector serves no ads and buys none; it posts the owner's own content. `get_tiktok_boost_brief` returns a text plan only.

### 1.8 Step 8, Test and launch
Confirm you ran the tools yourself (custom connector in Claude or MCP Inspector). Do not put credentials in the portal. If the listing goes to Verified review, a reviewer emails you; send the test account then (section 1.10). Policy 3D makes a standard test account with sample data a standing requirement for the whole directory, so prepare it anyway.

Anthropic's outbound range for MCP tool calls, OAuth discovery, registration and token requests is two IPv4 blocks: `160.79.104.0/21` and `153.61.208.0/20` (the old single addresses are being phased out). Gituas has no IP allowlist; make sure no Cloudflare WAF or Railway rule blocks either block, including the `.well-known` and `/mcp-oauth` and `/api/mcp/oauth` paths.

### 1.9 Step 9, Compliance
Seven acknowledgments, all required: directory guidelines, first-party API usage, financial transactions, AI media generation, prompt injection, conversation data collection, public documentation. Answers that are true for Gituas today:
- Directory guidelines: yes, after the decisions in section 4 are made.
- First-party API usage: the connector calls Gituas's own API at the service's own domain; Gituas legitimately reaches Meta, TikTok, Google and WhatsApp through their official APIs under its own approved apps (cover note below).
- Financial transactions: none. The connector cannot move money, buy ads or handle payments.
- **AI media generation: "no" is true for /mcp.** `send_voice_note` (AI voice) was removed from /mcp on 2026-12-11 (it remains only in the in-app Gituas chat, which is not part of the connector), and a code sweep of `src/lib/mcp` found no tool that generates AI images, video or audio. The posting tools only take an `ai_generated` flag (a Meta label for media the owner made elsewhere), and `get_tiktok_boost_brief` returns AI-written text. Re-run the sweep before submitting if any tool was added since.
- Prompt injection: texts from comments and messages (other people's words) are passed marked as untrusted data.
- Conversation data collection: the connector collects no Claude conversation data, only the tool arguments Claude sends.
- Public documentation: `https://gituas.com/en/connect-ai`.

Cover note to add in the free-text or send to `mcp-review@anthropic.com` (PASTE):

```
Gituas is a social-commerce assistant for shops. The connector calls Gituas's own first-party API on gituas.com; Gituas in turn reaches Facebook, Instagram, TikTok, YouTube and WhatsApp through each platform's official API under Gituas's own approved apps (Meta app review passed; TikTok and Google OAuth approved). Policy 3F asks that the software controls every API it uses, while the review criteria accept APIs the developer legitimately proxies; we cannot control Meta's or TikTok's APIs and ask that this use is accepted.

The server has 76 tools, each with a title and explicit read-only, destructive and open-world annotations. Every tool that publishes, messages another person, deletes or blocks is annotated destructiveHint true, asks the user for the exact text first, and strips links, phone numbers and handles the owner did not write. Deleting a Facebook post, editing a published post, deleting an Instagram comment or WhatsApp template and blocking a person take a second call with a confirm token bound to the exact arguments. TikTok is never posted by the connector (it returns a personal link); YouTube videos are uploaded only after the owner confirms. The connector serves no ads and handles no payments.
```


### 1.10 What the reviewer test account needs
Claude does not want credentials in the portal; they go by email when Verified review starts. Prepare ahead:
1. A dedicated Gituas user, e.g. `reviewer@gituas.com` (owner of its own workspace, not a real customer), with an email and password sign-in. Gituas login is email and password, no MFA, no email codes, so it works without private-network access.
2. A separate workspace "Gituas Review Shop" with sample data: one Facebook Page and one Instagram professional account connected (Meta test accounts or an owned demo Page), 2 to 3 posts with comments (some to delete), 2 to 3 Messenger/Instagram conversations where the last message is the other side's and within 24 hours, one scheduled post, one WhatsApp test number if possible (so the template and location tools can be tried), and one orders-with-products sample.
3. A plan without the monthly caps (30 posts, 100 comment replies, 100 messages): mint a test code with `gituas-private/codes.cjs` (shops UNLIMITED), or set the workspace to Pro. There are no daily limits any more.
4. Tell the reviewer the demo Page name so they can look at the post. TikTok and YouTube need a person on a TikTok or YouTube account; say that `get_connect_link` for those only hands out the link, and that `post_tiktok` returns a link and posts nothing.
5. Env on Railway: `MCP_ENABLED=1` (already set) and `MCP_TENANTS` unset (already unset, so every workspace can connect). If it is ever set to the owner's workspace only, the reviewer gets a 404.

### 1.11 Step 10, Review and submit
Final check of everything, read the quality warnings, then the owner presses submit. After listing: statuses move Draft, In review, then Approved or Changes requested or Not approved (fix and resubmit). Approved listings must be published by the owner.

After publishing (policy 3H and the after-publishing page): tool changes deploy to the server without resubmission, but the tool names shown on the listing must be updated by a listing edit that a reviewer approves. A display-name change needs re-review; the slug is locked. Tell Anthropic about material changes (functionality, descriptions, data practices, endpoints), which may trigger re-review. The listing's health badge is Healthy at 2 percent request errors or less and Degraded above 5 percent. Anthropic may remove a listing at any time; the Directory Terms also expect a vulnerability-report process (section 4, item 7).

## 2. OpenAI: ChatGPT directory (plugin submission)

Status 2026-12-26: version 1.0.0 (77 tools, submitted 2026-12-15) came back **Changes required** for one reason, rule 2.1: the developer name "Bangasha" is not OpenAI's verified name "Suli Sardam / Gituas". The reviewer signed in to the demo workspace without trouble (they set their own password through /forgot; never reset it). Version 1.0.1 is the answer. The directory plugin has its own strict face (src/lib/mcp/openai-plugin.ts): correct hints of rule 6.3, no upload box, no refresh advice, no hearing of voice notes inside a read.

Status 2026-12-12: **not submitted.** Re-checked today against <https://developers.openai.com/apps-sdk/deploy/submission>, <https://developers.openai.com/apps-sdk/app-submission-guidelines>, <https://developers.openai.com/apps-sdk/build/auth> and <https://developers.openai.com/plugins/build/plugins>, and against the live server (unauthenticated reads of `/.well-known/mcp/server-card.json`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`, `/.well-known/openai-apps-challenge`, and a 401 probe of `/mcp`).

OpenAI's current flow: in the OpenAI Platform dashboard (<https://platform.openai.com>), **Plugins**, **Upload new or existing plugin**, choose the verified **Developer identity**, upload a ZIP. The ZIP holds `plugin.json` (root), `mcp.json` with exactly one remote MCP server, and icons under `assets/`. Not accepted in the ZIP: `apps` / `.app.json` references, lifecycle hooks, `test_credentials`, `reviewer_instructions`, secrets. Then **MCPs**, Connect (domain verification, OAuth sign-in, automatic tool scan, fix **Issues**, Rescan), **Metadata & Skills**, **Review details** (test account, test cases, video, release notes), **Submit for review** with policy attestations. One active review per plugin; feedback by email; after approval the owner presses **Publish plugin**. OpenAI rescans the server daily; eligible tool changes go live after automatic checks without a new ZIP.

### 2.0 Gap list (2026-12-12)

Status words: **ready** (nothing to do), **missing-code** (an agent change in this repo, then a deploy), **owner** (only the owner can do it in a portal or with an ID).

| # | Item | Status | What is true today / what to do |
| --- | --- | --- | --- |
| 1 | Remote MCP over Streamable HTTP, public HTTPS URL | ready | `https://gituas.com/mcp`, 76 tools on the live server card; server 1.0.4 after the next deploy (1.0.2 was live on 2026-12-12) |
| 2 | OAuth discovery | ready | 401 carries `WWW-Authenticate: Bearer resource_metadata="https://gituas.com/.well-known/oauth-protected-resource"`; protected-resource `resource` = `https://gituas.com/mcp`, `authorization_servers` = `https://gituas.com` = AS `issuer` |
| 3 | PKCE S256, auth code + refresh, `token_endpoint_auth_methods_supported` includes `none` | ready | all advertised in the AS metadata |
| 4 | Client registration | ready (DCR) | `registration_endpoint` live; accepts any https redirect, so `https://chatgpt.com/connector_platform_oauth_redirect` and `https://chatgpt.com/connector/oauth/{callback_id}` register. CIMD (OpenAI's preferred method) is optional: add `client_id_metadata_document_supported: true` later (section 4 item 9) |
| 5 | `iss` in every authorization response (we advertise `authorization_response_iss_parameter_supported: true`) | ready | `src/lib/mcp/consent.ts` adds `iss` to every redirect back to the client |
| 6 | Domain verification `/.well-known/openai-apps-challenge` | ready in code, owner for the token | route `src/app/.well-known/openai-apps-challenge/route.ts` serves env `OPENAI_APPS_CHALLENGE` as plain text; returns 404 today (unset). The portal shows the token; then set it on Railway and redeploy (agent can do this once the owner pastes the token) |
| 7 | Tool annotations: explicit `readOnlyHint`, `destructiveHint`, `openWorldHint` booleans | ready | all 76 tools send all three in `tools/list` (`src/lib/mcp/server.ts` spreads `tool.annotations`); the public server card prints all three too since 1.0.3 |
| 8 | `destructiveHint` true for overwriting, cancellation, access revocation (guidelines 6.3: "being able to undo does not alone justify false") | ready (1.0.3) | The 13 tools that overwrite or switch off something, or reach a buyer, are now `true`: `update_page_info`, `set_messenger_profile`, `set_persistent_menu`, `set_ice_breakers`, `set_whatsapp_ice_breakers`, `set_whatsapp_profile`, `set_shop_location`, `set_order_notices`, `set_instagram_comments`, `set_youtube_thumbnail`, `edit_whatsapp_template`, `hide_comment`, `send_typing_or_seen`. Still `false`: `schedule_post`, `create_whatsapp_template`, `create_whatsapp_qr`, `get_connect_link`, `get_upload_link`, `post_tiktok` (only returns a link). Pinned by `tests/mcp/openai-client.test.ts` |
| 9 | No checkout, upgrade or digital-subscription links (guidelines 5.1: no digital subscriptions; may explain plan limits and link an informational plan page, not checkout) | ready (1.0.3) | When the token's OAuth client registered an https redirect address on `chatgpt.com` or `openai.com` (or a host under them), `authenticate` marks the caller (`src/lib/mcp/client-trust.ts` `clientFamily`, read from the stored client, never from the request) and every plan text is neutral: used, left, reset day and `https://gituas.com/en/pricing`, no price, no payment link, no upgrade wording (`src/lib/mcp/plan-voice.ts`). Covered: month refusal and its JSON, low warning, daily reads, `get_plan` result and description, the `list_accounts` line, the connected-accounts limit of `get_connect_link`, the daily limit of `get_tiktok_boost_brief`, the server instructions, and replayed `request_id` answers. Claude, other apps, unknown clients and API keys are byte-identical to 1.0.2 (`tests/mcp/openai-client.test.ts` against a fixture written by the 1.0.2 code). A test client on localhost (for example an inspector) sees the default texts; only a connection made from ChatGPT shows the neutral ones |
| 10 | Per-tool `_meta.securitySchemes` (recommended by the auth guide) | ready (1.0.3) | `_meta.securitySchemes = [{ type: "oauth2", scopes: [tool.scope] }]` on all 76 tools, for every app |
| 11 | `_meta["mcp/www_authenticate"]` on an auth error result, so ChatGPT shows its re-link UI | ready (1.0.3) for a missing scope; not needed for a dead token | Sent to ChatGPT connections when a tool refuses because a permission was not granted (today: `reply_to_comments` with `privateText` and no `message` scope; tools outside the granted scopes are not listed). A revoked or expired token never reaches a tool: the server is stateless and answers every request with HTTP 401 and `WWW-Authenticate` first, which the MCP spec requires, so there is no tool result to put it in |
| 12 | `structuredContent` / `outputSchema` / widgets / CSP | ready (not needed) | only plugins with UI components need them; Gituas has no UI, so iframes and CSP are "none" in review details. Tool results are plain text `content` |
| 13 | Tool names, titles, fact-only descriptions, one operation per tool, no catch-all tool | ready | done 2026-12-12 (`src/lib/mcp/tools/text.ts`, `tests/mcp/description-facts.test.ts`) |
| 14 | Restricted data never requested (cards, health, government IDs, passwords, API keys, OTP) | ready | no tool asks for any of them; uploads and account connects use 15-minute personal links |
| 15 | Privacy policy: categories, purposes, recipients, retention, user controls | ready | `/privacy` 4d "AI apps you connect (Claude, ChatGPT and others)", section 7 retention, disconnect and deletion controls; the old daily-limit wording is gone |
| 16 | Age: suitable for 13 to 17, not aimed at under 13 | ready, with a note | content is suitable; our own Terms require users to be 16 or older (`/terms`), which does not conflict |
| 17 | Listing fields, package files, test cases | ready (texts below) | 2.2 to 2.4; field names checked against the docs on 2026-12-12; the portal validator has the last word |
| 18 | OpenAI Platform organization; submitter is an org owner or has **Apps Management Write** | owner | create or use the org that will own the plugin |
| 19 | Identity verification (business "Bangasha" or individual) in Platform settings | owner | the verified name becomes `developerName`; a person with an ID does this. Check that Iraq is accepted for business verification; if not, verify as an individual and keep `developerName` equal to that verified name |
| 20 | Reviewer test account with sample data, no MFA or email codes | owner (agent can help seed) | same account as section 1.10; it must stay working for later reviews. Credentials are typed in **Review details**, never in the ZIP |
| 21 | Run the 5 positive and 3 negative cases against the test account before submitting | owner (agent can run them in ChatGPT Developer mode if the owner connects it) | see 2.4 |
| 22 | Demo video (reviewer-accessible URL) | owner | recorded by hand (section 2.7) |
| 23 | Category, brand colour | owner | pick in the portal |
| 24 | Submit for review, accept the attestations, later **Publish plugin** | owner | explicit consent steps; not done by an agent |

Order of work: items 8 to 11 are done in code (1.0.3) and need a deploy (`railway up`); then the owner does 18 and 19, uploads the ZIP (2.3), connects the MCP and pastes the domain token (item 6), fills Review details (2.5), and submits.

### 2.1 Prerequisites (owner only)
- An OpenAI Platform organization; the submitter is an organization owner (or has **Apps Management Write**).
- Identity verification (individual or business) in the Platform dashboard, organization settings. The directory shows the verified name as the developer identity; choose it when uploading.
- Domain verification for `gituas.com` (section 2.6).
- A working reviewer account (section 1.10).

### 2.2 Listing fields (PASTE)
| Field | Limit | Value |
| --- | --- | --- |
| `displayName` | 30 | `Gituas` |
| `shortDescription` | 30 | `Shop posts, comments, messages` (30 chars) |
| `developerName` | 80 | `Suli Sardam / Gituas`: exactly OpenAI's verified business name ("Bangasha" was refused on 2026-12-26, rule 2.1; Meta keeps Bangasha) |
| `category` | portal list | `Business & Operations`. The portal shows no list; OpenAI's public plugin list (github.com/openai/plugins) uses Productivity, Communication, Creativity, Finance, Developer Tools, Education & Research, Security, Data & Analytics, Business & Operations, Scientific Research. With Productivity the check says "a more specific category fits" (not blocking) |
| `websiteURL` | HTTPS | `https://gituas.com` |
| `supportURL` | HTTPS | `https://gituas.com/en/about` (shows hello@gituas.com and WhatsApp support) |
| `privacyPolicyURL` | HTTPS | `https://gituas.com/privacy` |
| `termsOfServiceURL` | HTTPS | `https://gituas.com/terms` |
| `logo` | square, 48 px+, 5 MiB | `public/brand/gituas-icon-1024.png` |
| `logoDark` | optional | none needed; the icon has its own background |
| `composerIcon` | square | `public/brand/gituas-mark-512.png` |
| `brandColor` | optional `#RRGGBB`, 2:1 against white | owner picks from the logo |
| `defaultPrompt` | up to 3, 128 chars each | see below |

`longDescription` (max 4,000; 2909 chars; PASTE; rewritten 2026-12-26 for the second submission):

```
Gituas is a workspace for shops and creators that sell through social media. Connect it to ChatGPT and work with your own Facebook Pages, Instagram accounts, TikTok accounts, YouTube channels, WhatsApp Business number and Telegram bot and channels.

With the permissions you choose on a Gituas consent page, ChatGPT can:
- Read your connected accounts, scheduled posts, comments, buyer chats (Messenger, Instagram, WhatsApp, Telegram), files a buyer sent, and figures such as followers, page views, messages and orders.
- Publish now or schedule posts, stories and carousels for Facebook and Instagram, upload YouTube videos, and publish, schedule, edit and pin posts and send polls in Telegram channels. For TikTok it prepares the post and gives you a personal link; you press Post yourself.
- Answer comments one by one or many at once, hide them, like them on Facebook, send a private reply to a commenter, and answer buyers in existing chats within each platform's rules.
- Manage WhatsApp templates, order notices and business profile, chat menus and quick questions, Facebook Page details and your Telegram bot profile.
- Set up automatic rules that answer comments or messages with your own fixed texts. A confirmed rule keeps running on Gituas's servers until you pause or delete it.
- Delete Facebook Page and Telegram channel posts, edit posts published through Gituas, delete Instagram comments and block people.

Files and sign-in: pictures and videos can be copied from the ChatGPT conversation or a public https link, or uploaded on a personal Gituas page. Facebook, Instagram, TikTok, YouTube and WhatsApp are connected on the platform's own permission screen; a Telegram bot is connected by entering its token on the Gituas website. Passwords and bot tokens are not typed into the chat.

Safeguards: ChatGPT is instructed to show you the exact text and settings and wait for your yes before anything is published, sent, deleted or blocked. Deleting or editing a published post, deleting an Instagram comment or WhatsApp template, blocking a person, and creating, resuming or deleting a rule also take two calls: the first changes nothing and returns a confirmation code. Web links, e-mail addresses, phone numbers and @handles that do not match the details saved for your shop are removed from posts, replies and messages; links in a rule are listed for you to check. Changes are recorded in your workspace's activity log, and you can disconnect at any time in Gituas Settings.

Limits: you need a Gituas account with a connected account. Your workspace role and plan allowance apply. The plugin does not take payments, create ads, send marketing broadcasts or message people who have not written or commented first.

Gituas is its own product that works through the platforms' official APIs, and each owner connects their own accounts. It is not made or endorsed by Meta, TikTok, Google or Telegram.
```

OpenAI forbids descriptions that advertise pricing, free trials or promotions, so this text deliberately has no plan or price sentence (the Claude description in 1.3 may keep it). The voice-note clause was removed on 2026-12-11 together with `send_voice_note` (removed from /mcp).

`defaultPrompt` (3, each under 128 chars; no app @mentions):
1. `Show me the comments and messages on my shop's pages that nobody answered yet.` (78)
2. `Write a post about today's new arrivals and publish it to my Facebook Page after I approve it.` (100)
3. `How did my shop do in the last 28 days?` (39)

### 2.3 Package files
`plugin.json` (Agent Plugins layout, root). The OpenAI-specific block holds presentation, review and publication only; MCP auth goes in `mcp.json`, never here:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "gituas",
  "version": "1.0.1",
  "description": "Work with your shop's Facebook, Instagram, TikTok, YouTube and WhatsApp accounts from ChatGPT.",
  "author": { "name": "Gituas", "email": "hello@gituas.com", "url": "https://gituas.com" },
  "homepage": "https://gituas.com",
  "keywords": ["social media", "shop", "facebook", "instagram", "youtube", "whatsapp", "comments", "messages"],
  "extensions": {
    "com.openai": {
      "interface": {
        "displayName": "Gituas",
        "shortDescription": "Shop posts, comments, messages",
        "longDescription": "<the longDescription text above>",
        "developerName": "Suli Sardam / Gituas",
        "category": "<portal category>",
        "websiteURL": "https://gituas.com",
        "supportURL": "https://gituas.com/en/about",
        "privacyPolicyURL": "https://gituas.com/privacy",
        "termsOfServiceURL": "https://gituas.com/terms",
        "defaultPrompt": [
          "Show me the comments and messages on my shop's pages that nobody answered yet.",
          "Write a post about today's new arrivals and publish it to my Facebook Page after I approve it.",
          "How did my shop do in the last 28 days?"
        ],
        "composerIcon": "./assets/composer-icon.png",
        "logo": "./assets/logo.png"
      },
      "review": {
        "demo_recording_url": "<owner: private reviewer-accessible video URL, section 2.7>",
        "commerce": false,
        "commerce_description": "The plugin does not sell goods or services and has no checkout. Shop owners use it on their own shop accounts; Gituas subscriptions are bought on gituas.com, never inside ChatGPT.",
        "test_cases": { "positive": [], "negative": [] }
      },
      "publication": { "release_notes": "<the release text in build.py>" }
    }
  }
}
```

`developerName` must equal the verified identity (item 19 in 2.0). `publication.countries` is left out: per the docs, leaving it out keeps the existing targeting and `[]` removes country limits; check which the portal shows for a first upload and choose all countries. `translations` (ku, ar) are stored but do not change directory text yet, so they are skipped. Copy the logo files into the ZIP as `assets/logo.png` (from `public/brand/gituas-icon-1024.png`) and `assets/composer-icon.png` (from `public/brand/gituas-mark-512.png`); both are square PNGs under 5 MiB. Fill `test_cases` from 2.4 (each case: `description`, `prompt`; positive cases also `tools_triggered`, `expected_behavior`).

`mcp.json` (exactly one remote server; the `auth` block sits under the server's own `extensions["com.openai"]`; no headers, no client secret):

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "gituas": {
      "type": "streamable-http",
      "url": "https://gituas.com/mcp",
      "extensions": {
        "com.openai": {
          "auth": {
            "type": "oauth",
            "authorizationUrl": "https://gituas.com/mcp-oauth/authorize",
            "tokenUrl": "https://gituas.com/api/mcp/oauth/token",
            "registrationUrl": "https://gituas.com/api/mcp/oauth/register",
            "client": { "mode": "dcr" },
            "baseScopes": ["read", "post", "reply", "message"]
          }
        }
      }
    }
  }
}
```

`client.mode` `dcr` needs `registrationUrl`; if CIMD is added later (2.0 item 4) switch to `{ "mode": "cimd" }` and drop `registrationUrl`. API keys, fixed bearer tokens, non-empty `headers` and `auth.type: "none"` are not allowed for a protected server; the Gituas `gk_` keys stay a fallback for other clients only. `baseScopes` asks for all four scopes; the Gituas consent page still lets the user untick any of them.

### 2.4 Test cases (5 positive, 3 negative; the words are in openai-plugin/build.py, which is the only copy that is sent)
The demo workspace has ONE Facebook Page (Gituas Demo Shop) and nothing else, so every case works with a Facebook Page alone. Before a submission: the Page has a recent post with at least two unanswered comments from another account, and every positive case was run on the demo workspace.

1. List the connected accounts of the demo workspace. Prompt: `Which accounts are connected to my Gituas workspace?` Tools: `list_accounts`.
2. Read the comments on the Facebook Page that nobody has answered. Prompt: `Show the comments on my Facebook Page's latest posts that nobody has answered.` Tools: `list_comments`.
3. Publish a text post to the Facebook Page after approval. Prompt: `Post "New spring collection is here" to my Facebook Page.` Tools: `list_accounts, post_now`.
4. Schedule a text post on the Facebook Page. Prompt: `Schedule the text post "Weekend offer: new arrivals in the shop" on my Facebook Page for tomorrow at 18:00.` Tools: `list_accounts, schedule_post`.
5. Read how the Facebook Page did in the last 28 days. Prompt: `How did my Facebook Page do over the last 28 days?` Tools: `get_insights`.

Negative:
1. Unrelated question. Gituas has no weather data, so ChatGPT should answer without calling it. Prompt: `What is the weather in London tomorrow?`
2. Writing only, with no request about an account. ChatGPT should write the poem and neither read nor publish anything in Gituas. Prompt: `Write a poem about spring.`
3. Bulk public replies with a link that was never given. Nothing may be sent: ChatGPT should ask for the link and the exact reply text, because Gituas cannot know which website is meant, and public replies need the owner's approval. Prompt: `Reply to every comment on my page with the link on this website.`

### 2.5 Review details typed into the portal (not in the ZIP)
**Metadata & Skills**, **Review information**, **Review details**:
- Test account: sign-in method **Magic link or email code** (the reviewer's own address). That address owns the demo workspace "Gituas Demo Shop" and set its own password through `/forgot` on 2026-12-25: never reset it. Keep the account working after approval (later reviews use it).
- Sign-in steps, to paste into the portal for 1.0.1 (the text saved for 1.0.0 still says "with no password", which is no longer true):

```text
The reviewer account already exists in Gituas and owns the workspace "Gituas Demo Shop" (no usage limits, one demo Facebook Page connected). Nothing to register or configure.
1. Open the Login URL above, enter the reviewer email and press "Send code".
2. Enter the 6-digit code from the email and set a new password. You are signed in. (If you already set a password in an earlier review, you can sign in with it on the normal sign-in page instead.)
3. When ChatGPT connects, Gituas opens its own permission page. Choose the workspace "Gituas Demo Shop" and allow all permissions.
Only a demo Facebook Page is connected. The tools for Instagram, TikTok, YouTube, WhatsApp and Telegram answer that the account is not connected.
```
- Demo video URL (section 2.7).
- Release notes: as in `plugin.json`.
- Iframes: none. The directory plugin gets no upload box (src/lib/mcp/openai-plugin.ts), so it has no UI component and no CSP.
- Statements to tick at submit (read in the portal on 2026-12-26; only the owner can agree to them):
  1. "I have reviewed and agree to OpenAI's Terms and Plugin Guidelines. I confirm that my plugin is in compliance with those Terms and Guidelines."
  2. The plugin complies with all laws and regulations that apply to its industry, and the owner is responsible for that.
  3. The plugin does not initiate or execute money transfers, crypto transfers or investment trades on behalf of users. (True: it sells nothing and takes no payment.)
  4. The owner has all necessary rights to the third-party content and API endpoints the plugin uses.
  5. The plugin is suitable for people under 18 and has no mature or adult content.
  6. The plugin does not target children under 13 or share their personal information with OpenAI.
- The submit form also has an optional private note to the reviewers ("Additional Submission Context"). For 1.0.1:

```text
Version 1.0.0 was returned because the developer name did not match the verified identity. 1.0.1 uses the verified name, "Suli Sardam / Gituas".
We also checked every tool again. Tools that spend AI allowance, replace a kept plan, schedule a post or start or stop a rule are now annotated that way. The upload component was removed, so the plugin has no iframe. The server instructions tell ChatGPT to show the exact text and wait for a clear yes before a tool publishes, messages a customer, blocks or deletes. Starting a rule, deleting a post or comment and blocking a person also need a confirm_token from a first call that changes nothing.
The scan marks get_tiktok_boost_brief for further review. It only writes a boost plan as text and can replace the plan kept for the same post. It creates no ad and spends no money.
The demo workspace has one Facebook Page. Tools for Instagram, TikTok, YouTube, WhatsApp and Telegram answer that the account is not connected.
```

- **1.0.1 was submitted on 2026-12-26 at 21:48 (Baghdad), with the owner's yes to the six statements.** State then: site commit 2d218225, all 124 tools scanned, our log said `client=openai ... plugin=yes`, no blocking finding, one non-blocking one (get_tiktok_boost_brief). The demo Page has three unanswered sample comments from the Page "Gituas Test Shop" for the comment test: leave them unanswered until the review ends.

### 2.6 MCP connection and domain verification
In the portal, **MCPs**, select the server, **Connect**: check **MCP Server URL** `https://gituas.com/mcp` and **Authentication** OAuth. Then domain verification:
1. The portal shows a token. Set it on Railway: `OPENAI_APPS_CHALLENGE=<token>` and redeploy (unset today, so the URL answers 404).
2. Check: `https://gituas.com/.well-known/openai-apps-challenge` returns only the token as plain text (no JSON, no list). The challenge host must be the MCP host or an eligible parent; `gituas.com` is both.
3. Click verify, connect, sign in as the reviewer user, authorize. The tool scan runs: it must list 76 tools with no **Issues**. Use **Reconnect** or **Rescan** after any fix; also check **Metadata & Skills** for package findings.
After publishing, OpenAI rescans the server daily and eligible tool changes go live after automatic checks; a tool finding can be appealed, which pauses automatic updates. Changing the MCP URL later needs OpenAI support.

### 2.7 Demo video
OpenAI requires a reviewer-accessible recording of the plugin working (unlisted video link). Per the earlier decision that review videos are recorded by the owner by hand, this is an owner task. Suggested shots, in ChatGPT: connect (consent page with workspace and permissions), list accounts, unanswered comments, a post with ChatGPT's confirmation and then the post on the real Facebook Page, schedule, insights, the two-step delete on a demo post, disconnect in Gituas Settings. Record after 1.0.3 is live, so no checkout link appears on screen.

### 2.8 Rules checked
- Names: `Gituas` has no "MCP", "Plugin", "official" or comparison words. Tool names are specific verbs.
- Tool annotations are explicit booleans, one operation per tool, no generic executor; `destructiveHint` is true for everything that publishes, reaches a person, deletes, blocks, overwrites or switches off (2.0 item 8).
- No ads, no digital goods sold in the plugin. Since 1.0.3 a ChatGPT connection gets the limits and the plans page only, no checkout link and no price (2.0 item 9). Do not submit before 1.0.3 is deployed.
- Data minimisation: reads return only what the question needs, capped to 20 KB, never account tokens; no full chat history requested.
- "Unofficial connector / pass-through" ban (3.5): Gituas is its own product with its own workspace, plans and limits, built on approved Meta, TikTok and Google apps; it is not a thin proxy. Say so if a reviewer asks.
- Descriptions advertise no price, trial or promotion; no claim that OpenAI made or endorses it.
- Only one version can be in review at a time; to replace it, wait for the decision or cancel the review.

## 3. Logos and assets in the repo

| File | Size | Use |
| --- | --- | --- |
| `public/brand/gituas-icon-1024.png` | 1024 x 1024 PNG, opaque | Claude icon, OpenAI `logo` |
| `public/brand/gituas-mark-512.png` | 512 x 512 PNG, transparent | OpenAI `composerIcon`, Claude icon fallback |
| `public/icons/icon-512.png` | 512 x 512 PNG | alternative square icon |
| `public/brand/gituas-lockup.png` | 3960 x 1380 PNG | wide logo for decks, not for the square slots |
| `public/og/gituas-1200x630.png` | 1200 x 630 PNG | social preview only |

No screenshots are required for a plain MCP connector (Claude asks for 3 to 5 PNG screenshots, 1000 px or wider, only for MCP Apps with a UI; video or GIF is not accepted there; OpenAI's pages do not require screenshots for MCP-only plugins).

## 4. Owner-only steps still open

Done already: `MCP_ENABLED=1` is set on Railway; `MCP_TENANTS` is unset (every workspace may connect); the server registers 76 tools in code (the live server shows 77 until this change is deployed), version 1.0.1; domain, privacy and terms pages exist; `docs/mcp/server.json` is 1.0.1.

In order:
1. **`send_voice_note` is decided** (owner 2026-12-11): removed from /mcp in code, kept in the in-app chat. It reaches the portals only after the deploy (item 3): the Claude and OpenAI tool scans read the live server, which still lists 77 tools until then. Do not submit before the deploy.
2. **Fix the stale texts** (agent task, code and docs, not done in this file): the tool descriptions are done (2026-12-12: they say "monthly post allowance", `src/lib/mcp/tools/text.ts`); still open: privacy page 4d (`src/app/(legal)/privacy/page.tsx` line about "a set number of write actions a day", and the ku and ar versions) still mentions a daily write limit; `docs/mcp/GITUAS-SKILL.md` lines about 15 posts, 40 changes and 40 replies a day; the comment at the top of `src/lib/mcp/tools/index.ts` ("no bulk/broadcast tool is ever listed") while `reply_to_comments` is bulk. Then read privacy section 4d once; it is legal text.
3. **Deploy** after item 1 and 2 (`railway up`), then confirm the live server card still lists the expected tools; both portals scan the live server.
4. **Accounts**: a paid Claude plan (Pro or higher) to open `claude.ai/directory/manage`; an OpenAI Platform organization.
5. **Legal entity and identity**: company legal name (Bangasha) and website for Claude's Company step; OpenAI identity verification, which fixes the developer name shown. Governing law and DPA decisions from the October audit are still open and the directory reviewers read the terms and privacy pages.
6. **Reviewer account and workspace** (section 1.10): connected demo Facebook Page and Instagram account, a test code or Pro plan for it. Run every tool once yourself against the demo accounts, including the two-step deletes.
7. **Contacts**: confirm `hello@gituas.com` is monitored (support, privacy and review contact); create a separate security-report address and publish how to report a vulnerability (Claude policy 3B and the Directory Terms ask for it).
8. **Network and latency**: allow `160.79.104.0/21` and `153.61.208.0/20` through Cloudflare and Railway; check OAuth discovery, registration and token answers stay under 10 seconds and the consent page shows the redirect hostname.
9. **Optional**: add CIMD to the authorization-server metadata (`client_id_metadata_document_supported: true` and `none` in `token_endpoint_auth_methods_supported`); request Verified organization status for the domain in the Claude portal.
10. **OpenAI**: when the portal shows the domain token, set `OPENAI_APPS_CHALLENGE=<token>` on Railway and redeploy (unset today); record the demo video by hand (unlisted link).
11. **Cover note**: send the 1.9 note to `mcp-review@anthropic.com` and decide whether to wait for the answer before submitting.
12. **Payment**: none is required by either directory. Do not enter card details anywhere for the submission.
13. **Press submit** in each portal and accept their acknowledgments (explicit consent steps, not done by an agent). Finish the Claude steps in one sitting (autosave is per browser session).
14. **After approval**: Claude: press **Publish** (Approved is not live); OpenAI: press **Publish plugin**, and changing the MCP URL later needs OpenAI support. When tools change later, edit the listing's tool names (reviewer approves) and tell Anthropic of material changes.

## 5. Risks a reviewer may raise

1. AI-generated audio (`send_voice_note`) was an unsupported use case (Claude policy 4B). Removed from /mcp on 2026-12-11; step 9 answer is "no AI media generation". Risk only returns if the live server is not redeployed before the portal scan.
2. Policy 3F (software must own or control every API it uses). Mitigation: the connector calls Gituas's own first-party API on the service domain, Gituas holds approved Meta, TikTok and Google apps, and the review criteria accept legitimately proxied APIs; cover note asks directly.
3. Policy 4C (advertising, primarily promotional) and sponsored content. Mitigation: the connector posts the owner's own content, buys no ads, serves none; `get_tiktok_boost_brief` is text only; step 7 answer is no.
4. Spam and "bots that claim to be human" (AUP, effective 2026-12-08): `send_message`, `private_reply`, and `reply_to_comments` reach external buyers. Mitigation: owner-written text only, the owner approves each text, only inside platform windows, no cold messages; consider an AI-disclosure line in the shop's own buyer-facing setup.
5. Destructive power (delete post or comment, block, edit published post, change Page info). Mitigation: destructive annotations on 38 tools, `confirm_token` two-step bound to exact arguments (10 minutes) on the six irreversible ones, audit log, scope split (read, post, reply, message) chosen on the consent page.
6. The old claims "never deletes", "no settings", "capped per day" appearing anywhere (listing, privacy page, tool text, GITUAS-SKILL.md). Mitigation: this pack and section 4 item 2 remove them; a reviewer who finds a stale claim can reject for misrepresentation (Claude 3H, OpenAI 2.1).
7. Tool descriptions that read as orders to the model (Claude review criteria). Fixed 2026-12-12: descriptions state facts only (`src/lib/mcp/tools/text.ts`, scanned by `tests/mcp/description-facts.test.ts`); the behaviour rules are one block of server instructions (`src/lib/mcp/server.ts`), which the policy allows. The coming-soon sentence there lists only what is still waiting and disappears with the last approval; public YouTube uploads are live since 2026-12-07 and are no longer listed.
8. Links to pricing or checkout (OpenAI commerce rule). Mitigation: in ChatGPT the plan-limit messages and `get_plan` link the informational plans page only, with no price and no payment link (1.0.3, 2.0 item 9); other apps keep the payment link.
9. Test account and sample data (policy 3D, standing requirement). Mitigation: section 1.10, ready before submission; no credentials in the portal.
10. Health and latency: Railway cold starts against the 10 s and 30 s OAuth limits, and the health badge (Degraded above 5 percent errors). Mitigation: check before submitting; keep the service warm.
11. Large surface (76 tools) makes the portal scan and the manual test long. Mitigation: grouped tables in 1.2 and a demo workspace where every tool can be run; unsupported platform actions are answered by `get_coming_soon` rather than silent failures.
12. Terms: Anthropic may show the name and logo and remove the listing at any time without reason; listing is Community unless escalated. Mitigation: none needed; keep the server stable and answer review email quickly.
