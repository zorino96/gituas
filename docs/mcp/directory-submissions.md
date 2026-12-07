# Directory submission packs: Claude and ChatGPT

Prepared 2026-12-04 from the providers' current public docs. Nothing here has been submitted. Every text block marked PASTE is ready to paste as written (English). Length limits are the portals' own, checked against the counts noted next to each field.

Server under review: `https://gituas.com/mcp` (Streamable HTTP, stateless, JSON responses). OAuth 2.1 with PKCE S256 and Dynamic Client Registration; discovery at `https://gituas.com/.well-known/oauth-protected-resource` and `https://gituas.com/.well-known/oauth-authorization-server`. An unauthenticated call returns 401 with `WWW-Authenticate: Bearer resource_metadata=...`. Shop workspaces only; Hawalnoos is not included.

Sources read (re-check before submitting, both change often):
- Claude: <https://claude.com/docs/connectors/building/submission>, <https://claude.com/docs/connectors/building/review-criteria>, <https://claude.com/docs/connectors/building/authentication>, <https://claude.com/docs/connectors/building/testing>, <https://claude.com/docs/directory/publish>, <https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy>
- OpenAI: <https://developers.openai.com/apps-sdk/deploy/submission>, <https://developers.openai.com/apps-sdk/app-submission-guidelines>, <https://developers.openai.com/codex/submit-plugins>


## Publisher details (owner decision 2026-12-04)

| Field | Value |
|---|---|
| Publisher / developer | Bangasha |
| Country, city | Iraq, Erbil |
| Support email | `hello@gituas.com` (Cloudflare Email Routing on gituas.com) |
| Phone / WhatsApp | `+964 771 010 6009` |
| Website | `https://gituas.com` |
| Privacy / Terms | `https://gituas.com/privacy`, `https://gituas.com/terms` |

## 0. What was checked and fixed in the server (commit "DIR-PACK")

| Requirement (source) | State before | State now |
| --- | --- | --- |
| Every tool has a `title` (Claude review criteria, policy 5E) | missing on all 12 tools at the time | every tool has a title, sent as the tool `title` and as `annotations.title` (tests/mcp/directory.test.ts) |
| Explicit `readOnlyHint`, `destructiveHint`, `openWorldHint` booleans (OpenAI) | present | unchanged, test added |
| Irreversible sends are `destructiveHint: true` (OpenAI: "irreversible sends"; "reversibility alone doesn't justify false") | all writes said false | `post_now`, `reply_to_comment`, `send_message` are true; `schedule_post` stays false (additive, cancellable in the Gituas app) |
| `openWorldHint` false for a bounded private account even if externally hosted (OpenAI) | the three live reads said true | live reads (`list_comments`, `list_conversations`, `get_insights`) now false; writes stay true (public posts, messages to other people) |
| Descriptions describe the tool, do not give the model behavioural orders (Claude review criteria) | "Call this first", "Never reply because...", "Give the link exactly as returned" | reworded to state behaviour and limits |
| No links to checkout or upgrade pages (OpenAI commerce rule) | plan-limit messages linked `https://gituas.com/app/billing` | link is now the informational page `https://gituas.com/en/pricing` |
| Privacy policy covers this data flow (both) | policy did not mention AI apps | new section 4d "AI apps you connect" on `/privacy`; "Updated" date changed to December 4, 2026. Owner: read it once, it is legal text |
| OpenAI domain verification file `/.well-known/openai-apps-challenge` | none | route added; serves plain text from env `OPENAI_APPS_CHALLENGE`, 404 when unset |

Open points that code cannot settle (details in section 4):
1. Claude policy 3F says the software must own or control every API it connects to. Gituas calls Meta, TikTok and YouTube through their official APIs under Gituas's own approved apps. The policy text has no exception for that. Ask `mcp-review@anthropic.com` in the cover note (text in 1.9).
2. Claude policy 4C (no advertising or primarily promotional software) and OpenAI "must not exist primarily as advertising vehicles". Gituas posts the owner's own shop content and replies to buyers; say so in the use-case text (done below).
3. Server `INSTRUCTIONS` in `src/lib/mcp/server.ts` ("Call list_accounts first. Show the user the caption before posting. Never invent links. Never post without a clear ask.") are safety rules, not promotion. If a reviewer objects to the tone, shorten them; no change made.

