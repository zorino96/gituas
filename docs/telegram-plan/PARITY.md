# Telegram parity matrix (2026-12-21)

Owner rule: everything a platform API allows goes into BOTH the app and MCP (and the owner chat). Where the Telegram Bot API cannot do it, we say so and show "coming soon" (`get_coming_soon`). Sources: scouts of publish, messaging, agents (repo state at commit e5bd7bd) and the Bot API pages https://core.telegram.org/bots/api , https://core.telegram.org/bots/features , https://core.telegram.org/bots/faq , https://core.telegram.org/bots/webhooks .

Legend per platform column: Y = has it, n = does not, p = partly, - = not applicable. "TG now" = state after phase 1 (inbox bot only). Verdict: **build** (task id in PLAN-2.md), **already** (phase 1 done), **impossible** (reason + doc), **later** (possible, deliberately not in this plan, reason). Items marked (unverified) were not confirmed on the official pages by the scouts: re-check on a real bot before shipping that sentence.

## A. Connect, account, safety

| # | Feature | FB | IG | WA | TT | YT | TG now | TG plan | Verdict |
|---|---------|----|----|----|----|----|--------|---------|---------|
| 1 | Connect an account | OAuth | OAuth | embedded signup | OAuth | OAuth | paste BotFather token (3 short steps) | full tutorial + consent line + copy buttons (TP5, TP10) | build |
| 2 | Step by step connect guide in the app | Y (connect steps) | Y | Y | Y | Y | 3 lines only | 6-part guide en/ckb/ar on Telegram page, chat card, MCP hub (TP5, TP10, TP25, TP32, TP34) | build |
| 3 | Disconnect + forget stored messages | Y | Y | Y | Y | Y | already (`disconnectTelegramAction`) | also removes channels, posts, Business link (TP7) | already + build |
| 4 | Several accounts per platform + plan cap | Y (2/5/15) | Y | n | Y | Y | one bot per store, not counted | keep one bot per store (Telegram allows many bots, we choose one); channels capped by constant MAX_TG_CHANNELS=5 per store, plan cap is an OWNER DECISION (blocker) | build (constant) / later (plan cap) |
| 5 | Settings > Connections row + status | Y | Y | Y (own card) | Y | Y | none | row with bot name, health, disconnect, link to guide (TP25) | build |
| 6 | Connection health (token valid, webhook ok) | Y (check_everything) | Y | Y (get_whatsapp_health) | Y | Y | none | getMe + getWebhookInfo, token-revoked (401) state, auto re-set webhook (TP11, TP25) | build |
| 7 | "Turn your bot on" activation card + coach | Y | Y | Y | - | - | missing (TG-only store not counted) | TP15 | build |
| 8 | Today / assistant state "connected?" | Y | Y | Y | Y | Y | TG-only workspace looks unconnected | TP15, TP25 (Today tile) | build |
| 9 | Team roles on every action | Y | Y | Y | Y | Y | already (actions use `can`) | same in all new actions | already + build |
| 10 | Data deletion on platform request | Y (Meta callback) | Y | - | - | - | none | Telegram has no deletion callback (n/a); owner disconnect + `/revoke` is the path | impossible (no callback exists) |

## B. Inbox (messages)

