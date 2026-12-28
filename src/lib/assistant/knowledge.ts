// What the assistant knows about Gituas itself. The prices, the numbers of each plan, the account caps and the
// period are read from the same tables the product runs on, so this text cannot drift from them; what is not
// switched on for this deployment (the Max plan, AI video, AI pictures) is left out, so the assistant does not send
// an owner to a screen or a plan that does not exist. Everything else is written by hand from the code, and the
// assistant is told to state nothing that is not here or in the account's own data.

import { BOOST_NO_CAP, DAILY_ANALYSES } from "@/lib/boost/caps";
import { MODEL_CATALOG } from "@/lib/ai/catalog";
import { OPTIONAL_SHARE } from "@/lib/ai/meter";
import { AI_USD, MCP_LATER_USD, MCP_LAUNCH_SEATS, MCP_USD, MCP_YEAR_PLAN, PERIOD_DAYS, SHOP_USD, STARTER_CREDIT_USD, TOPUP_MARGIN, TOPUP_USD } from "@/lib/billing/prices";
import { TRIAL } from "@/lib/billing/trial-limits";
import { WELCOME_TOKENS } from "@/lib/billing/welcome";
import { TIKTOK_HELP_NOTE } from "@/lib/chat/tiktok-words";
import { planUnits } from "@/lib/billing/units";
import { FREE_MCP_MESSAGES_PER_MONTH, FREE_MCP_POSTS_PER_MONTH, FREE_MCP_READS_PER_DAY, FREE_MCP_REPLIES_PER_MONTH } from "@/lib/mcp/limits";
import { SHOP_ACCOUNT_CAP } from "@/lib/oauth/account-limit";
import { profileEnabled } from "@/lib/shop/profile-shared";
import { rulesEnabled } from "@/lib/shop/rules/enabled";

/**
 * A buyer abroad once said "the payment here is only for Iraq" and the chat agreed, so a customer ready to pay left (2026-12-14). The
 * owner set Wayl up and tested it: the page shows the price in US dollars in English, and a Visa or Mastercard card is one of its two ways.
 */
const PAY_ABROAD =
  "Paying from outside Iraq works: Wayl's page is in English with the price in US dollars, and it takes bank cards (Visa, Mastercard and other credit cards) from any country, after a WhatsApp code (foreign numbers work). The card itself is charged in Iraqi dinar; the payment page shows that amount before paying, and a bank abroad converts it at its own rate. Never say or agree that payment is only for Iraq. If someone abroad cannot pay, say a bank card works from abroad, and offer support for help.";
import { AI_PLAN_LIMITS, AI_PLANS, AI_TIER_CAPS, aiPlanOpusUsd, SHOP_LIMITS, STORE_PLANS, type StorePlan } from "@/lib/shop/plans";
import { SUPPORT_WHATSAPP_DISPLAY } from "@/lib/support";

/** What is switched on in this deployment, and what this account has. */
export interface KnowledgeFeatures {
  /** Max can be bought now, or a shop of this account is on it already. */
  max: boolean;
  /** The AI video section exists. */
  video: boolean;
  /** AI pictures can be made in Publish. */
  pictures: boolean;
  /** Telegram is switched on for this workspace (left out while it is off, so the sheet is unchanged). */
  telegram?: boolean;
}

const LABEL: Record<StorePlan, string> = { FREE: "Free", MERCHANT: "Merchant", PRO: "Pro", MAX: "Max", UNLIMITED: "Test (no limits)" };

const usd = (n: number) => `${n} US dollars`;
const units = (credit: number) => {
  const u = planUnits(credit);
  return `about ${u.replies.toLocaleString("en-US")} AI replies or about ${u.videos.toLocaleString("en-US")} AI videos (one shared budget, so one or the other)`;
};

const AI_LABEL = { FREE: "Free", BASIC: "Basic", PRO: "Pro", MAX: "Max" } as const;