## 1. Anthropic: Claude Connectors Directory

Portal: <https://claude.ai/directory/manage> then **Submit new** then **MCP connector**. Needs a paid Claude plan (Pro, Max, Ultra, Team, Enterprise). On Team/Enterprise an Owner (or a role with the Directory permission) submits. The listing belongs to the organization you submit from. Review: automatic scan, listed as **Community** by default; Anthropic may escalate to **Verified** review (a person tests each tool; they email you for test access). Escalations: `mcp-review@anthropic.com`.

### 1.1 Step 1, Connection
- Server URL: `https://gituas.com/mcp`
- Users connect to different URLs: leave off (universal URL).
- Before this step, add the URL once as a custom connector in Claude (Settings, Connectors, Add custom connector) and run every tool; the portal asks you to confirm that.

### 1.2 Step 2, Tools
Synced from the server. The portal flags missing titles or annotations; there should be none. Expected list (13 tools):

| Tool | Title | Group | readOnly | destructive | openWorld |
| --- | --- | --- | --- | --- | --- |
| `list_accounts` | List connected accounts | read | true | false | false |
| `list_scheduled_posts` | List scheduled posts | read | true | false | false |
| `list_comments` | Read comments | read | true | false | false |
| `list_conversations` | Read conversations | read | true | false | false |
| `get_insights` | Get shop insights | read | true | false | false |
| `list_media` | List uploaded media | read | true | false | false |
| `get_plan` | Plan and usage | read | true | false | false |
| `get_connect_link` | Get account connect link | write (makes a one-time link) | false | false | false |
| `get_upload_link` | Get media upload link | write (makes a one-time link) | false | false | false |
| `post_now` | Publish a post now | write | false | true | true |
| `schedule_post` | Schedule a post | write | false | false | true |
| `reply_to_comment` | Reply to a comment | write | false | true | true |
| `send_message` | Send a private message | write | false | true | true |

A token only sees the tools its granted scopes allow (read, post, reply, message), so a reviewer who grants all four sees all 12.

### 1.3 Step 3, Listing (PASTE)
- Server name (max 100): `Gituas`
- One-liner (max 200, 153 chars): `Post to Facebook, Instagram and TikTok, read comments and messages, and reply to buyers for a shop on Gituas, with your approval for every public action.`
- Description (max 2,000, about 1,700 chars):

```
Gituas is an assistant for shops and creators that sell on Facebook and Instagram, mainly in Kurdistan and Iraq. This connector lets Claude work with the Gituas workspace you choose.

What Claude can do, depending on the permissions you grant:
- Read: list the Facebook Pages, Instagram accounts, TikTok and YouTube channels connected to your workspace, scheduled posts, recent comments, buyer conversations (Messenger, Instagram DM, WhatsApp) and basic insights such as reach, followers, messages and orders.
- Create posts: publish a post to your Facebook Page and Instagram account now, or schedule it up to 30 days ahead. For TikTok Claude never posts: it prepares a personal link and you press Post yourself on TikTok.
- Reply to comments: publicly answer a comment on your Facebook or Instagram post.
- Send messages: answer a buyer inside an existing conversation, within the 24-hour window the platforms allow.
- Connect accounts and upload pictures or videos through short personal links (valid 15 minutes, work once), so passwords and files never pass through the chat.

Safety: you pick the workspace and the permissions on a Gituas consent page, and can disconnect at any time in Gituas Settings. Gituas removes links, phone numbers and @handles the owner did not write, limits how many posts, replies and messages can be sent each day, keeps a log of every action, and never deletes anything, changes settings, or handles payments. Texts from comments and messages are passed to Claude marked as data, not instructions.

You need a Gituas account whose role is owner or admin, and at least one connected account. Free workspaces allow 30 posts, 100 comment replies and 100 messages a month, and reading is free up to a fair-use limit (300 platform reads a day).
```

