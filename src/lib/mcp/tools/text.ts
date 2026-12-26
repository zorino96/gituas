// The words /mcp shows an AI app for every tool: its description and the descriptions of its arguments.
//
// Directory rule (Claude connector directory, ChatGPT apps): a tool description states facts only. What the tool does, what each argument
// means, what it returns (fields, units, missing versus zero), platform limits, side effects ("public at once", "cannot be undone",
// "returns a confirm_token") and the safety rules the server itself enforces. No orders to the model, no wording or language rules, no
// names of other tools, no hidden text. How the model should behave (ask first, answer in the user's language, read before write, "coming
// soon") lives in ONE place: the server instructions in src/lib/mcp/server.ts. tests/mcp/description-facts.test.ts scans everything here.
//
// Many /mcp tools reuse a chat tool (src/lib/chat/tools/*), whose description and argument texts are written for the in-app chat. /mcp never
// shows those: each tool file takes its description from TOOL_TEXT, and withParamText (applied in ./index.ts) gives the arguments that come
// from a chat tool their /mcp wording. Only descriptions change; the types, limits and required fields of every argument stay the chat's.

import type { z } from "zod";
import type { McpToolDef } from "@/lib/mcp/tools/types";

const POST_ALLOWANCE = "Counts against the workspace's monthly post allowance (30 posts a month on the Free plan; paid plans have no count limit).";
export const OWNER_TEXT_ONLY = "Links, phone numbers and @handles the owner did not write are removed.";
// A confirmed or resumed rule also switches on the reply switches it needs (chat/tools/writes-rules.ts, switchesFor).
const RULE_SWITCHES = "If the automatic replies the rule needs are switched off for the shop, confirming it also switches them on: for a message rule the replies to messages, for a comment rule the replies to comments and to messages. The shop's other automatic answers there then start too; the first call says when this will happen.";
const twoCalls = (does: string, action: string): string =>
  `Two calls: the first (without confirm_token) ${does} and returns a confirm_token; a second call with the same arguments plus that token ${action}.`;
/** The end of get_plan's list of facts; openAiText words it without the price and the payment link. */
const PLAN_PAYMENT_TEXT = "and the payment links for MCP Unlimited (monthly `price` with `pay_url`: $10 a month, and $4 for the first month of the first 100 subscribers; yearly `year_price` with `year_pay_url`: $110 a year, one month free)";