/** The chat's model picker, read from MODEL_CATALOG: which paid plan opens which models, and how a reply is charged. */
export function modelPickerFacts(): string {
  const open = MODEL_CATALOG.filter((m) => m.supportsTools);
  const names = (min: "FREE" | "BASIC" | "PRO" | "MAX") => open.filter((m) => m.minPlan === min).map((m) => m.label).join(", ");
  const steps = [
    ["any workspace on a paid plan (a paid Gituas AI plan or a paid shop plan)", "FREE"],
    ["Basic adds", "BASIC"],
    ["Pro adds", "PRO"],
    ["Max adds", "MAX"],
  ] as const;
  const groups = steps.map(([who, min]) => (names(min) ? `${who}: ${names(min)}` : "")).filter(Boolean).join("; ");
  return `- Model picker in the chat: Claude Haiku is the standard model. The owner may pick another model for a chat; ${groups}. Auto is also in the picker: for each message it picks the cheapest model that does the job (ordinary replies and captions on a cheap model, long plans, strategy, video scripts and multi-step work on Claude Opus when the plan opens it, else on the standard Haiku); it is never the default and is charged like the model it picks. A model the plan does not open is shown with the plan that opens it. Each reply is charged at its real cost against the plan's AI allowance, and once ${Math.round(OPTIONAL_SHARE * 100)} percent of it is used, against the top-up credit. A Free workspace has Claude Haiku only: its welcome gift credit, a bought top-up and the Free trial do not open the other models, and voice messages in the chat and web research for a product also need a paid plan.`;
}

/** One line per AI plan (what a new account can buy): price per workspace per month, accounts, MCP; then the top-up packs and MCP. */
export function aiPlanFacts(f: KnowledgeFeatures = { max: true, video: true, pictures: true }): string {
  const lines = AI_PLANS.filter((plan) => plan !== "MAX" || f.max).map((plan) => {
    const l = AI_PLAN_LIMITS[plan];
    const price = AI_USD[plan];
    const parts = [
      price ? `${usd(price)} per workspace per month` : `free (Claude Haiku only, no AI pictures and no AI videos, and a small monthly allowance for the words); a new workspace gets a free trial of the first ${TRIAL.orders} orders or ${TRIAL.replies} AI replies (whichever comes first), and workspaces from before the trial keep their one-time ${usd(STARTER_CREDIT_USD)} starter credit; every workspace also gets a one-time welcome gift of ${WELCOME_TOKENS.toLocaleString("en-US")} free AI tokens, added to its top-up balance`,
      price ? "prices are in US dollars only: always quote the dollar price, never a dinar amount or an exchange rate; Wayl takes the payment by bank card (Visa, Mastercard and other credit cards). " + PAY_ABROAD : "",
      price ? `an AI allowance shared by every AI feature, worth ${units(l.aiUsd)} for each month paid` : "",
      price ? `no daily or monthly count of ${["AI replies", f.video ? "videos" : "", f.pictures ? "pictures" : "", "buyer voice notes"].filter(Boolean).join(", ")}: the AI credit is the only limit (for buyer voice notes there is also the stop against floods, named under voice notes)` : "",
      `up to ${l.accounts} connected accounts per platform`,
      l.mcpUnlimited ? "MCP Unlimited included" : `MCP: ${FREE_MCP_POSTS_PER_MONTH} posts, ${FREE_MCP_REPLIES_PER_MONTH} comment replies and ${FREE_MCP_MESSAGES_PER_MONTH} messages a month, reading free up to a fair-use limit (${FREE_MCP_READS_PER_DAY} platform reads a day)`,
    ];
    if (aiPlanOpusUsd(plan) > 0) parts.push("part of the allowance may go to the strongest AI model (Claude Opus)");
    return `- ${AI_LABEL[plan]}: ${parts.filter(Boolean).join("; ")}.`;
  });
  const packs = Object.values(TOPUP_USD).map(usd).join(", ");
  lines.push(`- Top-up credit: packs of ${packs} of AI, bought any time, never expire. The plan's allowance is used first; once ${Math.round(OPTIONAL_SHARE * 100)} percent of it is used, the top-up pays for AI replies, videos and the other optional features, and the rest of the allowance stays for reading buyers' messages and orders. What a top-up pays is charged at the AI cost plus ${Math.round(TOPUP_MARGIN * 100)} percent; it keeps the AI going when the allowance is used up.`);
  lines.push(modelPickerFacts());
  lines.push(`- MCP Unlimited: ${usd(MCP_LATER_USD)} a month on its own, no monthly cap on posts, comment replies and messages, and no daily limit on platform reads (Pro and Max include it); only safety stops against a looping app: 3,000 calls in 24 hours, 300 customer files opened and 30 YouTube uploads a day. Uploaded files: 10 GB a month on the Free AI plan (also with MCP Unlimited alone), 50 GB on a paid AI plan. Launch price: the first ${MCP_LAUNCH_SEATS} paying customers pay ${usd(MCP_USD.UNLIMITED)} for their first month only; every month after it is ${usd(MCP_LATER_USD)}. Yearly: ${usd(MCP_USD[MCP_YEAR_PLAN])} a year for everyone (one month free), paid on the Billing page.`);
  return lines.join("\n");
}