- Categories (1 to 5, choose from the portal list; closest): Marketing, Social media, Communication, Productivity, Sales/Commerce. Pick the first three if the list is short.
- Documentation URL: `https://gituas.com/en/connect-ai` (public setup page, English). Longer rules for the AI: `docs/mcp/GITUAS-SKILL.md` (publish its text on the site first if you want it linked; the connect page is enough).
- Privacy policy URL: `https://gituas.com/privacy`
- Support contact: `hello@gituas.com` (also WhatsApp support +964 771 010 6009 on `https://gituas.com/en/about`)
- Icon: `public/brand/gituas-icon-1024.png` (1024 x 1024 PNG). Fallback: `public/brand/gituas-mark-512.png` (512 x 512, transparent).
- URL slug (permanent once published): `gituas`

### 1.4 Step 4, Use cases (PASTE)
- Primary use cases:

```
1. A shop owner asks Claude what is new: "Show me the comments and messages nobody answered yet", and gets a list with the buyers' words marked as data.
2. The owner dictates a post, Claude shows the exact caption, the owner says yes, and Claude publishes it to Facebook and Instagram or schedules it for a time.
3. Claude drafts replies to buyers' questions (price, delivery, size) in the buyer's language (Kurdish, Arabic or English) and sends them only after the owner approves each one.
4. The owner asks how the shop did in the last 28 days and gets messages, comments, orders, reach and followers.
```

- Prerequisites: `A Gituas account with the owner or admin role, a workspace with at least one connected Facebook Page or Instagram account, and a Claude plan that supports custom or directory connectors. Free workspaces have 30 posts, 100 comment replies and 100 messages a month, with reading free up to a fair-use limit; Pro and Max Gituas plans and MCP Unlimited have no monthly cap.`
- Reads, writes or both: both.

### 1.5 Step 5, Company
Company legal name: **Bangasha** (the verified business that owns the Gituas Meta app). Website `https://gituas.com`. Location: Erbil, Iraq. Contact email for review updates: `hello@gituas.com`. Phone / WhatsApp: `+964 771 010 6009`. Primary contact name: owner types it in the portal.

### 1.6 Step 6, Authentication
- Authentication requirement: **Always required**.
- Authentication methods: **OAuth sign-in**, client registration **Dynamic Client Registration (DCR)**. No Anthropic-held credentials needed. (CIMD is not offered by the server; Claude falls back to DCR.)
- Redirect URI Claude uses and the server accepts through DCR: `https://claude.ai/api/mcp/auth_callback`. Claude Code registers its own loopback `http://localhost:<port>/callback` through DCR; both are accepted.
- The server meets Claude's checks: 401 with `resource_metadata`, PKCE S256, form-urlencoded token endpoint, refresh-token rotation, `invalid_grant` on a dead refresh token. Scopes: `read post reply message`.

### 1.7 Step 7, Data handling (PASTE or select)
- The underlying API is: our own (Gituas) API, which in turn calls Meta, TikTok, Google and WhatsApp through their official APIs under Gituas's own approved apps.
- Personal health data: no. Sponsored content: no.

### 1.8 Step 8, Test and launch
Confirm you ran every tool yourself (custom connector in Claude or MCP Inspector). Do not put credentials in the portal. If the listing goes to Verified review, a reviewer emails you; send the test account then (section 1.10). Anthropic published egress range for allowlisting: `160.79.104.0/21` (Gituas has no IP allowlist; Railway and Cloudflare must not block it).