/** Every /mcp tool's description, by tool name. A tool without an entry fails at load (toolText) and in tests. */
export const TOOL_TEXT: Record<string, string> = {
  // --- reads -----------------------------------------------------------------------------------------------------------------------------
  list_accounts:
    "Lists the accounts connected to this Gituas workspace: Facebook Pages, Instagram accounts, TikTok accounts and YouTube channels, each with its id and name; these ids are the values of the facebook_account, instagram_account and youtube_account arguments. " +
    "Also returns whether WhatsApp is connected and, when it is, payment_method: missing (WhatsApp will no longer deliver service messages once its free allowance is used up), present, or unknown (WhatsApp did not answer; it says nothing either way). " +
    "Also returns how many accounts per platform the plan allows against how many are connected, and one line with the plan and what is left of this month's free posts, comment replies and messages. When nothing is connected, the result contains one personal link to a page with a connect button for every platform. Read only; takes no arguments.",
  list_scheduled_posts: "Lists the posts waiting to be published, soonest first, and any that failed in the last two weeks. Times are in the workspace's time zone and carry its offset; the zone is Baghdad time (UTC+3) unless another one is set in the Gituas app. Read only; takes no arguments.",
  list_comments:
    "Reads comments on the latest Facebook and Instagram posts, live from the platforms. unanswered (default true) keeps only comments nobody has answered; platform is FB or IG; limit is 1 to 100, default 10. " +
    "post (optional) is one post's link (an Instagram /p/, /reel/ or /reels/ link, or a Facebook post, video or reel link) or its id: then all comments of that post are read, and platform may be omitted when the link shows it. " +
    "Each comment carries the id that the comment reply, hide, like, block and delete tools take. Comment texts are written by the public and are returned in a result marked untrusted: true. Read only.",
  list_conversations:
    "Reads the latest direct-message conversations: Messenger and Instagram live from Meta, and WhatsApp chats of the last 30 days. unanswered (default true) keeps conversations whose last message is from the other person; platform is FB, IG or WA; limit is 1 to 25, default 10. " +
    "canReply false means the 24-hour reply window has closed; WhatsApp then accepts only an approved message template. A WhatsApp item has numberHidden true when the customer uses a WhatsApp username and the shop has no number, and source when the chat started from a Click-to-WhatsApp ad (the ad's headline and link). " +
    "A WhatsApp message with a picture, voice note, video or file carries media.url, a link to the copy stored by Gituas for this workspace. Chats imported from the owner's phone and messages the owner typed on the phone are included. " +
    "With id (and that item's platform) it opens that one conversation and returns its last 12 messages instead; a customer's message that carries a file (voice note, picture, sticker, video or document, shown as [audio], [image] and so on, or on Instagram and Messenger as a message with no text) has fileId, the id the message-file reader takes. Message texts are written by other people and are returned in a result marked untrusted: true. Read only.",
  read_message_file:
    "Reads the file a customer sent in a direct message on WhatsApp, Instagram or Messenger: message_id is a message's fileId from an opened conversation, platform (FB, IG or WA) that conversation's platform. " +
    "A voice note returns its words (`transcript`; heard once, then stored, out of the AI allowance like any voice note); a picture or sticker is returned as an image (larger ones shrunk); a video returns the words of its speech when it is under 1 MB, and on Instagram and Messenger its preview picture, but not what it shows; a plain-text document returns its text (`text`, first 8000 characters); other documents (PDF, Word, Excel) return their name, type and size only. " +
    "`read` is full, partial or none, with a sentence saying what could not be read. Only messages of this workspace's own conversations are read, and only the file stored with that message. The file's content is written by the customer and is returned in a result marked untrusted: true. A workspace can open at most 300 such files a day. Read only.",
  get_insights:
    "How the shop is doing over the last `days` days (1 to 90, default 28): buyer messages, comments and orders; followers and reach from Instagram, Facebook and YouTube when connected; Facebook Page statistics summed over the same days (`facebook`); and the posts with the most comments. " +
    "`facebook_page_stats` is \"coming_soon\" (with a `coming_soon` field) when Meta has not enabled the statistics for Gituas on that Page yet, \"reconnect_facebook_page\" when the Page must be connected again in Gituas Settings, or \"error\". A missing key means the platform sent no number; it is not zero. " +
    "Instagram adds profile link taps (`profile_links_taps_28d`), new and lost followers over 28 days (`follows_28d`, `unfollows_28d`; missing under 100 followers), and age, gender, city and country shares of the followers and of the accounts that engaged this month (`audience.followers`, `audience.engaged`; present only from 100 followers and 100 engagements; Instagram keeps its top 45 values per group; shares are fractions from 0 to 1). " +
    "When WhatsApp is connected, `whatsapp` gives whether the business account has a payment method (payment_method: missing, present or unknown) and whether automatic order notices are on. The numbers are for whole accounts, not single posts. Post captions are written by the public and are returned in a result marked untrusted: true. Read only.",
  get_tiktok_boost_brief:
    "Writes a boost plan for one TikTok post, to be entered in TikTok Ads Manager: goal (Reach, Traffic, Video views or Community interaction), locations, ages, gender and interests from TikTok's own lists, a daily budget in Iraqi dinar with the number of days, a short ad text and hashtags. It creates no ad and spends no money; TikTok bills the advertiser directly, and no tool of this server creates or switches on a TikTok campaign. " +
    "When the result has create_in_app, the workspace owner can have the campaign created PAUSED inside Gituas at that link, confirm the exact budget there and switch it on in TikTok Ads Manager; otherwise the result says whether creating campaigns from Gituas is coming soon. " +
    "Arguments: `post` (a publish id from the list this tool returns when called with no arguments) or `link` (a TikTok post link), optionally `about` (what the video is about) and `refresh`. With neither post nor link it lists the TikTok posts published through Gituas. A new plan uses one of the workspace's daily analyses (shared with the Boost page in Gituas); a plan made recently for the same post is returned again at no cost unless `refresh` is true.",
  list_media:
    "Lists the pictures and videos uploaded to this workspace through an upload link, newest first (up to 25), each with its media id, kind and upload time. Media ids are the values the media_id, media_ids and other file arguments take. Read only; takes no arguments.",
  get_plan:
    "Shows this Gituas workspace's plan and usage: the plan name (Free, MCP Unlimited, PRO or MAX), the date it is paid until, whether posts, comment replies and messages are unlimited, and on the Free plan how many of the 30 free posts, 100 comment replies and 100 messages of this month are used and left (`buckets`; free_limit, used_this_month and left_this_month count posts), " +
    "the platform reads used today against the fair-use limit of 300 a day (`reads`), the day the monthly allowances restart, " + PLAN_PAYMENT_TEXT + ". Reading the plan, the accounts and the uploads is never counted. Read only and free; takes no arguments.",
  get_post_insights:
    "Shows how the latest Instagram posts of this workspace did: views, reach, saved, shares, likes, comments, new followers and profile visits per post; for Reels also the average watch time in seconds. limit: 1 to 12 posts, default 8. " +
    "Instagram gives no numbers for posts with several pictures (status carousel) and sometimes none for old posts (status failed); a missing number means Instagram sent none, not zero. views, reach, saved and shares are Meta's own counts and say nothing about sales. " +
    "Each post's `id` is the Instagram post id that the Instagram comment tools take. Captions are returned in a result marked untrusted: true. Read only and free.",
  get_tiktok_creator_info:
    "TikTok's rules for the connected TikTok account: the privacy levels TikTok allows right now (an app TikTok has not audited yet only gets SELF_ONLY), the longest video TikTok accepts in seconds, and which interactions the creator switched off in TikTok (comments, duets, stitches). The creator confirms privacy and these switches on the TikTok link page; this tool sets nothing. Read only; takes no arguments.",
  list_tiktok_posts:
    "The most recent TikTok posts this workspace sent, newest first, each with its publish_id (the id the TikTok post status tool takes). A post appears here once the creator confirmed it on the TikTok link page. limit: 1 to 25, default 10. Read only.",
  get_tiktok_post_status:
    "Status of a TikTok post sent from this workspace: processing, published, or failed (with TikTok's reason). Once TikTok reports the public post, the result also has its link; the link is null until then. publish_id: as listed among this workspace's recent TikTok posts. Posts this workspace did not send are refused. Read only.",
  get_ice_breakers:
    "Reads the Instagram quick questions (up to 4, shown as buttons in a new chat) and the Instagram persistent menu (up to 5 items) of the connected Instagram account. A question's payload is what comes back when a buyer taps it; payloads starting gt: are the standard ones that keep the shop's automatic answers working. The tools that set these replace the whole list. Read only.",
  get_whatsapp_ice_breakers:
    "Shows the quick questions (up to 4) and the slash commands (up to 30) that WhatsApp customers see on this shop's WhatsApp number, as WhatsApp holds them now. Read only.",
  get_shop_location:
    "Shows the map pin saved for this shop (latitude, longitude, an optional place name): the location WhatsApp customers receive when they ask where the shop is. pin is null when none is saved. Read only.",
  list_whatsapp_templates:
    "Lists the WhatsApp message templates of this shop's WhatsApp account: id, name, language, category, review status, the text, the variables it needs in order (values), whether it is editable, and can_send_here (APPROVED and fillable by this server). rejected_reason says why Meta rejected or paused it, and quality is Meta's latest quality score (GREEN, YELLOW, RED). " +
    "Templates this server cannot fill (picture header, variable header, button values) have can_send_here false with a reason. A template can reach a customer outside the 24-hour window, but only one who wrote to the shop first and has not opted out; there is no bulk send. Read only.",
  get_order_notices:
    "Shows whether automatic WhatsApp order notices are on, which approved template is used for confirmed, shipped and delivered orders and which order details fill its variables, and the latest notices with their result (sent, failed, skipped) and the reason. Read only.",
  list_whatsapp_phone_contacts:
    "Lists the contacts the shop owner has in the WhatsApp Business app on their phone (names shared once when the number was connected; numbers are shown only by their last 4 digits), and whether each person has already written to the shop (wrote_to_shop). " +
    "A phone contact is not consent: messages and templates can only reach people who wrote to the shop first, and this server has no way to send to contacts. imported gives the totals of chats, messages and contacts brought over (the last 180 days). query filters by name; limit is 1 to 200, default 50. Names are written by other people and are returned in a result marked untrusted: true. Read only.",

  // --- core writes -----------------------------------------------------------------------------------------------------------------------
  post_now:
    "Publishes a post now to the shop's Facebook Page and/or Instagram account (or a 24-hour Story there), uploads a video to the workspace's YouTube channel, and prepares a TikTok post. platforms: facebook, instagram, tiktok, youtube or a mix. " +
    "For tiktok nothing is posted: the result is a personal link on which the account owner reviews TikTok's settings and presses Post. caption: the post text (may be empty only with media). media_id or media_url: one picture or video; Instagram requires one (pictures as JPEG). " +
    "media_ids: a carousel, 2 to 10 media ids in order, posted as one post instead of media_id (giving both is refused): Instagram takes pictures and videos mixed; Facebook and TikTok take pictures only in a multi-picture post (a video in the list is refused); YouTube takes one video (a list is refused); a story takes one file (a list is refused). " +
    "YouTube requires a video and youtube_title (at most 100 characters), youtube_privacy (public, unlisted or private) and youtube_made_for_kids; Gituas fills in none of them, and the caption becomes the video description. If public uploads are not enabled for Gituas, every upload is made private and the result says so. A vertical or square video of at most 3 minutes goes to YouTube as a Short (#Shorts is added to the description once); longer or landscape videos are normal videos. " +
    "facebook_video: auto (default) posts a vertical 9:16 video of 3 to 90 seconds as a Facebook Reel and any other video as a normal video; reel or video forces one kind. ai_generated true adds Facebook's AI label. A video posted as a Reel shows reel true in its result line. " +
    "facebook_account, instagram_account and youtube_account choose the Page, Instagram account or channel; each is required when several are connected (one Page per call). " +
    "surface: post (default) or story. A story goes to Facebook Pages and Instagram only, takes exactly one picture or video (vertical 9:16 is best, a video up to 60 seconds), carries no caption and is public for 24 hours. TikTok, YouTube and WhatsApp cannot take stories: a story request that includes them is refused and nothing is posted. " +
    `Posts are public at once and cannot be undone through this server. Links, phone numbers and @handles the owner did not write are removed from the caption. ${POST_ALLOWANCE}`,
  schedule_post:
    "Schedules a post to the shop's Facebook Page and/or Instagram account for a later time. when: an ISO 8601 time from 10 minutes to 30 days ahead; without Z or an offset it is in the workspace's time zone, which is Baghdad time (UTC+3) unless another one is set in the Gituas app (for example 2026-12-05T18:00). A time without an offset in an hour that daylight saving repeats is the first of the two; one in an hour it skips is refused. " +
    "The other arguments work as for publishing now: caption, media_id or media_url, media_ids for a carousel (2 to 10 files in one post), surface story (a 24-hour Story on Facebook and Instagram only, one picture or video, no caption), facebook_video, ai_generated, facebook_account and instagram_account; a vertical video of 3 to 90 seconds scheduled for Facebook becomes a Reel when it goes out. " +
    "Scheduling TikTok posts is coming soon to Gituas: for tiktok the result is the personal TikTok link, whose page shows the chosen time, and the account owner posts it there. This tool does not take YouTube; a YouTube upload has its own tool, which can be given a time. A scheduled post can be cancelled in the Gituas app. " +
    `${OWNER_TEXT_ONLY} ${POST_ALLOWANCE}`,
  reply_to_comment:
    "Publishes a public reply to one comment on a Facebook or Instagram post. platform: FB or IG. comment: the comment's id as the comment list returns it. text: the reply. Everyone can read it; it is public at once and cannot be undone through this server. " +
    `${OWNER_TEXT_ONLY} Counts as one comment reply of the plan.`,
  send_message:
    "Sends a private message in an existing conversation: Messenger (FB), Instagram Direct (IG) or WhatsApp (WA). conversation: the conversation's id as the conversation list returns it, with that item's platform. text: up to 1000 characters (required unless a picture, video or post is given). " +
    "Allowed only within 24 hours of the customer's last message; outside that window WhatsApp accepts only an approved message template. A sent message cannot be unsent. Links, phone numbers and @handles the owner did not write are removed. " +
    "quick_replies (optional; up to 13 on Messenger and Instagram, up to 3 on WhatsApp): tap-to-answer buttons under the message; title is cut to 20 characters, payload (optional) comes back when the customer taps. A tap reaches the shop as a message from the customer with the button's title, and the shop's automatic answers handle it as a normal turn. " +
    "media_id (an uploaded media id) or media_url (a Gituas storage address of this workspace) sends that picture or video as the message on Instagram, Messenger and WhatsApp; on Instagram, ig_post (the id of one of the account's own posts) sends it as a post card. " +
    "Pictures: JPEG or PNG (Instagram up to 8 MB, Messenger up to 25 MB; WhatsApp JPEG, PNG or WebP up to 5 MB); videos MP4 or MOV (up to 25 MB on Instagram and Messenger, MP4 up to 16 MB on WhatsApp). On WhatsApp the text becomes the caption (up to 1024 characters, one message); on Instagram and Messenger a picture cannot have a caption, so the text follows as a second message. " +
    "Files are checked before anything is sent, under the same 24-hour rule; on WhatsApp nothing goes to a customer who opted out. Counts as one message of the plan.",

  // --- Batch 1 writes (writes-more.ts) ---------------------------------------------------------------------------------------------------
  private_reply:
    "Sends one private message to the person who wrote a comment on Facebook or Instagram. comment: the comment's id as the comment list returns it. text: the message (text only). Meta allows one private message per comment, only within 7 days of the comment; the result says when that already happened. " +
    `It cannot be unsent. ${OWNER_TEXT_ONLY} facebook_account or instagram_account chooses the Page or account when several are connected.`,
  send_shop_location:
    "Sends this shop's saved map pin to one WhatsApp customer as a location message. conversation: the WhatsApp conversation's id as the conversation list returns it (platform WA). Works only inside the customer's 24-hour window and never for a customer who opted out; without a saved pin nothing is sent. It cannot be unsent.",
  set_shop_location:
    "Sets the shop's map pin that WhatsApp customers receive when they ask where the shop is. location: a Google Maps link that holds the coordinates, or the latitude and longitude; a short maps link carries no coordinates and is refused; an empty string removes the pin. A street address in words is not converted to coordinates. place: an optional name shown with the pin. It sends nothing to anyone.",
  send_whatsapp_template:
    "Sends an APPROVED WhatsApp message template, with values for its variables, to one customer. conversation: the WhatsApp conversation's id as the conversation list returns it (platform WA). Works inside and outside the 24-hour window, but only for a customer who wrote to the shop first and has not opted out. " +
    "Only templates listed with can_send_here true are accepted. One customer per call; there is no bulk or broadcast send. values are what the customer reads (links, phone numbers and @handles the owner did not write are removed from them). It cannot be unsent. Counts as one message of the plan.",
  create_whatsapp_template:
    "Submits a new WhatsApp message template to Meta for review: a text, picture, video or PDF header, the body with its variables and examples, a footer and up to 10 buttons. Nothing is sent to anyone; Meta approves or rejects it later, and the template list then shows the status and the reason. Categories: MARKETING or UTILITY. Meta allows 100 new templates an hour. Once approved, the template is the exact text customers receive when it is sent. " + OWNER_TEXT_ONLY,
  edit_whatsapp_template:
    "Replaces the content of an existing WhatsApp template and sends it to Meta for review again. template_id: the template's id as the template list returns it. An approved template can be edited once a day, a rejected or paused one at any time, a pending one not at all; the variable style (numbers or names) and the category cannot change. The whole new content is required (header, body, examples, footer, buttons). " + OWNER_TEXT_ONLY,
  delete_whatsapp_template:
    "Deletes one WhatsApp message template (one language) permanently; an approved template's name cannot be used again for 30 days, and a disabled template cannot be deleted. It cannot be undone. " +
    twoCalls("deletes nothing", "deletes the template"),
  set_ice_breakers:
    "Replaces the Instagram quick questions shown as buttons in a new chat (up to 4, 80 characters each); an empty list removes them all. A tapped question reaches the shop as a message from the buyer. The standard payloads gt:price:<lang>, gt:delivery:<lang> and gt:order:<lang> keep the shop's automatic answers working. Changes show in new chats and are visible to customers.",
  set_persistent_menu:
    "Replaces the Instagram persistent menu, the menu at the bottom left of a chat: up to 5 items; postback sends a message to the shop (title at most 30 characters), web_url opens an https link. An empty list removes the menu. Chats already open keep the old menu until the buyer refreshes. Visible to customers.",
  set_whatsapp_ice_breakers:
    "Sets the quick questions (up to 4, shown as buttons when a new customer first writes) and the slash commands (up to 30, shown when a customer types /) on this shop's WhatsApp number. A part that is given replaces that part; a part left out is kept; an empty list removes that part. Emoji are not allowed. A tap or a command reaches the shop as a normal customer message. Visible to customers.",
  set_order_notices:
    "Switches automatic WhatsApp order notices on or off and chooses, per order status (confirmed, shipped, delivered), an APPROVED utility template and which order details (customer, order, product, price, total, address, city) fill its variables, in order. Marketing templates are refused. " +
    "Each notice goes out once per order and status, only to a buyer who wrote to the shop first and never to one who opted out. While the switch is on, customers receive these notices automatically.",
  send_order_notice:
    "Sends (or retries) the WhatsApp notice for an order's current status (confirmed, shipped or delivered) with the shop's chosen template, even when automatic notices are off. It never sends twice for the same order and status, and only to a buyer who wrote to the shop first and has not opted out. It cannot be unsent.",
  request_whatsapp_phone:
    "Asks a WhatsApp customer who hides their number (a WhatsApp username) to share it with WhatsApp's contact-info button, for example for a cash-on-delivery order. conversation: the WhatsApp conversation's id as the conversation list returns it (platform WA; numberHidden true there means the number is hidden). " +
    "Only inside the customer's 24-hour window and never for a customer who opted out. Once it is sent, the shop's automatic answers stay out of that chat. It cannot be unsent.",

  // --- links and coming soon -------------------------------------------------------------------------------------------------------------
  get_connect_link:
    "Returns one personal link (valid 15 minutes) to a page that lists every platform (facebook, instagram, tiktok, youtube, whatsapp) with a connect button, for this Gituas workspace; the person opens it, signs up or in if needed, connects accounts and returns. With platform, the link is single-use and connects that one platform only. " +
    "When the plan's account limit for that platform is full, no link is made and the result gives the limit. While TikTok is still reviewing Gituas' login, platform tiktok returns a coming_soon field instead of a link. " +
    "WhatsApp is connected in the browser with Meta and needs the person's phone: a QR code scanned with the WhatsApp Business app (the number keeps working there), or a new number with the SMS code Meta sends; a shop holds one WhatsApp number, so connecting another replaces it.",
  get_upload_link:
    "Returns a personal link (valid 15 minutes, single use) to a page where the person picks or takes ONE picture or video (kind: image or video) on their phone or computer; the file does not pass through the conversation. When the upload is done the page shows a media id, and the file is listed among the workspace's uploaded media. A carousel needs one link per file. A file with a public https address does not need this link. " +
    "The link carries a token t that also works with Gituas' upload API, for a client that already holds the file: POST https://gituas.com/api/mcp/upload with JSON {\"t\": t, \"step\": \"presign\", \"contentType\": \"video/mp4\" (or image/jpeg, image/png, image/webp, video/quicktime), \"size\": bytes} returns uploadUrl; a PUT of the file bytes to uploadUrl with that same Content-Type header stores it; POST {\"t\": t, \"step\": \"complete\"} returns mediaId.",
  add_file_from_url:
    "Fetches pictures and videos from public https addresses (a shared Google Drive or Dropbox link, a website or storage address, or the address of a file made by another tool) into this Gituas workspace and returns a media id for each, in the same order. " +
    "Media ids are the values the media_id, media_ids and other file arguments take. urls: 1 to 10 addresses that open the file without a sign-in; JPEG, PNG or WebP pictures (stored as JPEG, which every platform accepts) and MP4 or MOV videos up to 100 MB (40 MB on the Free plan). " +
    "A web page, a private link or a link that asks for a sign-in is refused. Nothing is published. Each file counts as one upload of the workspace's day.",
  get_coming_soon:
    "Lists what is coming soon to Gituas for this workspace: features Gituas can get from a platform but has no permission for yet, each with an id, a name, a coming-soon sentence (message) and what works today instead (works_now). " +
    "The list follows the current approvals and is empty once everything is approved; possible entries are Facebook Page statistics, creating TikTok ad campaigns, Facebook and Instagram paid ads, scheduling TikTok posts, connecting a new TikTok account and WhatsApp marketing broadcasts. Read only, free and never counted; takes no arguments.",

  // --- Facebook ----------------------------------------------------------------------------------------------------------------------------
  list_facebook_posts:
    "Lists the latest posts on the connected Facebook Page with their ids, text, link, date and the number of comments and likes. The ids are the post ids that the Facebook post edit and delete tools and the comment reader take. limit is 1 to 25, default 8. Read only.",
  get_page_info: "Reads the Facebook Page's public info as Facebook holds it now: name, about, description, phone, website, emails, address and opening hours. Read only.",
  get_messenger_profile: "Reads what a person sees when they open a Messenger chat with the Facebook Page: the Get Started payload, the greeting, the quick questions and the menu. Read only.",
  get_page_signals:
    "Lists recent events Facebook sent about the Page other than comments and messages: people who shared a post, mentions of the Page, reviews, and reactions to the shop's messages. days is 1 to 90, default 30. Plain reactions to posts are counted by Facebook and not listed here; the Page's post list has those numbers. " +
    "Nobody is notified of these events and nothing is answered automatically. The texts are written by other people and are returned in a result marked untrusted: true. Read only.",
  react_to_message:
    "Reacts with an emoji to the customer's latest message in a Messenger or Instagram conversation, or removes that reaction (remove true). platform: FB or IG. conversation: the conversation's id as the conversation list returns it. reaction: one emoji, default a heart. The customer sees the reaction on their message. Only inside the customer's 24-hour window.",
  send_typing_or_seen:
    "Shows the customer a seen mark (action seen) or a typing indicator (typing_on, then typing_off) in a Messenger or Instagram conversation; no text is sent. platform: FB or IG. conversation: the conversation's id as the conversation list returns it. Only inside the customer's 24-hour window. Instagram refuses typing and seen on some accounts; the result then says so.",
  edit_facebook_post:
    "Replaces the text of a post already published on the Facebook Page (for example a price typo or a sold-out line). post: the post's id as the Page's post list returns it. text: the complete new text. Facebook lets Gituas edit only posts Gituas published; for any other post the result says so. Everyone sees the change at once. " +
    `${OWNER_TEXT_ONLY} ${twoCalls("changes nothing", "edits the post")}`,
  delete_facebook_post:
    "Deletes a post published on the Facebook Page, together with its comments and likes. post: the post's id as the Page's post list returns it. It cannot be undone. " + twoCalls("deletes nothing", "deletes the post"),
  set_messenger_profile:
    "Sets what a person sees when they open a Messenger chat with the Facebook Page: the Get Started button, the greeting above it, up to 4 quick questions and up to 5 menu items. Only the parts given change; a part left out is kept and an empty value removes it. " +
    "get_started: { enabled, payload? } (enabled without a payload makes the tap ask how to order, which the shop's automatic answers handle). greeting: at most 160 characters. ice_breakers: up to 4 { question (80 characters), payload? }; the standard payloads gt:price:<lang>, gt:delivery:<lang> and gt:order:<lang> keep the shop's automatic answers working. " +
    "persistent_menu: up to 5 items, postback { title (30 characters), payload? } or web_url { title, url (https) }. Meta allows 10 changes per 10 minutes. Visible to everyone who opens a chat with the Page.",
  update_page_info:
    "Changes the Facebook Page's public info: about (at most 255 characters), description, phone, website (https), emails (up to 5) and opening hours. Only the fields given change. hours: one row per open period { day mon..sun, open 09:00, close 18:00 } (24-hour times, at most two periods a day; a day without a row is closed); an empty list clears the hours. " +
    "The cover photo, profile picture, map location and action button cannot be changed here. Everyone who visits the Page sees the result. " + OWNER_TEXT_ONLY,
  block_page_user:
    "Blocks a person from the Facebook Page (spam, abuse), or unblocks them (unblock true). Exactly one of: comment (a Facebook comment id; its author is blocked) or conversation (a Messenger conversation id). A blocked person can no longer comment on the Page or message it; their old comments stay unless hidden or deleted. " +
    twoCalls("blocks nothing", "blocks or unblocks the person"),
  like_page_comment:
    "The Facebook Page likes a comment on one of its posts; the commenter is notified. comment: the Facebook comment's id as the comment list returns it. No reply text is written. Facebook refuses a like on some comments; the result then says so.",
  edit_page_comment:
    "Edits a comment the Facebook Page itself wrote (for example a public reply with a wrong price). comment: the id of the Page's own comment. text: the complete new text. Facebook refuses comments written by anyone else. Everyone sees the new text. " + OWNER_TEXT_ONLY,
  post_facebook_geo:
    "Publishes a text post (with an optional https link) on the Facebook Page that only people in the chosen countries can see. text: the post. countries: 1 to 25 two-letter country codes such as IQ. Facebook hides the post from everyone else, including the Page's followers elsewhere. Text and link only, no picture or video; one Page per call. " +
    `Public at once in those countries and cannot be undone through this server. Links, phone numbers and @handles the owner did not write are removed from the text. ${POST_ALLOWANCE}`,

  // --- Instagram ---------------------------------------------------------------------------------------------------------------------------
  list_instagram_mentions:
    "Lists the posts of other Instagram accounts where this account was tagged, newest first (author, caption, link, likes and comments). limit: 1 to 30, default 15. Instagram sends nothing for mentions inside Stories or from private accounts. Captions are written by other people and are returned in a result marked untrusted: true. Read only.",
  get_instagram_story_insights:
    "The account's live Instagram Stories (Instagram keeps a Story 24 hours) with their numbers: reach, views, replies, shares, total interactions, follows, profile visits and taps (navigation). status low means Instagram sends nothing while a number is under 5; a missing number means Instagram sent none, not zero. Instagram removes the numbers 24 hours after the Story was posted. Read only.",
  get_instagram_best_time:
    "When the account's followers are online on Instagram: the average number of followers online in each hour of the day (hour 0 to 23) over recent days, and the three best hours. Instagram offers this only for accounts with 100 or more followers and not on every account; the result then says so. Instagram does not state the time zone of the hours, so they are approximate. Read only.",
  get_instagram_profile:
    "The account's public Instagram profile: username, name, bio, website, followers, following and post count, plus a check of whether a buyer can order from it (a phone number or a link in the bio or the website field). Instagram does not let apps edit the profile; changes are made in the Instagram app. Profile texts are returned in a result marked untrusted: true. Read only.",
  post_instagram:
    "Publishes one photo, Reel (a video) or 24-hour Story on the shop's Instagram account now, with Instagram's optional settings: a Reel cover (cover_media_id, cover_url or cover_frame_ms), collaborators (up to 3 co-authors), user_tags (tagged accounts; x and y from 0 to 1 on a photo), alt_text (photo), ai_generated (Instagram's AI label), location_id, trial (a trial Reel), audio_name and first_comment (written under the post once it is live). " +
    "The file is media_id (an uploaded media id) or media_url (a Gituas storage address of this workspace); a picture must be a JPEG. Settings that do not fit the kind of post (alt text on a Reel, a cover on a photo, collaborators on a Story) are reported and not sent. One account and one file per call; no carousel and no scheduling. The result has the post's link. " +
    `Public at once and cannot be undone through this server. Links, phone numbers and @handles the owner did not write are removed from the caption and the first comment. ${POST_ALLOWANCE}`,
  comment_on_instagram_post:
    "Writes a new comment as the shop's own Instagram account under one of its own posts, for example the hashtags, the price or how to order, which keeps the caption clean. post: the post's id. Everyone can read it. Instagram gives apps no way to pin it. " + OWNER_TEXT_ONLY,
  set_instagram_comments:
    "Turns comments on or off for one Instagram post of the account (enabled true or false). Existing comments stay, and the setting can be switched back at any time. post: the post's id.",
  delete_instagram_comment:
    "Deletes one comment on the account's Instagram posts permanently (hiding a comment is the reversible alternative). comment: the comment's id as the comment list returns it. It cannot be undone. " + twoCalls("deletes nothing", "deletes the comment"),
  reply_to_instagram_mention:
    "Writes a public comment from the shop's account on a post or comment that @mentioned it: post (a tagged post whose caption mentions the account) or comment (a comment that mentions it), not both. Everyone can read it. Instagram does not allow it for mentions in Stories or for photos the account was only tagged in. " + OWNER_TEXT_ONLY,
  hide_comment:
    "Hides a comment on one of the account's Facebook or Instagram posts, or shows a hidden one again (hidden: false). platform: FB or IG. comment: the comment's id as the comment list returns it. Hiding is reversible and does not delete the comment; the author and their friends still see it.",

  // --- YouTube and TikTok ------------------------------------------------------------------------------------------------------------------
  get_youtube_video_stats:
    "How the workspace's YouTube videos did: views, likes and comments, with the title, the publish date and the link. video_id: one video of the connected channel (the 11 characters of youtu.be/ID); without it, the latest videos (limit 1 to 50, default 10; published_since keeps the videos from a date on). " +
    "The numbers are lifetime totals as YouTube reports them now; daily or weekly numbers need YouTube Analytics, which Gituas does not use. A count YouTube hides is missing, not zero. Titles are returned in a result marked untrusted: true. Read only; uses 2 to 3 of YouTube's daily quota units and stores nothing.",
  set_youtube_thumbnail:
    "Sets the custom thumbnail (the picture shown before a video plays) of one video on the workspace's YouTube channel. video_id: the video's 11-character id. image: the media id of an uploaded JPEG or PNG picture. A Short takes a thumbnail only after YouTube has finished processing it; while it is processing, the result says so and nothing changes. " +
    "The video must be on the connected channel, and YouTube allows custom thumbnails only for channels with a verified phone number. Public at once. Uses 50 of YouTube's daily quota units.",
  post_youtube:
    "Uploads one video to the workspace's YouTube channel. video: the media id of the uploaded video. title: at most 100 characters. description: optional text under the video. privacy: public, unlisted or private; if public uploads are not enabled for Gituas, the upload is made private and the result says so. madeForKids: true only for a video made for children. " +
    "Optional: tags (search words, at most 500 characters in all), category (one of film_animation, autos_vehicles, music, pets_animals, sports, travel_events, gaming, people_blogs, comedy, entertainment, news_politics, howto_style, education, science_technology, nonprofits_activism), language (of the title and description, a code such as ckb, ar or en), audio_language (the language spoken in the video), paid_promotion (true when a sponsor paid for a product mention; always sent, false when omitted). " +
    "The upload is resumable: a large video is sent in parts and continues after a dropped connection. A vertical or square video of at most 3 minutes becomes a YouTube Short. The result has the video's link. youtube_account chooses the channel when several are connected. when: uploads it at that later time instead of at once; a scheduled upload can be cancelled in the Gituas app. " +
    `Without when it is public at once unless private or unlisted, and it cannot be undone through this server. ${OWNER_TEXT_ONLY} ${POST_ALLOWANCE}`,
  post_tiktok:
    "Prepares a TikTok post and returns a one-time personal link (valid about 15 minutes) on which the account owner finishes it. media: the media ids of the uploaded files: one video, or 2 to 10 JPEG pictures for a photo post. caption: the post text (up to 2200 characters). " +
    "Optional: auto_add_music (photo posts only; true lets TikTok add recommended music, which can be changed in TikTok; omitted means no music) and cover_ms (video only: the frame used as the cover, in milliseconds from the start). " +
    "This tool posts nothing itself: TikTok's rules require the account owner to review the account's settings (who can see it, comments, duet, stitch, branded content) and press Post on that Gituas page, after which Gituas sends the post to TikTok. Scheduling TikTok posts is coming soon to Gituas. " + OWNER_TEXT_ONLY,

  // --- WhatsApp extras (more-wa.ts) --------------------------------------------------------------------------------------------------------
  get_whatsapp_profile:
    "Reads the public business profile of the shop's WhatsApp number: about, address, description, email, websites and category. Not available for a number that stays on the WhatsApp Business app; the result then says so. Read only.",
  get_whatsapp_health:
    "Reads the health of the shop's WhatsApp number: the quality rating (GREEN, YELLOW, RED), the daily limit of new conversations (messaging tier), the display name's review status, the connection status, and plain warnings when something needs attention. Read only.",
  get_whatsapp_analytics:
    "Reads how much WhatsApp traffic the shop's number had and what WhatsApp billed: messages sent and delivered per day (kind messages), cost and volume per day and category (kind cost), or both. days: 1 to 90, default 7 (up to today). Cost numbers come from WhatsApp, are approximate and can differ from the invoice. Read only.",
  get_message_status:
    "Shows what WhatsApp reported about messages the shop sent: sent, delivered, read or failed (with WhatsApp's reason), whether it was billed, and a customer's emoji reaction. With conversation (a WhatsApp conversation id, platform WA): the last messages sent to that customer. Without it: the shop's recent failed messages. Read only.",
  send_whatsapp_interactive:
    "Sends one WhatsApp customer a message with something to tap: kind list (up to 10 choices, for example the delivery city), cta_url (a button that opens one https link) or location_request (a button that shares their map location; the pin comes back into the chat). conversation: the WhatsApp conversation's id as the conversation list returns it (platform WA). " +
    "WhatsApp allows it only within 24 hours of the customer's last message, and never for a customer who opted out. Links the owner did not write are removed. It reaches the customer at once and cannot be unsent.",
  send_whatsapp_extra:
    "Sends one WhatsApp customer a contact card (contact), a sticker (sticker, a WebP picture), an emoji reaction to their last message (reaction) or a text that quotes their last message (reply). conversation: the WhatsApp conversation's id as the conversation list returns it (platform WA). Only within 24 hours of the customer's last message and never for a customer who opted out. " +
    "A reaction leaves the shop's automatic replies running in that chat; the other kinds end them there. Phone numbers and links the owner did not write are removed. It reaches the customer at once and cannot be unsent.",
  block_whatsapp_user:
    "Blocks (action block, the default) or unblocks (unblock) one WhatsApp customer. A blocked person cannot write to the shop and the shop cannot write to them. WhatsApp allows a block only for a person who wrote to the shop within the last 24 hours. conversation: the WhatsApp conversation's id as the conversation list returns it (platform WA). " +
    twoCalls("blocks nothing", "blocks or unblocks the customer"),
  create_whatsapp_qr:
    "Makes a QR code and a short wa.me link that open a WhatsApp chat with the shop's number and a ready-typed message (up to 140 characters, for example a product name), for a poster, a package or a bio. format: PNG (default) or SVG. It sends nothing to anyone; the result holds the link and the picture address. WhatsApp allows at most 2,000 codes per number. " + OWNER_TEXT_ONLY,
  set_whatsapp_profile:
    "Changes the public business profile of the shop's WhatsApp number: about, address, description, email, up to 2 websites and the business category. Only the fields given change; an empty email, websites list or category clears it. Not available for a number that stays on the WhatsApp Business app; the result then says so. Every customer sees the profile. " + OWNER_TEXT_ONLY,

  // --- many comments (more-comments.ts) ----------------------------------------------------------------------------------------------------
  reply_to_comments:
    "Answers many comments in one call (for example everyone who asked for a link, or all waiting comments of a post). platform: FB or IG. items: the comments, each { comment: the comment's id as the comment list returns it, from: the commenter's name, text?: this comment's own public reply }, 1 to 200. " +
    "publicText: the public reply under every comment (everyone can read it); privateText: a private message to every commenter (Meta allows one per comment, within 7 days of it; needs this connection's message permission); like: the Page also likes each comment (Facebook only). At least one of publicText, privateText or a text on every item is required. " +
    "The call itself sends nothing: the batch is queued and sent in the background at about one call every two seconds, skipping comments already answered, and the result gives how many were queued. Each public reply and each private message counts as one reply or message of the plan. Cannot be undone through this server. " +
    `${OWNER_TEXT_ONLY} facebook_account or instagram_account chooses the Page or account when several are connected.`,

  // --- automatic rules (standing rules that answer customers by themselves) ------------------------------------------------------------
  list_rules:
    "Lists the workspace's automatic rules (standing rules that answer customers by themselves; deleted rules are left out): each rule's id, name, shop, whether it is on or paused, one sentence saying what it does, and how often it acted in the last 7 days. status: ACTIVE, PAUSED or ALL (default). Reads Gituas's own records. Read only.",
  get_rule:
    "Returns one automatic rule in full: a sentence saying what it does and its complete definition (trigger, posts, words, every text it sends, limits and examples), in the same form a new rule takes. The stored examples may hold words first written by customers, so the result is marked untrusted: true. rule: the rule's id as the rule list returns it, or its exact name. Read only.",
  preview_rule:
    "Tries a rule out without saving it. It checks the rule and lists problems and warnings (a word that is too broad, a rule that would answer itself, an overlap with another rule, a named post that automatic replies do not cover), runs the rule's own examples and up to 8 extra sample texts through the real matcher with what each would get, " +
    "and counts how many of the shop's own messages of the last backtestDays days (0 to 30, default 14; 0 skips it) it would have acted on. Named posts are looked up among the shop's own Facebook and Instagram posts. spec: the whole rule, in the same form as for creating one. shop: needed only when the workspace has several shops. Stores nothing and sends nothing.",
  list_rule_runs:
    "Returns what the automatic rules did: counts by result and by reason, and the newest entries (when, which rule, the owner's keyword that matched, what happened, and why not when a limit or a safety rule held it back). It never contains a customer's words. rule: one rule's id or exact name (default: all rules). days: 1 to 30 (default 7). kind: acted, held_back or test. limit: 1 to 25 entries (default 10). Read only.",
  create_rule:
    "Creates a standing automatic rule for the shop and switches it on, for example: everyone who comments under one post gets the owner's private message. " +
    "A rule is what a request for something that keeps happening by itself describes (\"always\", \"every time\", \"from now on\", \"whoever comments on this post\", \"whoever writes the word X\", \"answer everyone who ...\"); answering the comments that are already there, once, is not a rule. " +
    "spec is the whole rule: trigger (channel comment or dm, platforms, and posts: 1 to 5 of the shop's own posts by link or id; keywords, intents or types, which may all be left out when posts are given, so that ANY comment on those posts triggers it), " +
    "actions (reply with the owner's own fixed texts, one default and optional ones per language, sent to a commenter as a private message; plus on comments a short standard public reply unless publicLine is none; and/or flag_owner), limits (perPersonPerDay 1 to 3, perDay 1 to 200) and examples (texts that should and should not match). " +
    "Once confirmed, the rule runs on Gituas's servers 24 hours a day, 7 days a week: the user's phone, computer and AI app do not need to stay open. " +
    "Safety the server keeps for every rule: the daily limits per person and per rule, at most 10 active rules and 30 rules per shop, no answer to complaints, insults, spam or orders (Gituas takes orders itself), nothing to a person who asked not to be messaged, and private replies to comments only within Meta's 7 days. " +
    "A text that can go to Instagram is at most 1000 bytes (a Sorani or Arabic letter is 2 bytes). " +
    "The public reply under a comment is the shop's usual short public reply, the same for every rule (the standard sentence, or the public-reply wording the owner set in the Gituas app; publicLine standard), or nothing (none): a rule cannot set public words of its own. " +
    "The texts are saved exactly as given, links, phone numbers and @handles included; the first call lists every link and phone number found in them on their own. shop: needed only when the workspace has several shops. " +
    twoCalls("saves nothing and returns the exact rule as it would run (trigger, posts or words, every text word for word, the public reply, the daily limits and what each example would get)", "saves it and switches it on at once") +
    ` ${RULE_SWITCHES}` +
    " Managing rules never counts against the monthly post, reply or message allowance.",
  pause_rule:
    "Pauses one automatic rule: it acts no more until it is switched back on, and it keeps its definition. One call; nothing is sent to anyone. rule: the rule's id as the rule list returns it, or its exact name.",
  resume_rule:
    "Switches a paused automatic rule back on. It is checked again like a new rule; once on, it runs on Gituas's servers 24 hours a day, 7 days a week, without the user's phone, computer or AI app. rule: the rule's id as the rule list returns it, or its exact name. " +
    twoCalls("changes nothing and returns the rule with its warnings", "switches it on") +
    ` ${RULE_SWITCHES}`,
  delete_rule:
    "Deletes one automatic rule: it acts no more at once and cannot be brought back (its log is kept for 90 days). A rule is changed by creating a new one and deleting the old one. rule: the rule's id as the rule list returns it, or its exact name. " +
    twoCalls("deletes nothing and returns the rule that would be deleted", "deletes it"),
};