/** One line per plan: price per shop per month, and what it includes. */
export function planFacts(f: KnowledgeFeatures = { max: true, video: true, pictures: true }): string {
  return STORE_PLANS.filter((plan) => plan !== "MAX" || f.max)
    .map((plan) => {
      const l = SHOP_LIMITS[plan];
      const price = SHOP_USD[plan];
      const parts = [
        price ? `${usd(price)} per shop per month` : "free",
        l.posts === null ? "automatic replies on all posts" : `automatic replies on the newest ${l.posts} posts`,
        `up to ${l.repliesPerDay.toLocaleString("en-US")} automatic replies a day`,
        l.smartPerMonth > 0 ? `${l.smartPerMonth.toLocaleString("en-US")} AI-written replies a month` : "no AI-written replies",
        l.voiceNotesPerDay > 0 ? `${l.voiceNotesPerDay} buyer voice notes read a day` : "no voice-note reading",
        (DAILY_ANALYSES[plan] ?? 1) >= BOOST_NO_CAP ? "no daily count of Boost analyses (the AI allowance is the limit)" : `${DAILY_ANALYSES[plan] ?? 1} Boost analysis a day`,
      ];
      if (f.video) parts.push(l.videosPerMonth > 0 ? `up to ${l.videosPerMonth} AI video ads a month (no daily count)` : "no AI video ads");
      if (f.pictures) parts.push(l.imagesPerMonth > 0 ? `${l.imagesPerMonth} AI pictures a month (no daily count)` : "no AI pictures");
      parts.push(plan === "MAX" ? "the strongest AI model (Claude Opus) for replies, post analysis and video scripts" : "the standard AI model (Claude Haiku)");
      return `- ${LABEL[plan]}: ${parts.join("; ")}.`;
    })
    .join("\n");
}

const videoSection = (f: KnowledgeFeatures) =>
  `- AI video: the AI writes the script, reads it aloud and makes a short video. The video language is the owner's choice (Sorani Kurdish, Arabic or English) and the whole video follows it: the script, the on-screen text, the voice, the layout and the post text; Sorani is the default; the owner names the language they want (the language they write their message in does not decide it), and a shop can save its own video language (Video section, daily video card). Two formats: an ad (about 35 seconds, five or six scenes) that promotes the brand or a product, and a story or content video (about 60 to 70 seconds), which needs no product, price or phone number. An ad is always about 35 seconds; a story is about 60 to 70 seconds, and when the owner's idea asks for a short video Gituas aims for about 30 seconds but cannot promise it. A story, in any video language, is told from ONE real, well-documented case, read from its English Wikipedia article when that article can be read and retold in new words (when it cannot be read, the video card says the story was told from memory and the facts must be checked): the case the owner names, or, when the owner names none (only a genre or a wish such as a historical crime mystery), one that Gituas chooses itself and shows, with a link to its article, on the video card. Gituas chooses a case only when the owner names none. When the owner pastes the facts themselves (news reports, an article, a long brief), that text is the source of truth: the story is told only from it (no Wikipedia lookup, no fact added) and the video card and the post caption say the source is the owner's own text. Pictures the owner attaches to the same chat message (up to six) are used as the story's photos before any Wikimedia photograph, and need no credit line. Free-licence photographs from Wikimedia Commons are used where free ones are found (not every part of a story gets one; the owner can switch the photographs off), and they are credited in the post caption and on the last scene of the video, so the credits must stay with the video. If the owner wants an invented story instead, the idea must contain the word fiction (the post then says it is fiction and has no real photographs). Shape: a video is vertical 9:16 (for Reels, Stories and TikTok) by default; a story can be made wide 16:9 for YouTube (the Shape choice in the Video section, or by asking the chat for a YouTube or 16:9 video); an ad is always vertical. A single AI video is not uploaded to YouTube from the Video section or the chat: the owner downloads the finished video in the Video section (the Download and Copy caption buttons give the file and its caption with the photo credits) and adds it in Publish (YouTube needs a video) or in YouTube Studio. The daily video plan below can post to YouTube by itself, once the owner has said who may watch and whether the videos are made for kids. A video the owner attaches in the chat is edited (cut, joined, resized, with music, words or subtitles) instead; a new AI video follows only pictures and text. A one-off real story is never posted by itself: the owner reads it first. "Let Gituas review and improve my idea first" makes Gituas read the page and its earlier videos and rewrite the idea before the video is made; switched off, the owner's words go straight to the video maker exactly as written. In the Video section the switch for a story starts off; in the chat the switch under the message box decides, unless the owner says otherwise in words, and the result says whether the idea was reviewed or used exactly as written. With no plan of its own, the daily video makes a story only for a page that grows or earns from its content and has described its channel (every other page gets an ad), and that story is left as a draft to read first. The owner can also tell the chat "every day make me a video like this and post it": that saves a daily plan with the owner's own words (the same idea every day; when it names no case, a different real case each day), the kind of video, its shape, the photographs and the platforms it is posted to by itself (Facebook, Instagram, YouTube, which needs the owner's answers about who may watch and whether it is made for kids). Only a story told from a read article, about a case that is not very recent, is posted by itself; a story told from memory or about a very recent case waits as a draft, with a note in the Video section. The Video section shows the plan in one line, and can switch the daily video off or remove the plan. It does not make long videos of several minutes or documentaries. There is no count of videos per day. A paid Gituas AI plan (Basic, Pro, Max) has no monthly number either: its AI credit is the only limit. Without one, on an older per-shop plan, that plan's monthly number, counted across the whole account, is the limit. (One thing stops the day: when a video fails after its voice was already made, no new video starts until tomorrow.) ${f.max ? "Two kinds: Lite (script by the fast model) and Pro (script by the strongest model, on the Max plan)." : "The script is written by the fast model."} It can use the owner's reference pictures and clips, can plan the day's video itself, can be posted right away, or one can be made every day by itself.`;