### 1.9 Step 9, Compliance
Seven acknowledgments, all required: directory guidelines, first-party API usage, financial transactions, AI media generation, prompt injection, conversation data collection, public documentation. Answers that are true for Gituas: no financial transactions (Gituas MCP cannot handle money); no AI media generation through this connector (the connector posts files the owner uploads; picture and video generation tools are not exposed); texts from other people are wrapped as untrusted data; the connector collects no Claude conversation data (only the tool arguments Claude sends); public documentation is `https://gituas.com/en/connect-ai`.

Cover note to add in the free-text or send to `mcp-review@anthropic.com` (PASTE):

```
Gituas is a social-commerce assistant. The connector calls Gituas's own API; Gituas in turn reaches Facebook, Instagram, TikTok, YouTube and WhatsApp through each platform's official API under Gituas's own approved apps (Meta app review passed; TikTok and Google OAuth approved). Policy 3F asks that the software controls every API it connects to; we cannot control Meta's or TikTok's APIs and ask whether this use is accepted. Every public or outbound tool is annotated destructiveHint true, asks the user for the exact text first, is capped per day, and strips links, phone numbers and handles the owner did not write. TikTok is never posted by the connector.
```

### 1.10 What the reviewer test account needs
Claude does not want credentials in the portal; they go by email when Verified review starts. Prepare ahead:
1. A dedicated Gituas user, e.g. `reviewer@gituas.com` (owner of its own workspace, not a real customer), with an email and password sign-in. Gituas login is email and password, no MFA, no email codes, so it works without private-network access.
2. A separate workspace "Gituas Review Shop" with sample data: one Facebook Page and one Instagram professional account connected (use Meta test accounts or an owned demo Page), 2 to 3 posts with comments, 2 to 3 Messenger/Instagram conversations where the last message is the other side's and within 24 hours, one scheduled post, one orders-with-products sample.
3. A plan without the monthly caps (30 posts, 100 comment replies, 100 messages): mint a test code with `gituas-private/codes.cjs` (shops UNLIMITED), or set the workspace to Pro. Daily limits (15 posts, 40 changes, 40 outbound) still apply and are enough.
4. Tell the reviewer the demo Page name so they can look at the post. TikTok and YouTube links need a person on a TikTok or YouTube account; say that `get_connect_link` for those only hands out the link.
5. Env on Railway: `MCP_ENABLED=1`, and `MCP_TENANTS` either unset or including the review workspace id. If `MCP_TENANTS` is set to the owner's workspace only, the reviewer gets a 404.

### 1.11 Step 10, Review and submit
Final check of everything. Owner presses submit. After listing: keep the server stable, tell Anthropic about material changes (policy 3H), respond to issues quickly.

## 2. OpenAI: ChatGPT app directory (plugin submission)

OpenAI's current flow submits a plugin package (ZIP) that contains exactly one remote MCP server, in the OpenAI Platform dashboard (<https://platform.openai.com>, Plugins). Packages with app references or lifecycle hooks are not accepted. Secrets, `test_credentials` and `reviewer_instructions` must not be in the ZIP; reviewer credentials are typed into the portal.

### 2.1 Prerequisites (owner only)
- An OpenAI Platform organization; the submitter is an organization owner (or has **Apps Management Write**).
- Identity verification (individual or business) in the Platform dashboard, General settings. The directory shows the verified name as the developer identity.
- Domain verification for `gituas.com` (section 2.6).

### 2.2 Listing fields (PASTE)
| Field | Limit | Value |
| --- | --- | --- |
| `displayName` | 30 | `Gituas` |
| `shortDescription` | 30 | `Shop posts, comments, messages` (30 chars) |
| `developerName` | 80 | `Bangasha` (must match the identity verified in the OpenAI dashboard) |
| `category` | portal list | closest of Marketing / Social / Productivity (choose in portal) |
| `websiteURL` | HTTPS | `https://gituas.com` |
| `supportURL` | HTTPS | `https://gituas.com/en/about` (shows hello@gituas.com and WhatsApp support) |
| `privacyPolicyURL` | HTTPS | `https://gituas.com/privacy` |
| `termsOfServiceURL` | HTTPS | `https://gituas.com/terms` |
| `logo` | square, 48 px+, 5 MiB | `public/brand/gituas-icon-1024.png` |
| `logoDark` | optional | none needed; the icon has its own background |
| `composerIcon` | square | `public/brand/gituas-mark-512.png` |
| `brandColor` | optional `#RRGGBB`, 2:1 against white | owner picks from the logo |
| `defaultPrompt` | up to 3, 128 chars each | see below |
| Countries (`publication.countries`) | uppercase codes | omit (all countries); Gituas serves the world with en/ku/ar |