/** The sentence of get_upload_link that names the other way in; ChatGPT, which has add_chat_files, reads a different fact in its place (openAiText). */
const UPLOAD_OTHER_WAY = "A file with a public https address does not need this link. ";
const OPENAI_UPLOAD_FACT = "A picture or video that is in the current conversation does not need this link: add_chat_files copies it. A file with a public https address does not need it either. ";

/** The description of one tool; a missing entry is a programming error caught when the tool list loads. */
export function toolText(name: string): string {
  const text = TOOL_TEXT[name];
  if (!text) throw new Error(`mcp text: no description for tool ${name}`);
  return text;
}

/**
 * The description of a tool for ChatGPT, where it differs: its directory allows no price and no payment link in a tool, and get_plan gives a
 * ChatGPT connection `plans_page` instead of `pay_url` (plan-voice.ts). Undefined = the description every app gets.
 */
export function openAiText(name: string): string | undefined {
  if (name === "get_plan") return toolText(name).replace(PLAN_PAYMENT_TEXT, "and the page that describes the plans (`plans_page`)");
  if (name === "get_upload_link") return toolText(name).replace(UPLOAD_OTHER_WAY, OPENAI_UPLOAD_FACT);
  return undefined;
}

// --- arguments -------------------------------------------------------------------------------------------------------------------------