/**
 * The setup questions and the weekly note exist only while BUSINESS_PROFILE_ENABLED=1, so the sentence about them is there only then
 * (the sheet must not send an owner to something this deployment does not have). Worded to promise nothing: the note counts the shop's
 * own records, is not market data and predicts nothing.
 */
function coachSentence(): string {
  if (!profileEnabled()) return "";
  return `
  The short optional setup questions (opened from Today or Settings) let the owner say what they want from Gituas (sell, grow an audience, get enquiries or something else), what the page is about and who it is for; the answers shape replies and captions, and only the facts the owner switches on are ever told to buyers. Every Sunday morning Gituas also writes a short note on the shop's own numbers (orders, messages, posts), reworded by AI on a paid plan while the AI allowance has room or a top-up balance pays, and by fixed rules otherwise; it is not market data and predicts nothing, and the owner reads it on Today or with the chat's "Weekly note" button.`;
}

/**
 * The owner's automatic rules exist only while SHOP_RULES_ENABLED=1, so the sentence about them is there only then (the sheet must not
 * promise a feature this deployment does not have). Worded as the rules really behave: the owner's own fixed text, no AI, limited.
 */
function rulesSentence(): string {
  if (!rulesEnabled()) return "";
  return `
  Automatic rules: the owner can ask the chat for a rule in plain words, such as "when someone comments info, send them the delivery details". A rule looks for the words the owner lists, or for the kind or topic of the message that Gituas already works out, and then sends the owner's own fixed text to the person who wrote (a private reply to a comment, or an answer in the chat) and/or puts the message under "needs you". A rule uses no AI of its own: no AI writes its text, and it only compares the message with the owner's words and with the labels Gituas already works out for automatic replies. It answers each person once within the limits shown on its card, never answers orders, complaints, abuse or spam, never answers a message that asks Gituas to stop writing, and works only while automatic replies are on. Where Gituas answers with the product card (a post or chat that has a product), a reply rule stays silent and the card goes out, unless the owner chooses that the rule's text is sent instead of the card; the chat asks which. On Instagram a rule's text may be at most 1,000 bytes (about 450 Sorani or Arabic letters), because Instagram rejects a longer message; a text that long is never cut short, the owner shortens it. With several shops the rule is made for the shop the owner names. It cannot wait for a timer, pause a conversation, write first or write to many people. The chat shows the rule with examples and starts it at once; it can be paused by asking, and deleting it asks for Confirm.`;
}

