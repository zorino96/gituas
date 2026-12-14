# Muse Connector Platform (Meta): submission pack

Prepared 2026-12-14 from https://platform.muse.ai/docs and /policies (effective 2026-12-01). Submit at https://platform.muse.ai/submissions.
The owner signs in, accepts the terms, gives the business evidence and presses Submit. Publisher details, icon and OAuth facts: `directory-submissions.md`.

## Rules that shape what we submit
- 1.1 Muse must be able to finish every task. TikTok is only prepared (the owner presses Post on TikTok), so the 5 TikTok tools are left out.
- Policies, Data extraction: no collecting or exporting people's connections. `list_whatsapp_phone_contacts` is left out.
- Policies, Bulk messaging: no broadcasts. We submit none. `reply_to_comments` only answers people who commented on the owner's own post; say so openly.
- Never write "first" or imply that Meta endorses Gituas.
- Our server lists all 76 tools; say in the form that 6 are not submitted. If the form cannot leave tools out, hide them for the Muse client first.

## 5.1 Overview (PASTE)
Name: Gituas. One line: `Answer buyers, reply to comments and publish posts for a shop on Facebook, Instagram, WhatsApp and YouTube.`

```
Gituas helps small shops that sell through social media, mainly in Iraq and the Kurdistan Region, in Kurdish, Arabic and English. With this connector Muse can read the comments and messages nobody answered, reply to them, publish or schedule posts, send WhatsApp templates and order notices, and report how the shop did.

Better than the browser: one request covers several accounts. "Show me which buyers are still waiting on Facebook, Instagram and WhatsApp" returns one list, and the approved answers go out through each platform's official API, with the result of each one reported back. In a browser the owner opens several inboxes one after another.

Who can use it: the owner or an admin of a Gituas workspace with at least one connected account. Free plan: 30 posts, 100 comment replies and 100 messages a month; paid plans have no count limit. Private messages follow each platform's own reply window. No broadcasts, no payments and no ads: it messages only people who wrote to the shop or commented on its posts first, one person at a time.
```


Use cases:
1. "Who is still waiting for an answer?" then "Tell the second one the price is 25,000 dinars": list_comments, list_conversations, reply_to_comment, send_message.
2. "Post this picture on Facebook and Instagram tomorrow at 6": get_upload_link, list_media, schedule_post, list_scheduled_posts.
3. "Tell this buyer the order is on its way": list_whatsapp_templates, send_order_notice, get_message_status.
4. "How did the shop do this month?": get_insights, get_post_insights, get_youtube_video_stats.

## 5.3 Data questionnaire (PASTE, matches /privacy 4d)
- Data: connected account names, scheduled posts, comments, conversations and statistics of the owner's own accounts, limited to the scopes the owner grants (read, post, reply, message). Passwords and account tokens are never returned.
- Read only: the owner can grant `read` alone.
- Stored for the connection: app name, scopes, last use, one-way hashes of the tokens. Access tokens last 1 hour, refresh tokens 30 days.
- Kept for each action: app, tool, time and result, in the workspace's activity log.
- Revoking: Settings, Connected AI apps; tokens stop at once. Revocation endpoint exists.
- Data is not sold. Processors are listed in section 5 of https://gituas.com/privacy. Answer retention questions only from that page.

## 5.4 Connection
- Endpoint https://gituas.com/mcp (production, streamable HTTP, MCP). OAuth 2 authorization code with PKCE S256.
- Authorize https://gituas.com/mcp-oauth/authorize, token https://gituas.com/api/mcp/oauth/token, revoke https://gituas.com/api/mcp/oauth/revoke, dynamic registration https://gituas.com/api/mcp/oauth/register. Scopes: read post reply message.
- If the form wants a fixed client id and secret: register a client with Muse's redirect address (client_secret_post is supported). The owner pastes the secret.

## 5.4 / 5.6 Tools: 70 submitted (27 Read, 8 Write, 35 Sensitive write)
A sensitive write asks every time. Anything public, sent to a person, deleted or overwritten is marked sensitive.