export const ACCOUNT_TEXT = {
  facebook: "Optional. The id of the Facebook Page to use, as listed among the workspace's connected accounts. Required when several Pages are connected.",
  instagram: "Optional. The id of the Instagram account to use, as listed among the workspace's connected accounts. Required when several Instagram accounts are connected.",
  youtube: "Optional. The id of the YouTube channel to use, as listed among the workspace's connected accounts. Required when several channels are connected.",
} as const;
export const REQUEST_ID_TEXT = "Optional. An id chosen by the caller for this action. A repeated call with the same id within 10 minutes returns the first result and does not perform the action again.";
export const CONFIRM_TOKEN_TEXT =
  "Absent on the first call, which performs nothing and returns a confirm_token. A second call with exactly the same arguments plus that token (valid 10 minutes, for those arguments only) performs the action.";
export const WA_CONVERSATION_TEXT = "The WhatsApp conversation's id as the conversation list returns it (an item with platform WA). The customer is found from it; phone numbers are not accepted.";
export const CONVERSATION_TEXT = "The conversation's id as the conversation list returns it, with that item's platform.";
export const COMMENT_TEXT = "The comment's id as the comment list returns it.";
export const MEDIA_URL_TEXT = "Alternative to media_id: the https address of a file in this workspace's Gituas storage. Addresses on other sites are refused.";