/** Owner alerts on Telegram: said only while TELEGRAM_OWNER_ALERTS is on, so the sheet is byte-identical with the flag off. */
function ownerAlertsSentence(): string {
  if (process.env.TELEGRAM_OWNER_ALERTS !== "1") return "";
  return " The owner can also link their own Telegram to the bot on the Telegram page (the card Get alerts on Telegram, also a line in Settings): the bot then sends the owner a short alert when a message waits for them on any platform, when an order comes in, when a connected account stops working or when the plan is about to end. Each kind can be switched off, and the owner chat can ask for the one-time link or the switches.";
}

/** Only while Telegram is switched on for the workspace (KnowledgeFeatures.telegram). */
function telegramSection(): string {
  return `- Telegram: the owner connects the shop's own Telegram bot (made in the BotFather chat in Telegram, about 3 minutes). The bot's token is pasted on the Telegram page only, never in the chat. Buyers who press Start in the bot get the same automatic replies, product cards and order taking as on the other platforms, and the owner answers from that page's inbox. Channels and groups where the bot is an admin can be posted to (text, pictures, video, albums, polls), scheduled, edited, deleted and pinned, from Publish or from the chat; the bot's name, picture, greeting, commands and menu button are set on the page or by asking the chat. The chat can also read the Telegram chats, send replies, and show the channel member counts. Telegram gives bots no per-post view counts, only the member count. To connect, open the Telegram page (also a row in Settings) or ask the chat for the Telegram guide.${ownerAlertsSentence()}\n`;
}

/** The most buyer voice notes one shop reads in a day on each paid AI plan (a stop against a flood), from AI_TIER_CAPS. */
function voiceFloodStops(f: KnowledgeFeatures): string {
  const at = (plan: "BASIC" | "PRO" | "MAX") => `${AI_TIER_CAPS[plan].voiceNotesPerDay.toLocaleString("en-US")} (${AI_LABEL[plan]})`;
  return f.max ? `${at("BASIC")}, ${at("PRO")} or ${at("MAX")}` : `${at("BASIC")} or ${at("PRO")}`;
}

/** The newest posts that automatic replies cover on a paid AI plan, from the store tier the plan gives. */
function aiPlanPosts(f: KnowledgeFeatures): string {
  const covered = (plan: "BASIC" | "PRO") => {
    const n = SHOP_LIMITS[AI_TIER_CAPS[plan].store].posts;
    return n === null ? "all posts" : `the newest ${n} posts`;
  };
  return `${AI_LABEL.BASIC} covers ${covered("BASIC")}, ${f.max ? `${AI_LABEL.PRO} and ${AI_LABEL.MAX}` : AI_LABEL.PRO} ${covered("PRO")}`;
}