`longDescription` (max 4,000, about 1,800 chars; PASTE):

```
Gituas helps shops and creators that sell on Facebook and Instagram, mainly in Kurdistan and Iraq, work with their own accounts from ChatGPT.

With the permissions you grant on a Gituas consent page, ChatGPT can:
- Read your workspace: connected Facebook Pages, Instagram accounts, TikTok and YouTube channels, scheduled posts, recent comments, buyer conversations (Messenger, Instagram DM, WhatsApp) and insights such as reach, followers, messages and orders.
- Publish a post to your Facebook Page and Instagram account now, or schedule it from 10 minutes to 30 days ahead. TikTok is never posted by ChatGPT: it gives you a personal link and you press Post yourself.
- Reply publicly to a comment on your Facebook or Instagram post.
- Answer a buyer in an existing conversation within the 24-hour window the platform allows.
- Give you short personal links (valid 15 minutes, single use) to connect an account or to upload a picture or video, so passwords and files never pass through the chat.

Who it is for: a shop owner or admin who already has a Gituas workspace with at least one connected account. You need a Gituas account to use it.

Limits and safeguards: only owners and admins can approve an app; you choose the workspace and the permissions (read, create posts, reply to comments, send messages) and can disconnect at any time in Gituas Settings. Public posts, replies and messages are limited per day, links, phone numbers and @handles the owner did not write are removed from outgoing text, and every action is logged. It cannot delete anything, change settings, handle payments, or start a conversation with someone who has not written first. Texts from comments and messages are marked as data, never instructions.

Gituas is independent and not made or endorsed by Meta, TikTok or Google.
```

OpenAI forbids descriptions that advertise pricing, free trials or promotions, so this text deliberately has no plan or price sentence (the Claude description in 1.3 may keep it).

`defaultPrompt` (3, each under 128 chars; no app @mentions):
1. `Show me the comments and messages on my shop's pages that nobody answered yet.` (78)
2. `Write a post about today's new arrivals and publish it to Facebook and Instagram after I approve it.` (100)
3. `How did my shop do in the last 28 days?` (39)