| # | Feature | FB | IG | WA | TT | YT | TG now | TG plan | Verdict |
|---|---------|----|----|----|----|----|--------|---------|---------|
| 11 | Receive buyer text | Y | Y | Y | - | - | already | - | already |
| 12 | Receive photos, documents | Y | Y | Y | - | - | already (stored, caps 5/15 MB) | - | already |
| 13 | Receive voice notes + transcribe | Y | Y | Y | - | - | already | - | already |
| 14 | Receive video, sticker, location, contact | p | p | Y | - | - | placeholder text only | store video (download cap 20 MB, getFile limit https://core.telegram.org/bots/api#getfile), sticker emoji, location as map text, contact name+phone (TP13) | build |
| 15 | Edited messages by buyer | n | n | n | - | - | ignored | update unanswered row, otherwise ignore (TP13) | build |
| 16 | Owner reply (text) from Gituas | Y | Y | Y | - | - | already (starts 30 min bot rest) | - | already |
| 17 | Owner sends picture / video / file / voice | Y | Y | Y | - | - | missing | TP16 (sendPhoto/Video/Document/Voice, https://core.telegram.org/bots/api#sendphoto ) | build |
| 18 | Owner sends buttons / quick replies | Y | Y | Y (buttons) | - | - | bot only | owner picks quick replies and URL buttons in thread (TP16, TP21) | build |
| 19 | Owner sends location (shop location) | n | n | Y | - | - | missing | sendLocation / sendVenue (TP16 lib, TP27 tool) | build |
| 20 | Unread badge, search, needs-you pile | p | p | Y | - | - | needs-you only | unread count, search, order tag per chat (TP21) | build |
| 21 | Typing indicator | Y | Y | Y | - | - | helper exists, unused | sendChatAction while the AI composes and from chat tool (TP14, TP27) | build |
| 22 | Reactions | Y | Y | n | - | - | missing | setMessageReaction, fixed emoji list, one reaction for non-Premium bots (TP21, TP27) https://core.telegram.org/bots/api#setmessagereaction | build |
| 23 | Seen / read receipts | Y (seen) | Y | Y | - | - | - | Bot API gives no read state to bots | impossible (https://core.telegram.org/bots/api#sendchataction only typing) |
| 24 | Message status sent/delivered/read | n | n | Y | - | - | - | Only ok/error on send; delivered and read are never reported | impossible |
| 25 | Bot rest 30 min when the owner answers | Y | Y | Y | - | - | only from Gituas inbox | same + Business mode lets the owner answer in the Telegram app and rest the bot (TP37) | already + later (Business) |
| 26 | Per-chat bot switch (on/off/forever) | n | n | Y (set_chat_bot) | - | - | none | switch in thread and chat tool (TP21, TP27) | build |
| 27 | Missed-message catch-up after rest | n | n | Y | - | - | missing | TP14 (`missed.ts` TELEGRAM branch) | build |
| 28 | Block a person | Y | n | Y | - | - | buyer can block bot | local blocklist (forever pause + ignore, banChatMember is groups only) (TP21, TP27) | build (local) |
| 29 | Buyer blocked the bot | - | - | - | - | - | failure `gone` only | `my_chat_member` update marks chat blocked, inbox shows it (TP13, TP21) | build |
| 30 | Product binding in a DM | comment-to-DM | same | wa.me link `?t=` | - | - | none (product always null) | `t.me/<bot>?start=p_<id>` deep link + name match + QR (TP6, TP13, TP14, TP19) https://core.telegram.org/bots/features#deep-linking | build |
| 31 | Product card, photos, alternative, sold-out | Y | Y | Y | - | - | works once a product is bound | rides TP14 | build (via 30) |
| 32 | Order collection + confirm | Y | Y | Y (buttons) | - | - | text steps, needs product | rides TP14; confirm/change/cancel inline buttons (TP14) | build |
| 33 | Order notices (status changes) | n | n | Y (templates) | - | - | none | the WhatsApp notice needs the shop's approved templates and cannot be reused; Telegram gets fixed words per status (3 languages) sent as plain text, behind its own switch `Store.tgOrderNotices` (off by default, nullable column added by TP1), once per order and status through the `OrderNotice` row; switch in the Telegram page, chat and MCP tool `set_telegram_order_notices` (TP23, TP29, TP33) | build |
| 34 | AI reply, quotas, daily cap, trial fence | Y | Y | Y | - | - | already (platform independent) | TP15 fixes trial/accounts look-ups | already + build |
| 35 | Owner automatic rules (keywords) | Y | Y | Y | - | - | blocked (`NO_RULE`) | `PLATFORMS` also feeds the argument schema of the `create_rule` chat and /mcp tools, so adding `TELEGRAM` would change those schemas for every workspace: TP24 builds it only if the published schemas stay byte-identical with the flag off, otherwise it is a follow-up task | build (gated) / later |
| 36 | Ice breakers / persistent menu / greeting | Y | Y | Y | - | - | none | `/start` welcome text, commands menu, menu button, description shown before Start (TP9, TP19) https://core.telegram.org/bots/api#setmycommands | build |
| 37 | Broadcast / templates outside window | n | n | later ("coming soon") | - | - | none | possible only to chats that pressed Start; spam risk and bot ban; WhatsApp broadcast is itself coming-soon, so Telegram follows with `/stop` opt-out later | later (listed in coming-soon, TP35) |
| 38 | Comments (post comments) | Y | Y | - | Y | Y | - | channel comments live in a linked discussion group (bot must be admin there); groups are ignored by design | later (needs its own design, CONTEXT.md decision) |
| 39 | Groups where the bot answers | - | - | - | - | - | ignored | guide tells shops to set `/setjoingroups` Disable; privacy mode irrelevant for DMs https://core.telegram.org/bots/features#privacy-mode | later |
| 40 | Business mode (bot answers inside the owner's own Telegram account) | - | - | Y (coexistence) | - | - | none | flag TELEGRAM_BUSINESS, needs the owner to have Telegram Premium (unverified on docs) (TP37, TP38) | build (last wave) |

## C. Publishing (channel = the Telegram "page")

| # | Feature | FB | IG | WA | TT | YT | TG now | TG plan | Verdict |
|---|---------|----|----|----|----|----|--------|---------|---------|
| 41 | Publish target in composer | Y | Y | - | Y | Y | none | chip "Telegram channel" beside FB/IG/TT/YT (TP12, TP20) | build |
| 42 | Connect a channel (bot as admin) | Page pick | account | - | - | - | none | auto-discover through `my_chat_member`, or paste @name / t.me link, verified with getChat + getChatMember (TP7, TP13, TP18) https://core.telegram.org/bots/api#getchatmember | build |
| 43 | Text post | Y | n | - | n | n | none | sendMessage, 4096 chars, plain text, refuse in words never cut (TP8) | build |
| 44 | Picture post | Y | Y | - | Y | n | none | sendPhoto (URL up to 5 MB, else upload up to 10 MB), caption 1024 (TP8) | build |
| 45 | Video / Reel / Short | Y | Y | - | Y | Y | none | sendVideo by URL up to 20 MB else upload up to 50 MB; bigger = refuse with words (official local Bot API server would allow 2000 MB, not planned) (TP8) https://core.telegram.org/bots/api#sending-files | build |
| 46 | Album / carousel | Y (pictures) | Y | - | Y | n | none | sendMediaGroup 2-10 mixed photo+video (TP8) | build |
| 47 | Document / PDF (price list) | n | n | Y | n | n | none | sendDocument up to 50 MB upload (TP8) | build |
| 48 | Poll | n | n | n | n | n | none | sendPoll in channel (tool + small panel); polls in channels are anonymous only (TP2, TP18, TP28) https://core.telegram.org/bots/api#sendpoll | build |
| 49 | Stories | Y | Y | n | n | n | - | ordinary bots have no story method; only a Business-connected bot with `can_manage_stories` could | impossible for plain bots; later under Business (coming-soon) |
| 50 | Post options | privacy etc | alt text etc | - | privacy | privacy | none | silent (`disable_notification`), protect content, pin, link preview off (TP8, TP20) | build |
| 51 | Hashtags / AI caption / AI picture helpers | Y | Y | - | Y | Y | - | same caption box; hashtags as #tag with underscores (dual-script Kurdish ok) (TP6, TP20) | build |
| 52 | Schedule a post | Y | Y | - | n | Y | - | Bot API has no schedule parameter: Gituas clock sends at the time (TP17) | build (ours) |
| 53 | Cancel / update scheduled | Y | Y | - | - | Y | - | same list (TP17) | build |
| 54 | Retry / cut-off / "maybe posted" rules | Y | Y | - | - | Y | - | classify Telegram errors: 429 retry_after passes by itself, 400 chat not found / 403 kicked reconnect, timeout maybe_published (TP4) | build |
| 55 | Autopilot posts | Y | Y | - | n | n | - | per-channel "also post my autopilot posts here" switch (TP22) | build |
| 56 | AI video ads automation | Y | Y | - | n | n | - | Telegram receives the finished video through TP22 only | build (via 55) |
| 57 | Edit a published post | Y | n | - | n | n | - | editMessageText / editMessageCaption (TP28) https://core.telegram.org/bots/api#editmessagetext | build |
| 58 | Delete a published post | Y | n | - | n | n | - | deleteMessage; in a channel the bot needs the `can_delete_messages` admin right (the connect check reports it), and Telegram's general 48 hour rule may apply, so the tool shows Telegram's own refusal in words (TP28) | build |
| 59 | Pin / unpin | n | n | - | n | n | - | pinChatMessage; in a channel the right is `can_edit_messages`, in a group `can_pin_messages` (TP2 maps both into `canPin`) (TP28) | build |
| 60 | List my published posts | Y | p | - | Y | p | - | own table TelegramPost, because the Bot API has no history call (TP1, TP8, TP28) | build |
| 61 | Post insights / views / reactions per post | Y | Y | Y (analytics) | status | Y | - | bots get no view or reaction counts for posts; only `getChatMemberCount` | impossible per post (https://core.telegram.org/bots/api#getchatmembercount); coming-soon entry |
| 62 | Channel members count + trend | n | n | n | n | n | - | daily sample of getChatMemberCount, tile + chat/MCP tool (TP11, TP18, TP26) | build |
| 63 | Own click / start counters | n | n | p | n | n | - | count deep-link starts per product payload (TP13, TP25) | build |
| 64 | Boost / paid ads | Y | Y | - | Y | n | - | Telegram Ads has no Bot API; paid broadcast (Stars) is documented with conflicting thresholds, never promised | impossible (do not claim) |
| 65 | Payments | n | n | n | n | n | - | Stars are for digital goods only, shops sell physical goods by cash on delivery | later (not needed) |
| 66 | Mini app / web app button | - | - | - | - | - | - | MenuButtonWebApp could open the shop page | later |

## D. Bot profile and tutorial

| # | Feature | FB | IG | WA | TT | YT | TG now | TG plan | Verdict |
|---|---------|----|----|----|----|----|--------|---------|---------|
| 67 | Profile name | Y (update_page_info) | Y | Y (set_whatsapp_profile) | - | - | none | setMyName 0-64 chars (TP9, TP19) | build |
| 68 | About / short description (120) | Y | Y | Y | - | - | none | setMyShortDescription (TP9, TP19) | build |
| 69 | Description before Start (512) | Y (greeting) | Y | Y | - | - | none | setMyDescription (TP9, TP19) | build |
| 70 | Profile photo | Y | Y | Y | - | - | none | setMyProfilePhoto / removeMyProfilePhoto (Bot API 10.5, unverified wording, re-check) (TP3, TP9, TP19) | build (BotFather /setuserpic as fallback in guide) |
| 71 | Commands menu | Y (menu) | Y | Y | - | - | none | setMyCommands per language, 100 max (TP9, TP19) | build |
| 72 | Menu button | Y | n | n | - | - | none | setChatMenuButton MenuButtonCommands (TP9, TP19) | build |
| 73 | Per-language profile (ckb/ar/en) | p | p | n | - | - | none | language_code ar/en and default; Kurdish is not a guaranteed Telegram client language, so default text carries Kurdish (TP9) | build |
| 74 | Share link + QR | m.me | ig.me | wa.me + QR | - | - | link shown on page | t.me/<bot>, product links, QR image, copy button (TP6, TP19) | build |
| 75 | Create-bot / token tutorial | - | - | - | - | - | none | TP5, TP10 (en, ckb, ar) | build |

## E. Owner chat and MCP

| # | Feature | FB | IG | WA | TT | YT | TG now | TG plan | Verdict |
|---|---------|----|----|----|----|----|--------|---------|---------|
| 76 | Chat tools (read) | Y | Y | Y | Y | Y | none | list chats/threads, read thread, channels, health, profile, scheduled, stats, guide (TP26) | build |
| 77 | Chat tools (messaging) | Y | Y | Y | - | - | none | send text/media/buttons/location/voice/reaction, bot switch, block (TP27) | build |
| 78 | Chat tools (posting) | Y | Y | - | Y | Y | none | post, schedule, cancel, edit, delete, pin, poll, list (TP28) | build |
| 79 | Chat tools (profile/settings) | Y | Y | Y | - | - | none | name, descriptions, commands, menu, photo, greeting, channels, disconnect (TP29) | build |
| 80 | MCP tools for all of the above | Y | Y | Y | Y | Y | none | own `telegramTools` list served by `offered()` only to flag-on workspaces (NOT inside `mcpTools`, so the public catalog, tool count and directory listing do not move); old tool schemas unchanged; refresh hint in the /mcp `list_accounts` result (TP33, TP34) | build |
| 81 | Connect via chat | link | link | link | link | link | none | chat gives the full steps and a link button to the Telegram page; a token pasted in chat is refused (token must never reach the AI provider or the chat history) (TP26, TP30) | build (by design no token in chat or MCP) |
| 82 | answer-guard says "Gituas has no Telegram" | - | - | - | - | - | WRONG once live | remove/flag-aware (TP30) | build |
| 83 | Coming-soon entries | - | - | - | - | - | none | per-post views, stories, broadcast, business, discussion comments; shown per workspace through a `telegram` fact (never for a workspace without Telegram, never in the shared server instructions) (TP35) | build |
| 84 | Public site, llms.txt, SEO lists | Y | Y | Y | Y | Y | none | LAUNCH ONLY, after flag is on for everyone (TP36); the /mcp tool count shown on the public site stays at the old number until then because `telegramTools` is not part of `mcpTools` | later (launch) |
| 85 | AI notice line ("an AI answers") for workspaces outside Iraq | Y | Y | Y | - | - | already for bot answers (the outbox adds it on every platform) | the `/start` welcome and order notices are sent directly, not through the outbox: they are fixed owner words, not AI text, so they carry no notice; re-check with the owner if outside-Iraq shops get them (TP13, TP23) | already + note |
| 86 | Buyer opt-out (`stop`) | Y (rules) | Y | Y | - | - | none | Telegram's own Block bot is the opt-out (`my_chat_member`, row 29); in addition the order notice is never sent to a chat whose newest message from the buyer is `stop` or `/stop`, like the WhatsApp STOP rule (TP23) | build |

## Not possible, with proof (copied to PLAN-2 notPossible)

1. Per-post views, reactions counts, channel analytics for a bot: no method in https://core.telegram.org/bots/api returns them (only getChatMemberCount). Coming soon, show members trend instead.
2. Read / delivered receipts and "seen": not exposed to bots.
3. Native scheduling: none; Gituas clock does it (so scheduled posts depend on our clock, not Telegram).
4. Stories for ordinary bots: no method (Business bots with `can_manage_stories` only).
5. Telegram Ads / boosting posts via API: not part of the Bot API.
6. Block a private-chat user at Telegram level: `banChatMember` is for groups; we use a local blocklist.
7. Video / file by URL over 20 MB and upload over 50 MB on the cloud Bot API (https://core.telegram.org/bots/api#sending-files): refuse in words.
8. Platform data-deletion callback: none.
9. Sending first to someone who never pressed Start: Telegram refuses (403); so no cold outreach, by platform design.