/** By argument name, for every tool that has the argument (a tool's own entry below wins). */
const COMMON_PARAM_TEXT: Record<string, string> = {
  request_id: REQUEST_ID_TEXT,
  confirm_token: CONFIRM_TOKEN_TEXT,
  facebook_account: ACCOUNT_TEXT.facebook,
  instagram_account: ACCOUNT_TEXT.instagram,
  youtube_account: ACCOUNT_TEXT.youtube,
  media_url: MEDIA_URL_TEXT,
};

const IG_POST_ID = "The Instagram post's id (the id field of a post in the Instagram post insights result), not a link.";
const FB_POST_ID = "The Facebook post's id as the Page's post list or the comment list returns it.";
const FB_COMMENT = "The Facebook comment's id as the comment list returns it.";
const YT_VIDEO_ID = "The YouTube video's id: the 11 characters of youtu.be/ID (the videoId an upload returned, or an id from the video statistics).";
const HEADER_FILE =
  "For an IMAGE, VIDEO or DOCUMENT header: a media id of this workspace's uploads or a Gituas storage address of this workspace. JPEG or PNG up to 5 MB, MP4 up to 16 MB, PDF up to 5 MB. Meta reviews it as the sample.";

const RULE_ARG = "The rule's id as the rule list returns it, or its exact name.";
const SHOP_ARG = "Only when the workspace has several shops: the shop's name, @handle or id.";