| Tool | What | Class |
| --- | --- | --- |
| `list_accounts` | List connected accounts | Read |
| `list_scheduled_posts` | List scheduled posts | Read |
| `list_comments` | Read comments | Read |
| `list_conversations` | Read conversations | Read |
| `get_insights` | Get shop insights | Read |
| `list_media` | List uploaded media | Read |
| `get_plan` | Plan and usage | Read |
| `get_coming_soon` | What is coming soon | Read |
| `get_connect_link` | Get account connect link | Write |
| `get_upload_link` | Get media upload link | Write |
| `post_now` | Publish a post now | Sensitive write |
| `schedule_post` | Schedule a post | Sensitive write |
| `reply_to_comment` | Reply to a comment | Sensitive write |
| `reply_to_comments` | Reply to many comments | Sensitive write |
| `hide_comment` | Hide or show a comment | Write |
| `send_message` | Send a private message | Sensitive write |
| `private_reply` | Send a private message to a commenter | Sensitive write |
| `list_facebook_posts` | List the Facebook Page's posts | Read |
| `get_page_info` | Facebook Page info | Read |
| `get_messenger_profile` | Messenger welcome, menu and quick questions | Read |
| `get_page_signals` | Shares, mentions and reviews of the Page | Read |
| `react_to_message` | React to a customer's message | Sensitive write |
| `send_typing_or_seen` | Show typing or seen in a chat | Write |
| `edit_facebook_post` | Edit a published Facebook post | Sensitive write |
| `delete_facebook_post` | Delete a published Facebook post | Sensitive write |
| `set_messenger_profile` | Set the Messenger welcome, menu and quick questions | Sensitive write |
| `update_page_info` | Change the Facebook Page info | Sensitive write |
| `block_page_user` | Block or unblock a person on the Page | Sensitive write |
| `like_page_comment` | Like a comment as the Page | Write |
| `edit_page_comment` | Edit the Page's own comment | Sensitive write |
| `post_facebook_geo` | Post on Facebook for chosen countries only | Sensitive write |
| `get_post_insights` | How the Instagram posts did | Read |
| `get_ice_breakers` | Instagram quick questions and menu | Read |
| `list_instagram_mentions` | Posts that tagged the Instagram account | Read |
| `get_instagram_story_insights` | Instagram Story numbers | Read |
| `get_instagram_best_time` | When Instagram followers are online | Read |
| `get_instagram_profile` | Instagram profile and bio check | Read |
| `set_ice_breakers` | Set Instagram quick questions | Sensitive write |
| `set_persistent_menu` | Set the Instagram chat menu | Sensitive write |
| `post_instagram` | Publish an Instagram photo, Reel or Story with options | Sensitive write |
| `comment_on_instagram_post` | Comment on an own Instagram post | Sensitive write |
| `set_instagram_comments` | Turn comments on or off for a post | Sensitive write |
| `delete_instagram_comment` | Delete an Instagram comment | Sensitive write |
| `reply_to_instagram_mention` | Reply to an Instagram mention | Sensitive write |
| `get_whatsapp_ice_breakers` | WhatsApp quick questions and commands | Read |
| `get_shop_location` | Shop map pin | Read |
| `list_whatsapp_templates` | List WhatsApp templates | Read |
| `get_order_notices` | Automatic order notices | Read |
| `get_whatsapp_profile` | WhatsApp business profile | Read |
| `get_whatsapp_health` | WhatsApp number health and limits | Read |
| `get_whatsapp_analytics` | WhatsApp message and billing statistics | Read |
| `get_message_status` | WhatsApp delivery status of sent messages | Read |
| `set_whatsapp_ice_breakers` | Set WhatsApp quick questions | Sensitive write |
| `set_shop_location` | Set the shop map pin | Sensitive write |
| `send_shop_location` | Send the shop location on WhatsApp | Sensitive write |
| `create_whatsapp_template` | Create a WhatsApp template | Write |
| `edit_whatsapp_template` | Edit a WhatsApp template | Sensitive write |
| `delete_whatsapp_template` | Delete a WhatsApp template | Sensitive write |
| `send_whatsapp_template` | Send a WhatsApp template | Sensitive write |
| `set_order_notices` | Set automatic order notices | Sensitive write |
| `send_order_notice` | Send a WhatsApp order notice | Sensitive write |
| `request_whatsapp_phone` | Ask a customer for their number | Sensitive write |
| `send_whatsapp_interactive` | Send a WhatsApp list, link button or location request | Sensitive write |
| `send_whatsapp_extra` | Send a WhatsApp contact card, sticker, reaction or quoted reply | Sensitive write |
| `block_whatsapp_user` | Block or unblock a WhatsApp customer | Sensitive write |
| `create_whatsapp_qr` | Make a WhatsApp chat QR code | Write |
| `set_whatsapp_profile` | Edit the WhatsApp business profile | Sensitive write |
| `get_youtube_video_stats` | How the YouTube videos did | Read |
| `set_youtube_thumbnail` | Set a YouTube video's thumbnail | Write |
| `post_youtube` | Upload a video to YouTube with options | Sensitive write |

Not submitted: `list_whatsapp_phone_contacts`, `get_tiktok_boost_brief`, `get_tiktok_creator_info`, `list_tiktok_posts`, `get_tiktok_post_status`, `post_tiktok`.

## Still needed
1. Owner: sign in, terms, business evidence for Bangasha (name must match the website), submit.
2. Test account that stays alive: its own user with e-mail and password (no codes), a workspace without limits, the demo Page, a professional Instagram, sample comments and messages, a WhatsApp number if possible. Every submitted tool must work in it.
3. A security contact address, and a person named for maintenance.
4. Our Meta app data may be used only as its App Review allows; read the Muse Terms on data sharing before accepting.