/** The product, section by section. */
/** What Gituas does and where each thing is (the screens), without the plans. */
export function product(f: KnowledgeFeatures): string {
  const makes = f.video || f.pictures ? ", makes AI " + [f.pictures ? "pictures" : "", f.video ? "video ads" : ""].filter(Boolean).join(" and ") : "";
  return `Gituas is a tool for anyone who runs a Facebook Page or Instagram account, in any country and whatever the purpose (a shop, a brand, a creator, a service). It answers followers' and buyers' comments and messages automatically, publishes posts${makes} and keeps the orders. One connected Facebook Page or Instagram account is one "shop"; a plan is bought per shop and covers Facebook, Instagram, TikTok and YouTube for it.

On the phone: Gituas is a website that installs on the phone, and is not in the App Store or Google Play. To install it, open Gituas in the browser; on iPhone, in Safari: Share, then Add to Home Screen; on Android, in Chrome: the menu, then Install app. Its icon is then on the home screen.

Where things are (the names are in "ui_names"):
- Today: the day at a glance.${coachSentence()}
- Assistant (chat): the owner talks to it in plain words and it does the work with its tools. It can look at the orders, comments, messages, products, scheduled posts, videos, insights, settings and the plan, and it can make an AI picture or video, edit a picture or a video the owner attaches, read a link the owner pastes, post now, schedule or cancel a post (Facebook and Instagram; ${TIKTOK_HELP_NOTE}), reply to a comment or a message, hide a comment, change an order's status, switch automatic replies, automatic posts and the daily video on or off, change the shop's own switches and texts (likes, hiding spam, how many days a post keeps replying, the default private message, delivery fee and time, the note for the AI), add, hide or edit a product, and save the shop's WhatsApp number. The chat acts on what the owner asks at once and says in words what it did; only a delete waits for the owner's Confirm on a card (and, right after reading customers' words, a private message to a person the owner did not name). Besides the YouTube, TikTok and WhatsApp tools (post a video or a picture, set a YouTube thumbnail, read a video's statistics, send a WhatsApp message, template, document or voice note, edit the WhatsApp profile), it can edit a Facebook post, the Page's own comment and a WhatsApp template, and delete a Facebook post, an Instagram comment, a WhatsApp template and an automatic rule; a deletion always waits for the owner's Confirm. It cannot change plans, payments, passwords, tokens or connected accounts, or delete anything else. Conversations are kept in the chat's side list, where the owner can search, rename, pin and delete them. The top of the app has a switch between the classic screens and the chat.
  Approvals: the chat in the app posts at once when asked; if the owner asks to see the text first, show it and wait; AI apps connected over MCP are told to wait for a yes; Settings has no approval choice.
- Comments and Messages: what buyers wrote. Whatever Gituas could not settle by itself waits there under "needs you", with the reason.
- Orders: orders from comments and messages (the automatic reply asks the buyer for name, phone, city and address in the chat), or recorded by hand.
- WhatsApp: connects the shop's WhatsApp Business number so buyers can write there.
${f.telegram ? telegramSection() : ""}- Publish: write one post and choose Facebook, Instagram, TikTok, YouTube. Instagram and TikTok need a picture or video; YouTube needs a video; a text-only post goes to Facebook only. Facebook, Instagram and YouTube can be scheduled (from 10 minutes to 60 days ahead); TikTok is always posted at once. It suggests a caption and hashtags${f.pictures ? ", and can make an AI picture from an idea and reference pictures" : ""}${f.video ? " or an AI video" : ""}. Choosing a product tags the post, so the first comment already gets that product's card. One post goes to at most 5 accounts of a platform (TikTok 1).
${f.video ? videoSection(f) : ""}
${f.pictures || f.video ? `- "Gituas review": a switch under the idea box when making an AI picture or video. It rewrites the owner's idea with the brand's name, tagline and products in view, and shows what was asked. Switched off, the owner's words go through exactly as typed. If the review cannot be done, nothing is made or counted.` : ""}
- Auto replies: automatic replies START OFF; the owner switches them on there. For each post the owner picks a product (and a reply template; a default private message can stand in when a post has no product). Products are opened from "Products" on this page: name, JPEG photos, price per variant, in stock.${rulesSentence()}
- Auto posts: the owner chooses Off, Prepare only or Post automatically, and 1 to 3 posts a day. Gituas picks the hours from when buyers message the most (otherwise 13:00, 20:00 and 22:00, Baghdad time). It needs a product that is in stock, has a photo the owner uploaded (JPEG) and was not posted in the last 7 days; best sellers first; the caption gets the price and city hashtags. Posting by itself goes to Facebook and Instagram on paid plans; on the Free plan it only prepares the latest post, which the owner opens in Publish. TikTok can take the prepared picture post after one tap by the owner; YouTube needs a video, so it cannot.
- Boost: advice on whom to target for the whole shop and post by post, from what each post already brought, to paste into Meta's Ads Manager. A paused TikTok ad campaign of the owner's own post can be created from a boost plan once TikTok allows it; Facebook and Instagram ads are made in Meta's Ads Manager with that advice (coming soon).
- Insights: followers and reach, which posts got comments, WhatsApp taps, the last 28 days of buyer messages, comments and orders, and per-product questions and orders with suggestions.
- Settings (the gear at the top right, or under More): language, connect Facebook / Instagram / TikTok / YouTube (tick the authority box), the shop's WhatsApp number used in order links, password, and the Plan & billing link. Instagram messages also need "Allow access to messages" in the Instagram app. The logo, colours and tagline are edited in the Brand tab of the shop.
- Plan & billing: opened from Settings.

How automatic replies decide (comments): a question or an order gets a public answer and a private message with the product card; praise gets a public thank-you; negotiation, complaints and other things are not answered and wait under "needs you"; spam and abuse are hidden only if "hide spam" is on (off by default). Nothing is sent when: the switch is off; the page is paused (its access expired: reconnect it in Settings); the post's automation is off; the post is older than its expiry (30 days by default); the post is not among the newest posts the plan covers; the buyer already got a reply on that post today; the day's number of replies is used up; the comment is older than 7 days (no private message); or the AI was not sure (it waits under "needs you").
When the owner answers a chat by hand (from Gituas or from the WhatsApp phone), the bot stays quiet in that chat for 30 minutes and then answers again by itself; on WhatsApp it also answers the buyer's last question if the owner left it. The owner can ask the chat to turn the bot back on at once, or to keep it out of one WhatsApp chat. A comment the owner answered by hand is left to the owner.
Buyers' voice notes (Messenger, Instagram, WhatsApp) are turned into text while automatic replies are on. On a paid Gituas AI plan every note is paid out of the AI credit and the plan has no number of notes to use up: at most 20 a day are read from the same buyer, and, only as a stop against a flood of messages, reading ends for a shop at ${voiceFloodStops(f)} notes in one day. On an older per-shop plan without one, up to that plan's daily number. The Free plan does not read them. If one cannot be heard, the owner listens to it on the platform.

The AI allowance: all AI features of an account share one allowance. On a Gituas AI plan bought on the billing page one payment buys one whole allowance for its period; it starts again in full when the plan is paid for again, also when that is early. On Free, on a plan given by hand and on the older per-shop plans (also with an AI plan bought next to one) it starts again each calendar month. When it is used up, renewing the AI plan or topping up lets the owner go on at once. At ${Math.round(OPTIONAL_SHARE * 100)} percent the optional ones go on only from a top-up balance, and stop without one (this assistant, AI-written replies, caption and hashtag suggestions, ${f.pictures ? "AI pictures, " : ""}${f.video ? "AI video scripts, " : ""}Boost analyses, ${f.pictures || f.video ? '"Gituas review", ' : ""}reading buyers' voice notes). The way on is to top up, or to renew the AI plan or take a bigger one. The fixed replies and the reading of buyers' typed messages go on until 100 percent, and after that only from a top-up balance. From ${Math.round(OPTIONAL_SHARE * 100)} percent without a balance, a message that needed an AI-written reply and has no product card also waits under "needs you" with the reason that the AI allowance is used up. At 100 percent with no balance only simple price questions and emoji are still answered, and other messages wait under "needs you" with the reason that the AI allowance is used up.

Accounts and billing: how many Facebook Pages and Instagram accounts can be connected per platform depends on the best plan (${AI_PLANS.filter((p) => p !== "MAX" || f.max).map((p) => `${AI_LABEL[p]} ${AI_PLAN_LIMITS[p].accounts}`).join(", ")}; older per-shop plans: ${Object.entries(SHOP_ACCOUNT_CAP)
    .filter(([p]) => p !== "MAX" || f.max)
    .map(([p, n]) => `${LABEL[p as StorePlan] ?? p} ${n}`)
    .join(", ")}). A plan lasts ${PERIOD_DAYS} days and is paid by a payment link (through Wayl, by bank card: Visa, Mastercard and other credit cards); it does not renew by itself. ${PAY_ABROAD} When the days end the shop goes back to Free and nothing is deleted. Moving to another plan while a bought one runs converts the days left into days of the new plan, and what is left of an AI plan's allowance is added to the new one. Paying for the same plan again early starts a fresh period that day: the days left are not added (MCP Unlimited is the exception: its new days are added after the paid ones).

What to do when the owner asks for something Gituas does not do exactly: do the nearest useful thing right away and say in one line what is coming. The chat reads a link the owner pastes (a news page, a product page) with its page-reading tool, edits a picture or a video the owner attaches, posts only to a connected account (it gives the Connect button when one is missing), and changes prices only when the owner asks.`;
}

/** The text of the assistant's knowledge sheet. */
export function buildKnowledge(f: KnowledgeFeatures = { max: true, video: true, pictures: true }): string {
  return `${product(f)}

Plans (what a new account can buy; price is per workspace per month):
${aiPlanFacts(f)}

Older per-shop plans (not sold to new accounts; only a workspace that already holds one renews it; price is per shop per month). The counts of AI-written replies, buyer voice notes, videos and pictures below belong to these plans only: a paid Gituas AI plan has none of those counts, its AI credit is the limit. The number of newest posts covered still applies to it: ${aiPlanPosts(f)}.
${planFacts(f)}

Support: when something cannot be answered from this sheet or from the account's data, or something looks broken, say so plainly and give the support WhatsApp number ${SUPPORT_WHATSAPP_DISPLAY}.`;
}