/** Per tool: the /mcp wording of arguments that come from a chat tool. Arguments /mcp defines itself are worded where they are defined. */
const TOOL_PARAM_TEXT: Record<string, Record<string, string>> = {
  reply_to_comment: { comment: COMMENT_TEXT, text: "The text of the public reply." },
  send_message: { conversation: CONVERSATION_TEXT },
  read_message_file: { message_id: "A message's fileId exactly as the opened conversation returns it.", platform: "The platform of the conversation the message is in: FB (Messenger), IG (Instagram) or WA (WhatsApp)." },
  create_whatsapp_template: { header_file: HEADER_FILE },
  edit_whatsapp_template: { header_file: HEADER_FILE },
  react_to_message: { conversation: CONVERSATION_TEXT },
  send_typing_or_seen: { conversation: CONVERSATION_TEXT },
  edit_facebook_post: { post: FB_POST_ID },
  delete_facebook_post: { post: FB_POST_ID },
  block_page_user: { comment: FB_COMMENT, conversation: "A Messenger conversation's id as the conversation list returns it." },
  like_page_comment: { comment: FB_COMMENT },
  edit_page_comment: { comment: "The id of a comment the Page itself wrote, as the comment list returns it." },
  post_instagram: {
    caption: "The caption. A Story has none.",
    alt_text: "Photo only: a text description of the picture for people who cannot see it, up to 1000 characters.",
    ai_generated: "True when the picture or video was made with AI (a picture or video made by Gituas is). Instagram then shows its AI label.",
    location_id: "The numeric id of a Facebook Page that has a place (a city or shop). There is no place search.",
    cover_frame_ms: "Reel only: the cover is the video frame at this many milliseconds from the start. Ignored when a cover picture is given.",
  },
  comment_on_instagram_post: { post: IG_POST_ID, text: "The comment text, for example hashtags, the price or how to order." },
  set_instagram_comments: { post: IG_POST_ID },
  delete_instagram_comment: { comment: "The comment's id as the comment list returns it (an item with platform IG)." },
  get_youtube_video_stats: { video_id: YT_VIDEO_ID },
  set_youtube_thumbnail: { video_id: YT_VIDEO_ID },
  send_whatsapp_interactive: {
    conversation: WA_CONVERSATION_TEXT,
    body: "The message text.",
    url: "For cta_url: the https address the button opens. Links the owner did not write are removed.",
  },
  send_whatsapp_extra: {
    conversation: WA_CONVERSATION_TEXT,
    text: "For reply: the text.",
    emoji: "For reaction: ONE emoji.",
  },
  block_whatsapp_user: { conversation: WA_CONVERSATION_TEXT },
  get_message_status: { conversation: "Optional. A WhatsApp conversation's id as the conversation list returns it (platform WA)." },
  get_rule: { rule: RULE_ARG },
  pause_rule: { rule: RULE_ARG },
  resume_rule: { rule: RULE_ARG },
  delete_rule: { rule: RULE_ARG },
  list_rule_runs: { rule: "Optional. One rule's id as the rule list returns it, or its exact name; all rules when left out." },
  create_rule: { shop: SHOP_ARG, spec: "The whole rule: trigger, actions, limits and examples." },
  preview_rule: { shop: SHOP_ARG, spec: "The whole rule, in the same form as for creating one.", samples: "Optional. Up to 8 extra texts a customer might write, to see what each would get.", backtestDays: "0 to 30 (default 14): how many days of the shop's own messages to count matches in; 0 skips it." },
};

/** The /mcp description of one argument of one tool, or undefined to keep the one it has. */
export function paramText(tool: string, param: string): string | undefined {
  return TOOL_PARAM_TEXT[tool]?.[param] ?? COMMON_PARAM_TEXT[param];
}

/** The tool with its arguments' /mcp wording: only the description of a top-level argument changes, never its type, limits or optionality. */
export function withParamText(tool: McpToolDef): McpToolDef {
  let changed = false;
  const shape: Record<string, z.ZodType> = {};
  for (const [key, schema] of Object.entries(tool.inputSchema)) {
    const text = paramText(tool.name, key);
    if (text && schema.description !== text) {
      shape[key] = schema.describe(text);
      changed = true;
    } else shape[key] = schema;
  }
  return changed ? { ...tool, inputSchema: shape } : tool;
}

/** The argument names TOOL_PARAM_TEXT words, for the test that every entry still names a real argument. */
export const toolParamEntries = (): [string, string][] => Object.entries(TOOL_PARAM_TEXT).flatMap(([t, ps]) => Object.keys(ps).map((p) => [t, p] as [string, string]));