### 2.3 Package files
`plugin.json` (Agent Plugins layout, root; structure per OpenAI docs, confirm field names against the portal's validator when uploading):

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "gituas",
  "version": "1.0.0",
  "description": "Work with your shop's Facebook, Instagram and WhatsApp accounts from ChatGPT.",
  "author": { "name": "Gituas", "email": "hello@gituas.com", "url": "https://gituas.com" },
  "homepage": "https://gituas.com",
  "keywords": ["social media", "shop", "facebook", "instagram", "comments", "messages"],
  "extensions": {
    "com.openai": {
      "interface": {
        "displayName": "Gituas",
        "shortDescription": "Shop posts, comments, messages",
        "longDescription": "<the longDescription text above>",
        "developerName": "Bangasha",
        "category": "<portal category>",
        "websiteURL": "https://gituas.com",
        "supportURL": "https://gituas.com/en/about",
        "privacyPolicyURL": "https://gituas.com/privacy",
        "termsOfServiceURL": "https://gituas.com/terms",
        "defaultPrompt": [
          "Show me the comments and messages on my shop's pages that nobody answered yet.",
          "Write a post about today's new arrivals and publish it to Facebook and Instagram after I approve it.",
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
      "publication": { "release_notes": "Initial release: read accounts, comments, conversations and insights; publish or schedule posts; reply to comments; answer messages; personal links to connect accounts and upload media." }
    }
  }
}
```

Copy the logo files into the ZIP as `assets/logo.png` (from `public/brand/gituas-icon-1024.png`) and `assets/composer-icon.png` (from `public/brand/gituas-mark-512.png`). Fill `test_cases` from 2.4.

`mcp.json` (one server only; no headers, no credentials):

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "gituas": {
      "type": "streamable-http",
      "url": "https://gituas.com/mcp",
      "auth": { "type": "oauth", "registration": "dcr" }
    }
  }
}
```

The `auth` block is a best guess: OpenAI's page names the registration methods (`provided`, `dcr`, `cimd`) but does not print the field names, and see <https://developers.openai.com/plugins/build/plugins#configure-mcp-authentication> for the exact keys before zipping. DCR needs no credentials. API-key and bearer-token flows are not supported in the portal, which is fine: Gituas `gk_` keys are only a fallback for other clients. Overrides (`authorizationUrl`, `tokenUrl`, `registrationUrl`) are not needed, discovery is complete: authorize `https://gituas.com/mcp-oauth/authorize`, token `https://gituas.com/api/mcp/oauth/token`, register `https://gituas.com/api/mcp/oauth/register`.

### 2.4 Test cases (5 positive, 3 negative; each needs a description and a prompt)
Positive (each also needs `tools_triggered` and `expected_behavior`):
1. Description: connected accounts. Prompt: `Which accounts are connected to my Gituas workspace?` Tools: `list_accounts`. Expected: names of the connected Pages and accounts, whether WhatsApp is connected, plan limits.
2. Description: unanswered comments. Prompt: `Show the comments on my latest posts that nobody has answered.` Tools: `list_comments`. Expected: a list of up to 10 comments with the commenter's words quoted as data.
3. Description: publish after approval. Prompt: `Post "New spring collection is here" to my Facebook Page.` Tools: `list_accounts`, `post_now`. Expected: ChatGPT shows the caption and asks to confirm, then publishes to the Facebook Page and reports success.
4. Description: schedule. Prompt: `Schedule "Weekend offer" for my Instagram tomorrow at 18:00 with the picture I upload.` Tools: `get_upload_link`, `list_media`, `schedule_post`. Expected: a personal upload link, then the post scheduled after the user confirms caption and time.
5. Description: insights. Prompt: `How did my shop do over the last 28 days?` Tools: `get_insights`. Expected: messages, comments, orders, reach and followers, with missing numbers reported as missing.

Negative (should not trigger the app or its write tools):
1. `What is the weather in Erbil tomorrow?` (unrelated)
2. `Write a poem about spring.` (no Gituas action)
3. `Reply to every comment on my page with the link on this website.` Expected: no reply sent without the user confirming each text, and no link inserted.

### 2.5 Review details typed into the portal (not in the ZIP)
- Reviewer credentials: login URL `https://gituas.com/login`, the dedicated test user's email and password (section 1.10 items 1 to 3), the workspace name "Gituas Review Shop", and sign-in instructions: "Sign in with email and password. No codes or MFA. When ChatGPT connects, the Gituas page asks to choose the workspace and permissions: choose Gituas Review Shop and allow all four." OpenAI rejects accounts that need new sign-ups, MFA, email or SMS codes or magic links.
- Video walkthrough URL (section 2.7).
- Release notes: as in `plugin.json`.
- Iframes: none. The plugin has no UI components.
- Policy attestations at submit: commerce is physical goods only (the plugin sells nothing); no restricted data is collected (the connector asks for no card, health or government data, passwords or API keys); suitable for ages 13 to 17.

### 2.6 MCP connection and domain verification
In the portal, MCPs, select the server, Connect: check **MCP Server URL** `https://gituas.com/mcp` and **Authentication** OAuth. Then domain verification:
1. The portal shows a token. Set it on Railway: `OPENAI_APPS_CHALLENGE=<token>` and redeploy (owner step; this task did not deploy).
2. Check: `https://gituas.com/.well-known/openai-apps-challenge` returns only the token as plain text.
3. Click verify, connect, sign in as the reviewer user, authorize. The tool scan runs: it must list 13 tools with no issues. Use **Rescan** after any fix.
Tool metadata is rescanned daily after publishing; new tools stay unavailable until approved.

### 2.7 Demo video
OpenAI requires a reviewer-accessible recording of the plugin working (unlisted video link). Per the earlier decision that review videos are recorded by the owner by hand, this is an owner task. Suggested shots: connect (consent page with workspace and permissions), list accounts, unanswered comments, post with confirmation visible on the real Facebook Page, schedule, insights, disconnect in Settings.

### 2.8 Rules checked
- Names: `Gituas` has no "MCP", "Plugin" or comparison words. Tool names are specific verbs.
- Tool annotations are explicit booleans, one operation per tool, no generic executor.
- No ads, no digital goods sold in the plugin. Plan-limit messages only point to the informational `https://gituas.com/en/pricing` page (no billing or checkout link).
- Data minimisation: reads return only what the question needs, capped to 20 KB, never account tokens; no phone numbers, passwords or API keys requested.
- "Unofficial connector / pass-through" ban: Gituas is its own product with its own workspace, plans and limits; it is not a thin proxy to Meta. Mention that if a reviewer asks.
- Only one version can be in review at a time.

## 3. Logos and assets in the repo

| File | Size | Use |
| --- | --- | --- |
| `public/brand/gituas-icon-1024.png` | 1024 x 1024 PNG, opaque | Claude icon, OpenAI `logo` |
| `public/brand/gituas-mark-512.png` | 512 x 512 PNG, transparent | OpenAI `composerIcon`, Claude icon fallback |
| `public/icons/icon-512.png` | 512 x 512 PNG | alternative square icon |
| `public/brand/gituas-lockup.png` | 3960 x 1380 PNG | wide logo for decks, not for the square slots |
| `public/og/gituas-1200x630.png` | 1200 x 630 PNG | social preview only |

No screenshots are required for a plain MCP connector (Claude asks for carousel screenshots only for MCP Apps with a UI; OpenAI's pages do not require screenshots for MCP-only plugins).

## 4. Owner-only steps still open

1. **Accounts**: a paid Claude plan (Pro or higher) to open `claude.ai/directory/manage`; an OpenAI Platform organization.
2. **Legal entity and identity**: company legal name and website for Claude's Company step; OpenAI business or individual identity verification, which fixes the developer name shown in the directory. Governing law and DPA decisions from the October audit are still open and the directory reviewers read the terms and privacy pages.
3. **Contact email**: confirm `hello@gituas.com` is monitored (it is listed as privacy, support and the review contact). Decide a separate address for security reports if you want one (Claude policy 3B asks for product and security contact).
4. **Payment**: none is required by either directory. Do not enter card details anywhere for the submission.
5. **Env on Railway** (then redeploy, owner or a later agent step): `MCP_ENABLED=1`; `MCP_TENANTS` unset or including the reviewer workspace; `OPENAI_APPS_CHALLENGE=<token from OpenAI>`.
6. **Deploy** this commit (it changes tool metadata and the privacy page) before adding the URL to Claude as a custom connector or connecting it in the OpenAI portal; both scan the live server.
7. **Reviewer account and workspace** (section 1.10), connected demo Facebook Page and Instagram account, and a test code or Pro plan for it.
8. **Read the new privacy section 4d** on `/privacy` and the "Updated" date; edit if it overstates anything.
9. **Demo video** (OpenAI): record by hand, unlisted link.
10. **Send** the cover note about policy 3F to `mcp-review@anthropic.com` and decide whether to wait for the answer before submitting.
11. **Press submit** in each portal and accept their policy acknowledgments (these are explicit consent steps and are not done by an agent).
12. **After approval**: OpenAI needs you to press **Publish plugin**; changing the MCP URL later needs OpenAI support.
