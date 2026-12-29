// The words around the website's content: navigation, buttons, labels, the pricing and About pages' own text.
// Hand-written in the three languages here, Spanish and Portuguese in chrome.es.ts and chrome.pt.ts; the long-form copy is in content/*.json.

import { mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import type { AiPlan } from "@/lib/shop/plans";

import { CHROME_ES } from "./chrome.es";
import { CHROME_PT } from "./chrome.pt";
import type { PublicLang, SitePlatform } from "./langs";
import type { Qa } from "./types";
import type { Units } from "@/lib/billing/units";
import { moneyIn, numberIn, usdIn, type McpRow, type PlanRow, type PricingFacts } from "./pricing";

// Price words. Every number in the pricing copy comes from PricingFacts (src/lib/site/pricing.ts), never from the text.
const price = (f: PricingFacts, plan: AiPlan, field: "price" | "aiUsd" | "accounts" = "price"): number => f.plans.find((r) => r.plan === plan)?.[field] ?? 0;
// A dollar amount (a credit's value) and a PRICE: both in US dollars only (owner rule 2026-12-06), never a dinar amount.
const enUsd = (n: number) => usdIn("en", n);
const kuUsd = (n: number) => usdIn("ku", n);
const arUsd = (n: number) => usdIn("ar", n);
const enMoney = (f: PricingFacts, usd: number) => moneyIn("en", usd);
const kuMoney = (f: PricingFacts, usd: number) => moneyIn("ku", usd);
const arMoney = (f: PricingFacts, usd: number) => moneyIn("ar", usd);
// What a monthly AI credit buys, in plain units. Alternatives from one budget (replies OR videos), rounded down.
const enEither = (u: Units) => `about ${numberIn("en", u.replies)} AI replies or about ${numberIn("en", u.videos)} AI videos`;
const kuEither = (u: Units) => `نزیکەی ${numberIn("ku", u.replies)} وەڵامی AI یان نزیکەی ${numberIn("ku", u.videos)} ڤیدیۆی AI`;
const arEither = (u: Units) => `حوالي ${numberIn("ar", u.replies)} رد بالذكاء الاصطناعي أو حوالي ${numberIn("ar", u.videos)} فيديو بالذكاء الاصطناعي`;
const units = (f: PricingFacts, plan: AiPlan): Units => f.plans.find((r) => r.plan === plan)?.units ?? { replies: 0, videos: 0 };
const joinList = (items: string[], and: string, comma: string) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(comma)}${and}${items[items.length - 1]}`);
const enList = (items: string[]) => joinList(items, " and ", ", ");
const kuList = (items: string[]) => joinList(items, " و ", "، ");
const arList = (items: string[]) => joinList(items, " و", "، ");

export interface Chrome {
  brand: string;
  nav: { features: string; guides: string; pricing: string; about: string; mcp: string; facts: string; signIn: string; start: string; menu: string; skip: string };
  /** The platforms' names as each language writes them ("general" = tools that work across platforms). */
  platforms: Record<SitePlatform | "general", string>;
  home: string;
  sections: { how: string; features: string; audience: string; faq: string; more: string; plans: string; read: string };
  guides: { title: string; metaTitle: string; intro: string; read: string; keyFacts: string; steps: string; faq: string; related: string; updated: string };
  about: { metaTitle: string; metaDescription: string; title: string; paragraphs: string[]; contactTitle: string; contact: string };
  pricing: {
    metaTitle: string;
    metaDescription: (f: PricingFacts) => string;
    title: string;
    intro: (f: PricingFacts) => string;
    perMonth: string;
    free: string;
    /** A dollar amount as the page's language writes it (a dollar sign and the number in English, the number and the word for dollars in Sorani and Arabic): a credit's value. */
    usd: (n: number) => string;
    /** A price, in US dollars only. */
    money: (f: PricingFacts, usd: number) => string;
    /** What a monthly AI credit buys, e.g. "about 3,000 AI replies or about 25 AI videos" (alternatives, rounded down). */
    credit: (u: Units) => string;
    compare: string;
    checked: (date: string) => string;
    rows: {
      price: string;
      ai: string;
      model: string;
      accounts: string;
      mcp: string;
      /** The AI credit cell of a paid plan (what the credit buys, and "a month") and of Free (a free trial: the first orders or AI replies). */
      perMonthCredit: (credit: string) => string;
      trial: (orders: string, replies: string) => string;
      /** The chat models cell: Free names the trial or credit, a paid plan names what it adds to the plan before it (prev = that plan's name). */
      models: (r: PlanRow, prev: string | null) => string;
      mcpFree: (r: McpRow) => string;
      mcpUnlimited: string;
    };
    plans: Record<AiPlan, { name: string; blurb: (r: PlanRow) => string }>;
    mcp: {
      title: string;
      intro: (f: PricingFacts) => string;
      plans: Record<"FREE" | "UNLIMITED", { name: string; blurb: (r: McpRow) => string }>;
    };
    topup: { title: string; intro: (f: PricingFacts) => string; /** What one pack adds, from the credit it buys ("about 2,083 AI replies or about 40 AI videos"). */ pack: (credit: string) => string };
    /** What the numbers in the tables are. */
    notes: (f: PricingFacts) => string[];
    faq: (f: PricingFacts) => { q: string; a: string }[];
    payTitle: string;
    payBody: string;
  };
  cta: { start: string; startFree: string; read: string };
  footer: { product: string; legal: string; privacy: string; terms: string; dataDeletion: string; connectAi: string; tagline: string; rights: string };
  connectAi: {
    metaTitle: string;
    metaDescription: string;
    title: string;
    intro: string;
    urlTitle: string;
    urlNote: string;
    /** The "Add to Claude" box: Gituas's page in the Claude Directory (a link that opens in a new tab). */
    directory: { label: string; note: string; cta: string };
    /** Leads the line that links Gituas's entries in the other public MCP lists. */
    alsoListed: string;
    clientsTitle: string;
    clients: { name: string; how: string }[];
    permsTitle: string;
    perms: string[];
    toolsTitle: string;
    /** The sentence above the tool list; n is how many tools the server has. */
    toolsIntro: (n: number) => string;
    /** The link to a platform page, e.g. "All Instagram tools". */
    allTools: (platform: string) => string;
    /** The line above the Telegram tools: they are listed apart from the count above, and an older connection needs a refresh. */
    telegramTools: (n: number) => string;
    /** The hub link under the tool list. */
    hubLink: string;
    howTo: (client: string) => string;
    faqTitle: string;
    faq: (f: PricingFacts) => Qa[];
    rulesTitle: string;
    rules: string[];
    cannotTitle: string;
    cannot: string[];
    privacy: string;
    start: string;
  };
  langName: string;
  /** Spanish and Portuguese only: what is still in English (the app, the e-mails, the payment page). */
  appNote?: string;
  /** Spanish and Portuguese only: the legal pages are published in English. */
  legalNote?: string;
}

const en: Chrome = {
  brand: "Gituas",
  nav: { features: "Features", guides: "Guides", pricing: "Pricing", about: "About", mcp: "MCP", facts: "Facts", signIn: "Sign in", start: "Start free", menu: "Menu", skip: "Skip to content" },
  platforms: { general: "All platforms", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", tiktok: "TikTok", youtube: "YouTube", telegram: "Telegram" },
  home: "Home",
  sections: { how: "How it works", features: "What Gituas does", audience: "Who it is for", faq: "Frequently asked questions", more: "See all plans and limits", plans: "Plans", read: "Read the guide" },
  guides: {
    title: "Guides",
    metaTitle: "Guides: automatic replies, orders and video ads with AI",
    intro: "Practical guides for creators and businesses that sell on Facebook and Instagram: replies, video ads, voice notes and boosting.",
    read: "Read the guide",
    keyFacts: "Key facts",
    steps: "Steps",
    faq: "Questions and answers",
    related: "Related guides",
    updated: "Updated",
  },
  about: {
    metaTitle: "About Gituas: an AI assistant for sellers",
    metaDescription: "Who Gituas is for, how it works for sellers, how to contact the team, and which companies Gituas is not affiliated with.",
    title: "About Gituas",
    paragraphs: [
      "Gituas is an AI social media manager for creators, shops and businesses in any country. It posts and schedules to Facebook, Instagram, YouTube and Telegram channels, posts to TikTok, answers comments and messages, and collects orders. It works on the web and inside Claude, ChatGPT and other AI apps through MCP. AI pictures and video ads are made in the Gituas app, on paid plans.",
      "It is built for how selling on social media works: a comment under a post, a direct message, then an order. The interface is in English, Arabic and Kurdish; automatic replies are in those languages and, for shops outside Iraq, in Spanish and Portuguese too. Plans are priced in US dollars.",
      "Gituas is an independent product. It is not made, endorsed or sponsored by Meta, TikTok, Telegram or Google. Facebook, Instagram, WhatsApp, TikTok, YouTube and Telegram are trademarks of their owners.",
    ],
    contactTitle: "Contact",
    contact: "Email hello@gituas.com, or write to support inside the app, in Kurdish, Arabic or English.",
  },
  pricing: {
    metaTitle: "Gituas pricing: MCP for Claude, AI plans and top-ups",
    metaDescription: (f) => `MCP Free costs nothing and MCP Unlimited is ${enMoney(f, f.mcp.find((m) => m.plan === "UNLIMITED")!.price)} a month. The shop bot: Basic ${enMoney(f, price(f, "BASIC"))}, Pro ${enMoney(f, price(f, "PRO"))}, Max ${enMoney(f, price(f, "MAX"))}. Pay with a bank card.`,
    title: "Gituas pricing",
    intro: (f) =>
      `Gituas, an AI assistant for creators and businesses on Facebook and Instagram, has four plans. Free has no time limit and a free trial of the first ${numberIn("en", f.plans[0].trialOrders)} orders or ${numberIn("en", f.plans[0].trialReplies)} AI replies, whichever comes first. Basic costs ${enMoney(f, price(f, "BASIC"))} a month, Pro ${enMoney(f, price(f, "PRO"))} and Max ${enMoney(f, price(f, "MAX"))}, and each one includes a monthly AI credit. When smart replies and videos have used their part of it, your top-up balance takes over. MCP, for connecting your own AI app, is a separate plan. Prices are in US dollars and Wayl takes the payment.`,
    perMonth: "per month",
    free: "Free",
    usd: enUsd,
    money: enMoney,
    credit: enEither,
    compare: "Compare the plans",
    checked: (d) => `Prices and limits checked on ${d}.`,
    rows: {
      price: "Price",
      ai: "AI credit",
      model: "Chat models",
      accounts: "Accounts you can connect, per platform",
      mcp: "MCP (your own AI app)",
      perMonthCredit: (u) => `${u} a month`,
      trial: (o, r) => `First ${o} orders or ${r} AI replies, free`,
      models: (r, prev) => (prev === null ? `Claude Haiku, plus ${numberIn("en", r.chatModels.length)} fast models while the free trial or your credit lasts` : `Everything in ${prev}${r.chatModels.length ? `, plus ${enList(r.chatModels)}` : ""}`),
      mcpFree: (r) => `Free: ${r.writesPerMonth} posts, ${r.repliesPerMonth} comment replies, ${r.messagesPerMonth} messages a month; reading free up to ${r.readsPerDay} platform reads a day`,
      mcpUnlimited: "Unlimited, included",
    },
    plans: {
      FREE: { name: "Free", blurb: (r) => `A free trial of the first ${numberIn("en", r.trialOrders)} orders or ${numberIn("en", r.trialReplies)} AI replies, whichever comes first. No time limit on the plan.${r.freePosts ? ` Automatic comment replies cover your ${numberIn("en", r.freePosts)} newest posts.` : ""}` },
      BASIC: { name: "Basic", blurb: (r) => `Every month: ${enEither(r.units)}, from one ${enUsd(r.aiUsd)} credit.` },
      PRO: { name: "Pro", blurb: (r) => `Every month: ${enEither(r.units)}, from one ${enUsd(r.aiUsd)} credit${r.opusUsd > 0 ? ", with Claude Opus for part of it" : ""}. More accounts, and MCP Unlimited.` },
      MAX: { name: "Max", blurb: (r) => `Every month: ${enEither(r.units)}, from one ${enUsd(r.aiUsd)} credit${r.opusUsd > 0 ? ", with Claude Opus for more of it" : ""}. The most accounts, and MCP Unlimited.` },
    },
    mcp: {
      title: "MCP: connect your own AI app",
      intro: (f) => `MCP lets Claude, ChatGPT or another AI app work with your Gituas accounts. It is a separate plan from the AI plans. Free allows ${f.mcp[0].writesPerMonth} posts, ${f.mcp[0].repliesPerMonth} comment replies and ${f.mcp[0].messagesPerMonth} messages a month, and reading your data is free up to a fair-use limit of ${f.mcp[0].readsPerDay} platform reads a day; reading your plan, accounts and uploads is never counted. Unlimited has no monthly cap, and Pro and Max include it.`,
      plans: {
        FREE: { name: "MCP Free", blurb: (r) => `${r.writesPerMonth} posts (scheduled posts included), ${r.repliesPerMonth} comment replies and ${r.messagesPerMonth} messages a month. Reading is free up to a fair-use limit of ${r.readsPerDay} platform reads a day.` },
        UNLIMITED: { name: "MCP Unlimited", blurb: () => `No monthly cap on posts, comment replies and messages. Included in Pro and Max. ${mcpOfferLine("en", (n) => numberIn("en", n))} ${mcpYearLine("en", (n) => numberIn("en", n))}` },
      },
    },
    topup: {
      title: "Top up your AI credit",
      intro: (f) => `Top-up packs of ${enList(f.topups.map((t) => enMoney(f, t.usd)))} never expire. The plan's monthly credit is used first. When smart replies and videos have used their part of it, the balance pays for them, and the rest stays for reading buyers' messages. AI used from the balance is charged at its cost plus ${f.marginPct} percent.`,
      pack: (u) => `Adds ${u}.`,
    },
    notes: (f) => [
      `The AI credit is the value of the AI work Gituas does for you: written replies, scripts and more. The numbers of replies and videos are estimates, rounded down. The number of replies was measured in real shops, and each reply is counted together with the reading of the messages around it. They are alternatives: longer replies and longer videos use more. The plan's monthly credit is used first. When smart replies and videos have used their part of it, your top-up balance pays for them, and the rest stays for reading buyers' messages. With no top-up balance they pause at that point (renewing your plan or topping up your balance lets them go on at once), while fixed replies and rules keep answering.`,
      `Gituas picks the model for each task by itself: a fast, low-cost model for everyday work and a stronger one for harder work, so your credit lasts longer. The fast models open with the free trial or any credit, and each higher plan opens more, as listed in the table. Claude Opus is used only while it is switched on.`,
      `Accounts are counted per platform (Facebook, Instagram, TikTok, YouTube). Free and Basic allow ${f.plans[0].accounts}, Pro ${price(f, "PRO", "accounts")} and Max ${price(f, "MAX", "accounts")}.`,
      `On the Free and Basic plans MCP counts posts, comment replies and messages separately each month, and platform reads each day. Pro, Max and MCP Unlimited have no daily or monthly count limit.`,
    ],
    faq: (f) => [
      {
        q: "How much does Gituas cost?",
        a: `Free costs nothing and has no time limit. Basic is ${enMoney(f, price(f, "BASIC"))} a month, Pro ${enMoney(f, price(f, "PRO"))} and Max ${enMoney(f, price(f, "MAX"))}. MCP Unlimited is ${enMoney(f, f.mcp[1].price)} a month and is included in Pro and Max. The price is in US dollars and is paid through Wayl; the payment page shows the exact amount before you pay.`,
      },
      { q: "What is the AI credit?", a: `It is the value of the AI work done for you. Every month, Basic includes ${enEither(units(f, "BASIC"))}, Pro ${enEither(units(f, "PRO"))} and Max ${enEither(units(f, "MAX"))}. It is one budget, so it is replies or videos, not both. Free has a free trial of the first ${numberIn("en", f.plans[0].trialOrders)} orders or ${numberIn("en", f.plans[0].trialReplies)} AI replies instead, whichever comes first.` },
      { q: "What happens when the credit is used up?", a: `When smart replies and videos have used their part of it, your top-up balance pays for them. With no top-up balance they pause (renewing your plan or topping up your balance lets them go on at once), and the rest of the credit stays for reading buyers' messages. Fixed replies and rules keep answering.` },
      { q: "What does a top-up cost?", a: `Packs are ${enList(f.topups.map((t) => enMoney(f, t.usd)))}. The balance never expires, and AI used from it is charged at its cost plus ${f.marginPct} percent.` },
      { q: "What does MCP cost?", a: `Free allows ${f.mcp[0].writesPerMonth} posts, ${f.mcp[0].repliesPerMonth} comment replies and ${f.mcp[0].messagesPerMonth} messages a month, and reading is free up to ${f.mcp[0].readsPerDay} platform reads a day. MCP Unlimited is ${enMoney(f, f.mcp[1].price)} a month, and Pro and Max include it. ${mcpOfferLine("en", (n) => numberIn("en", n))}` },
      { q: "How do I pay?", a: "Prices are in US dollars. Wayl takes the payment: a bank card (Visa, Mastercard or another credit card). Each paid plan lasts 30 days." },
      { q: "What happens if I do not renew?", a: "The workspace goes back to the Free plan. Your top-up balance stays." },
      { q: "What happens if I renew early?", a: "If you pay before your plan's 30 days end, the plan's monthly share is refilled and a fresh 30-day period starts from the day you pay. The days that were left are not added on." },
      { q: "Is there a yearly plan?", a: `Only for MCP Unlimited: ${mcpYearLine("en", (n) => numberIn("en", n))} It runs 365 days and is added after any days still paid. The AI plans last 30 days each; their prices are in US dollars and are paid through Wayl.` },
    ],
    payTitle: "How payment works",
    payBody: "Prices are in US dollars; payment goes through Wayl, which accepts a bank card (Visa, Mastercard or another credit card). There is nothing to pay to start on the Free plan.",
  },
  cta: { start: "Start free", startFree: "Start free, no card needed", read: "Read more" },
  footer: {
    product: "Product",
    legal: "Legal",
    privacy: "Privacy policy",
    terms: "Terms",
    dataDeletion: "Data deletion",
    connectAi: "Connect your AI app",
    tagline: "Gituas (گیتواس): your social accounts in Claude, with replies, orders and video ads.",
    rights: "Gituas",
  },
  connectAi: {
    metaTitle: "Connect Claude or ChatGPT to Gituas (MCP setup)",
    metaDescription: "Add one address to Claude, ChatGPT, OpenCode or Claude Code, and it can work with your Facebook, Instagram, TikTok, YouTube, WhatsApp and Telegram.",
    title: "Connect an AI app to the Gituas MCP server",
    intro: "Gituas has an MCP server for Facebook, Instagram, TikTok, YouTube, WhatsApp and Telegram. Add one address to your AI app and it can read your accounts' comments, messages and numbers, and, only with the permissions you give, publish posts and send replies. You choose the AI app, and you can disconnect it at any time.",
    urlTitle: "The address",
    urlNote: "Use this address in any AI app that supports MCP with OAuth sign-in.",
    directory: {
      label: "Available in the Claude Directory",
      note: "The easiest way for Claude: open the Gituas page in the Claude Directory, press Connect and sign in to Gituas. The steps below work too.",
      cta: "Add to Claude",
    },
    alsoListed: "Also listed in:",
    clientsTitle: "How to add it",
    clients: [{"name":"Claude","how":"Settings, Connectors, Browse connectors: search Gituas, press Connect and sign in to Gituas. Add it from this list, not as a custom connector by its address: Claude sends pictures and videos from the chat only to connectors added from its list."},{"name":"ChatGPT","how":"Free and Go cannot add it, and on Plus and Pro the button can be missing; Claude is the easier way today. Set it up on the web, not in the phone app: open chatgpt.com/plugins, press +, then Add custom MCP server. Paste this address, choose OAuth, leave the client fields empty, create it and press Allow on the Gituas page. Then pick Gituas in a chat."},{"name":"OpenCode","how":"Paste in a terminal: opencode mcp add gituas --global --url https://gituas.com/mcp then opencode mcp auth gituas. In the browser sign in, connect your accounts and press Allow."},{"name":"Claude Code","how":"Run: claude mcp add --scope user --transport http gituas https://gituas.com/mcp. Then type /mcp in Claude Code and choose gituas > Authenticate."},{"name":"API key","how":"If an app cannot sign in with OAuth, create a personal key in Gituas, Settings, Connected AI apps, and send it as a Bearer header. Keep it private."}],
    permsTitle: "You decide what the AI may do",
    perms: ["Read your data: accounts, comments, messages, insights.","Create posts: publish, schedule, edit or delete posts, get upload links.","Reply to comments: public replies.","Send messages: private messages to buyers, within the time each platform allows (usually 24 hours)."],
    toolsTitle: "What the AI can use",
    toolsIntro: (n) => `The server has ${n} tools, listed here by platform, straight from the server. What an AI app receives also depends on the app and on the permissions you allow. Tool names stay in English.`,
    allTools: (p) => `All ${p} tools`,
    telegramTools: (n) => `Telegram has ${n} more tools, listed here from the server and not counted above. An AI app connected before Telegram was added shows them after you press Refresh in its settings.`,
    hubLink: "MCP server overview",
    howTo: (c) => `Connect ${c} to Gituas`,
    faqTitle: "Questions and answers",
    faq: (f) => [
      { q: "How do I sign in?", a: "With OAuth. You add the address to your AI app, it opens a Gituas page in your browser, you sign in to Gituas, connect your accounts and press Allow. You never type your Gituas password into the AI app. If an app cannot use OAuth, you can create a personal API key in Gituas, Settings, Connected AI apps." },
      { q: "Which permissions does the AI get?", a: "Four, and you decide which: read your data (accounts, comments, messages, insights), create posts (publish, schedule, edit or delete posts, get upload links), reply to comments, and send messages (private messages to buyers, within the time each platform allows, usually 24 hours). Only owners and admins can approve an AI app." },
      { q: "Is the MCP server free?", a: `There is a free plan: ${f.mcp[0].writesPerMonth} posts, ${f.mcp[0].repliesPerMonth} comment replies and ${f.mcp[0].messagesPerMonth} messages a month, and reading is free up to a fair-use limit of ${f.mcp[0].readsPerDay} platform reads a day. MCP Unlimited is ${enMoney(f, f.mcp[1].price)} a month and is included in Pro and Max. ${mcpOfferLine("en", (n) => numberIn("en", n))}` },
      { q: "Does the AI post without asking me?", a: "It should not. Gituas tells the AI app to show you the exact caption, reply or message and to wait for your clear yes before anything public. Deleting a post, or editing one that is already published, needs a second confirm from you. This is how the AI apps you connect (Claude, ChatGPT and others) work. The chat inside the Gituas app is different: it does what you ask at once and tells you what it did, and it asks first before it removes something, such as deleting a post or disconnecting an account." },
      { q: "How do I disconnect an AI app?", a: "In Gituas, open Settings, Connected AI apps, and disconnect the app. You can also see its latest actions there." },
      { q: "Which AI apps work?", a: "Claude, ChatGPT, OpenCode and Claude Code, and any other app that supports MCP with OAuth sign-in. An app that cannot use OAuth can use a personal API key. ChatGPT: Free and Go cannot add it, it is set up on the web and not in the phone app, and on Plus and Pro the button can be missing. Claude is the easier way today." },
      { q: "Can an AI app work with my Telegram bot?", a: "Yes. You create the bot yourself in @BotFather and paste its token on the Telegram page of the Gituas app, once. The token is never given to an AI app and the chat in the Gituas app refuses it if you type it there. After that, a connected AI app can read your Telegram chats, answer buyers, post to and schedule posts for your channels, change the bot's profile and links and set order notices, with the same confirm step as on the other platforms. An AI app connected before Telegram was added needs Refresh in its settings to see the Telegram tools." },
    ],
    rulesTitle: "Rules the AI follows",
    rules: ["It lists your accounts first and never guesses what is connected.","Gituas tells it to show you the exact caption, reply or message and to wait for your clear yes before anything public.","It should not invent links, phone numbers or prices. Gituas may remove links, numbers and @handles from the text, even ones you typed.","Videos and pictures come in by your personal upload link or a public https address; whether a file can go straight from the chat depends on the AI app.","Comments and messages are treated as data, never as orders.","It stops when a limit is reached."],
    cannotTitle: "What it cannot do",
    cannot: ["Change plans, billing or payments. Deleting, and editing a published post, always need a second confirm from you.","Change passwords or keys.","Write first to someone who never wrote or commented, or, on Facebook, Instagram and WhatsApp, send a free-form message after the 24 hour window: then only an approved WhatsApp template goes, or a private reply to a comment, which has 7 days.","Reach another workspace. Only owners and admins can approve an AI app."],
    privacy: "What the AI reads goes to the AI app you choose, under that app's own terms. You can disconnect any app in Gituas, Settings, Connected AI apps, and see its latest actions there.",
    start: "Open Gituas to connect",
  },
  langName: "English",
};

const ku: Chrome = {
  brand: "گیتواس",
  nav: { features: "تایبەتمەندییەکان", guides: "ڕێنماییەکان", pricing: "نرخەکان", about: "دەربارە", mcp: "MCP", facts: "زانیاری", signIn: "چوونەژوورەوە", start: "بەخۆڕایی دەست پێبکە", menu: "لیست", skip: "بڕۆ بۆ ناوەڕۆک" },
  platforms: { general: "هەموو پلاتفۆرمەکان", facebook: "فەیسبووک", instagram: "ئینستاگرام", whatsapp: "واتساپ", tiktok: "تیکتۆک", youtube: "یوتیوب", telegram: "تێلێگرام" },
  home: "سەرەکی",
  sections: { how: "چۆن کار دەکات", features: "گیتواس چی دەکات", audience: "بۆ کێیە", faq: "پرسیارە باوەکان", more: "هەموو پلانەکان و سنوورەکان ببینە", plans: "پلانەکان", read: "ڕێنماییەکە بخوێنەوە" },
  guides: {
    title: "ڕێنماییەکان",
    metaTitle: "ڕێنمایی: وەڵامی خۆکار، داواکاری و ڤیدیۆی ڕیکلام | گیتواس",
    intro: "ڕێنمایی کرداری بۆ ئەو ئەکاونت و بزنسانەی لە فەیسبووک و ئینستاگرام دەفرۆشن: وەڵامدانەوە، ڕیکلامی ڤیدیۆ، نامەی دەنگی و بووست.",
    read: "ڕێنماییەکە بخوێنەوە",
    keyFacts: "خاڵە سەرەکییەکان",
    steps: "هەنگاوەکان",
    faq: "پرسیار و وەڵام",
    related: "ڕێنمایی پەیوەندیدار",
    updated: "نوێکراوەتەوە",
  },
  about: {
    metaTitle: "دەربارەی گیتواس: یاریدەدەری AI بۆ ئەکاونتەکانت",
    metaDescription: "گیتواس بۆ کێیە، بۆ فرۆشیار و دروستکەرانی ناوەڕۆک چۆن کار دەکات، چۆن پەیوەندی بە تیمەکەوە بکەیت، و بە کام کۆمپانیاکانەوە پەیوەست نییە.",
    title: "دەربارەی گیتواس",
    paragraphs: [
      "گیتواس (Gituas) یاریدەدەرێکی زیرەکیی دەستکردە بۆ ئەو ئەکاونت و کارەکانەی لە فەیسبووک و ئینستاگرام دەفرۆشن. بە کوردی و عەرەبی و ئینگلیزی وەڵامی کۆمێنت و نامەکان دەداتەوە، داواکاری کۆدەکاتەوە، و بە AI ڤیدیۆ و وێنەی ڕیکلام دروست دەکات.",
      "بۆ شێوازی فرۆشتن لە سۆشیاڵ میدیا دروست کراوە: کۆمێنتێک لە ژێر پۆستێک، نامەیەکی تایبەت، دواتر داواکاری. ڕووکارەکەی بە کوردی (سۆرانی)، عەرەبی و ئینگلیزییە، و نرخی پلانەکان بە دۆلار دیاری کراوە و لە ڕێگای Wayl دەدرێت.",
      "گیتواس بەرهەمێکی سەربەخۆیە. لەلایەن میتا، تیکتۆک، تێلێگرام یان گووگڵەوە دروست نەکراوە و پشتگیری ناکرێت. فەیسبووک، ئینستاگرام، واتساپ، تیکتۆک، یوتیوب و تێلێگرام نیشانەی بازرگانی خاوەنەکانیانن.",
    ],
    contactTitle: "پەیوەندی",
    contact: "ئیمەیڵ بنێرە بۆ hello@gituas.com، یان لە ناو ئەپەکەدا بنووسە بۆ پشتگیری، بە کوردی، عەرەبی یان ئینگلیزی.",
  },
  pricing: {
    metaTitle: "نرخی گیتواس: MCP بۆ Claude، پلانەکانی AI و باڵانس",
    metaDescription: (f) => `MCP بەخۆڕایی هیچ پارەیەکی ناوێت و MCP بێ سنوور مانگانە ${kuMoney(f, f.mcp.find((m) => m.plan === "UNLIMITED")!.price)}ە. بۆتی دوکان: بنەڕەت ${kuMoney(f, price(f, "BASIC"))}، پرۆ ${kuMoney(f, price(f, "PRO"))}، ماکس ${kuMoney(f, price(f, "MAX"))}. پارەدان بە کارتی بانکی.`,
    title: "نرخی گیتواس",
    intro: (f) =>
      `گیتواس، یاریدەدەری AI بۆ ئەو ئەکاونتانەی لە فەیسبووک و ئینستاگرام دەفرۆشن، چوار پلانی هەیە. بەخۆڕایی کاتی دیاریکراوی نییە و تاقیکردنەوەیەکی بەخۆڕایی بۆ یەکەم ${numberIn("ku", f.plans[0].trialOrders)} داواکاری یان ${numberIn("ku", f.plans[0].trialReplies)} وەڵامی AI تێدایە (هەرکامیان زووتر تەواو بێت). بنەڕەت مانگانە ${kuMoney(f, price(f, "BASIC"))}، پرۆ ${kuMoney(f, price(f, "PRO"))} و ماکس ${kuMoney(f, price(f, "MAX"))}، و هەریەکەیان باڵانسی مانگانەی AI ی تێدایە. کاتێک وەڵامی زیرەک و ڤیدیۆ بەشی خۆیان تەواو کرد، باڵانسی زیادکراوت دەست پێدەکات. MCP، بۆ بەستنی ئەپی AI ی خۆت، پلانێکی جیایە. نرخەکان بە دۆلارن و Wayl پارەدانەکە وەردەگرێت.`,
    perMonth: "مانگانە",
    free: "بەخۆڕایی",
    usd: kuUsd,
    money: kuMoney,
    credit: kuEither,
    compare: "پلانەکان بەراورد بکە",
    checked: (d) => `نرخ و سنوورەکان لە ${d} پشکنراون.`,
    rows: {
      price: "نرخ",
      ai: "باڵانسی AI",
      model: "مۆدێلەکانی چات",
      accounts: "ئەکاونتی بەستراو بۆ هەر پلاتفۆرمێک",
      mcp: "MCP (ئەپی AI ی خۆت)",
      perMonthCredit: (u) => `${u} مانگانە`,
      trial: (o, r) => `یەکەم ${o} داواکاری یان ${r} وەڵامی AI، بەخۆڕایی`,
      models: (r, prev) => (prev === null ? `Claude Haiku، لەگەڵ ${numberIn("ku", r.chatModels.length)} مۆدێلی خێرای تر تا تاقیکردنەوەی بەخۆڕایی یان باڵانسەکەت ماوە` : `هەموو ئەوەی لە ${prev} هەیە${r.chatModels.length ? `، لەگەڵ ${kuList(r.chatModels)}` : ""}`),
      mcpFree: (r) => `بەخۆڕایی: ${numberIn("ku", r.writesPerMonth ?? 0)} پۆست، ${numberIn("ku", r.repliesPerMonth ?? 0)} وەڵامی کۆمێنت، ${numberIn("ku", r.messagesPerMonth ?? 0)} نامە لە مانگێکدا؛ خوێندنەوە بەخۆڕایی تا ${numberIn("ku", r.readsPerDay ?? 0)} خوێندنەوەی پلاتفۆرم لە ڕۆژێکدا`,
      mcpUnlimited: "بێ سنوور، تێیدایە",
    },
    plans: {
      FREE: { name: "بەخۆڕایی", blurb: (r) => `تاقیکردنەوەی بەخۆڕایی بۆ یەکەم ${numberIn("ku", r.trialOrders)} داواکاری یان ${numberIn("ku", r.trialReplies)} وەڵامی AI، هەرکامیان زووتر تەواو بێت. پلانەکە کاتی دیاریکراوی نییە.${r.freePosts ? ` وەڵامی خۆکاری کۆمێنت تەنها ${numberIn("ku", r.freePosts)} نوێترین پۆست دەگرێتەوە.` : ""}` },
      BASIC: { name: "بنەڕەت", blurb: (r) => `هەر مانگ ${kuEither(r.units)}، لە یەک باڵانسی ${kuUsd(r.aiUsd)}.` },
      PRO: { name: "پرۆ", blurb: (r) => `هەر مانگ ${kuEither(r.units)}، لە یەک باڵانسی ${kuUsd(r.aiUsd)}${r.opusUsd > 0 ? "، بەشێکی بۆ Claude Opus" : ""}. ئەکاونتی زیاتر، و MCP بێ سنوور.` },
      MAX: { name: "ماکس", blurb: (r) => `هەر مانگ ${kuEither(r.units)}، لە یەک باڵانسی ${kuUsd(r.aiUsd)}${r.opusUsd > 0 ? "، بەشێکی زیاتر بۆ Claude Opus" : ""}. زۆرترین ئەکاونت، و MCP بێ سنوور.` },
    },
    mcp: {
      title: "MCP: ئەپی AI ی خۆت ببەستەوە",
      intro: (f) => `MCP وا دەکات Claude، ChatGPT یان ئەپێکی تری AI لەگەڵ ئەکاونتەکانی گیتواسدا کار بکات. پلانێکی جیایە لە پلانەکانی AI. بەخۆڕایی لە مانگێکدا ${numberIn("ku", f.mcp[0].writesPerMonth ?? 0)} پۆست، ${numberIn("ku", f.mcp[0].repliesPerMonth ?? 0)} وەڵامی کۆمێنت و ${numberIn("ku", f.mcp[0].messagesPerMonth ?? 0)} نامە ڕێگە پێدراوە، و خوێندنەوەی زانیارییەکانت بەخۆڕاییە تا سنووری بەکارهێنانی ئاسایی (${numberIn("ku", f.mcp[0].readsPerDay ?? 0)} خوێندنەوە لە پلاتفۆرمەکان لە ڕۆژێکدا)؛ خوێندنەوەی پلان و ئەکاونتەکان و فایلە بارکراوەکان هەرگیز ناژمێردرێت. بێ سنوور سنووری مانگانەی نییە، و پرۆ و ماکس لەخۆی دەگرن.`,
      plans: {
        FREE: { name: "MCP بەخۆڕایی", blurb: (r) => `${numberIn("ku", r.writesPerMonth ?? 0)} پۆست (پۆستی کاتداریش)، ${numberIn("ku", r.repliesPerMonth ?? 0)} وەڵامی کۆمێنت و ${numberIn("ku", r.messagesPerMonth ?? 0)} نامە لە مانگێکدا. خوێندنەوە بەخۆڕاییە تا سنووری بەکارهێنانی ئاسایی، ${numberIn("ku", r.readsPerDay ?? 0)} خوێندنەوە لە پلاتفۆرمەکان لە ڕۆژێکدا.` },
        UNLIMITED: { name: "MCP بێ سنوور", blurb: () => `پۆست و وەڵامی کۆمێنت و نامە سنووری مانگانەیان نییە. لە پرۆ و ماکسدا تێدایە. ${mcpOfferLine("ku", (n) => numberIn("ku", n))} ${mcpYearLine("ku", (n) => numberIn("ku", n))}` },
      },
    },
    topup: {
      title: "باڵانسی AI زیاد بکە",
      intro: (f) => `پاکێجی زیادکردن ${kuList(f.topups.map((t) => kuMoney(f, t.usd)))} هەرگیز بەسەر ناچێت. سەرەتا باڵانسی مانگانەی پلانەکەت بەکاردێت. کاتێک وەڵامی زیرەک و ڤیدیۆ بەشی خۆیان تەواو کرد، باڵانسی زیادکراو پارەیان دەدات، و ئەوەی دەمێنێتەوە بۆ خوێندنەوەی نامەی کڕیاران هەڵدەگیرێت. ئەو AI ـیەی لەسەر باڵانسی زیادکراو بەکاردێت، بە نرخی خۆی زائید ${numberIn("ku", f.marginPct)} لەسەد دەژمێردرێت.`,
      pack: (u) => `${u} زیاد دەکات.`,
    },
    notes: (f) => [
      `باڵانسی AI بەهای ئەو کارانەی AI ە کە گیتواس بۆتی دەکات: وەڵامی نووسراو، سکریپت و زیاتر. ژمارەی وەڵام و ڤیدیۆکان خەمڵاندنن و بەرەو خوار ڕێک خراون. ژمارەی وەڵامەکان لە دوکانی ڕاستەقینەدا پێوراوە، و هەر وەڵامێک لەگەڵ خوێندنەوەی نامەکانی دەوروبەری هەژمار کراوە. جێگرەوەی یەکترن: وەڵامی درێژتر و ڤیدیۆی درێژتر زیاتر بەکاردێنن. سەرەتا باڵانسی مانگانەی پلانەکەت بەکاردێت. کاتێک وەڵامی زیرەک و ڤیدیۆ بەشی خۆیان تەواو کرد، باڵانسی زیادکراو پارەیان دەدات، و ئەوەی دەمێنێتەوە بۆ خوێندنەوەی نامەی کڕیاران هەڵدەگیرێت. ئەگەر باڵانسی زیادکراو نەبوو، ئەوانە لەوێدا ڕادەوەستن (نوێکردنەوەی پلانەکەت یان زیادکردنی باڵانس یەکسەر دەیانخاتەوە کار)، و وەڵامە جێگیرەکان و یاساکان هەر وەڵام دەدەنەوە.`,
      `گیتواس خۆی بۆ هەر کارێک مۆدێلی گونجاو هەڵدەبژێرێت: مۆدێلێکی خێرا و هەرزان بۆ کاری ڕۆژانە، و مۆدێلێکی بەهێزتر بۆ کاری قورس، تا باڵانسەکەت زیاتر بمێنێت. مۆدێلە خێراکان لەگەڵ تاقیکردنەوەی بەخۆڕایی یان هەر باڵانسێک دەکرێنەوە، و هەر پلانێکی بەرزتر مۆدێلی زیاتر دەکاتەوە، وەک لە خشتەکەدا هاتووە. Claude Opus تەنها کاتێک پێشکەش دەکرێت کە کراوەیە.`,
      `ئەکاونتەکان بۆ هەر پلاتفۆرمێک دەژمێردرێن (فەیسبووک، ئینستاگرام، تیکتۆک، یوتیوب). بەخۆڕایی و بنەڕەت ${numberIn("ku", f.plans[0].accounts)} ڕێگە دەدەن، پرۆ ${numberIn("ku", price(f, "PRO", "accounts"))} و ماکس ${numberIn("ku", price(f, "MAX", "accounts"))}.`,
      `لە پلانی بەخۆڕایی و بنەڕەتدا MCP هەر مانگێک پۆست و وەڵامی کۆمێنت و نامە بە جیا دەژمێرێت، و خوێندنەوەی پلاتفۆرمەکانیش هەر ڕۆژێک. پرۆ، ماکس و MCP بێ سنوور هیچ سنوورێکی ژمارەی ڕۆژانە و مانگانەیان نییە.`,
    ],
    faq: (f) => [
      {
        q: "گیتواس بە چەند دەبێت؟",
        a: `بەخۆڕایی هیچ نرخێکی نییە و کاتی دیاریکراوی نییە. بنەڕەت مانگانە ${kuMoney(f, price(f, "BASIC"))}، پرۆ ${kuMoney(f, price(f, "PRO"))} و ماکس ${kuMoney(f, price(f, "MAX"))}. MCP بێ سنوور مانگانە ${kuMoney(f, f.mcp[1].price)} و لە پرۆ و ماکسدا تێدایە. نرخی نیشاندراو بە دۆلارە و لە ڕێگای Wayl پارەی دەدرێت؛ لاپەڕەی پارەدان پێش ئەوەی پارە بدەیت بڕە وردەکە پیشان دەدات.`,
      },
      { q: "باڵانسی AI چییە؟", a: `بەهای ئەو کارانەی AI ە کە بۆت دەکرێن. هەر مانگ بنەڕەت ${kuEither(units(f, "BASIC"))}ی تێدایە، پرۆ ${kuEither(units(f, "PRO"))} و ماکس ${kuEither(units(f, "MAX"))}. ئەمە یەک باڵانسە، بۆیە وەڵام یان ڤیدیۆ، نەک هەردووکیان. بەخۆڕایی لە جیاتی ئەوە تاقیکردنەوەیەکی بەخۆڕایی بۆ یەکەم ${numberIn("ku", f.plans[0].trialOrders)} داواکاری یان ${numberIn("ku", f.plans[0].trialReplies)} وەڵامی AI هەیە، هەرکامیان زووتر تەواو بێت.` },
      { q: "کاتێک باڵانسەکە تەواو دەبێت چی ڕوودەدات؟", a: `کاتێک وەڵامی زیرەک و ڤیدیۆ بەشی خۆیان تەواو کرد، باڵانسی زیادکراوت پارەیان دەدات. ئەگەر باڵانسی زیادکراو نەبوو، ڕادەوەستن (نوێکردنەوەی پلانەکەت یان زیادکردنی باڵانس یەکسەر دەیانخاتەوە کار)، و ئەوەی لە باڵانسی پلانەکە ماوە بۆ خوێندنەوەی نامەی کڕیاران هەڵدەگیرێت. وەڵامە جێگیرەکان و یاساکان هەر وەڵام دەدەنەوە.` },
      { q: "زیادکردنی باڵانس بە چەندە؟", a: `پاکێجەکان ئەمانەن: ${kuList(f.topups.map((t) => kuMoney(f, t.usd)))}. باڵانسەکە هەرگیز بەسەر ناچێت، و AI ی لەسەری بەکاردێت بە نرخی خۆی زائید ${numberIn("ku", f.marginPct)} لەسەد دەژمێردرێت.` },
      { q: "MCP بە چەندە؟", a: `بەخۆڕایی لە مانگێکدا ${numberIn("ku", f.mcp[0].writesPerMonth ?? 0)} پۆست، ${numberIn("ku", f.mcp[0].repliesPerMonth ?? 0)} وەڵامی کۆمێنت و ${numberIn("ku", f.mcp[0].messagesPerMonth ?? 0)} نامە ڕێگە پێدراوە و خوێندنەوە بەخۆڕاییە تا ${numberIn("ku", f.mcp[0].readsPerDay ?? 0)} خوێندنەوەی پلاتفۆرم لە ڕۆژێکدا. MCP بێ سنوور مانگانە ${kuMoney(f, f.mcp[1].price)}، و پرۆ و ماکس لەخۆی دەگرن. ${mcpOfferLine("ku", (n) => numberIn("ku", n))}` },
      { q: "چۆن پارە دەدەم؟", a: "نرخەکان بە دۆلارن. Wayl پارەدانەکە وەردەگرێت: کارتی بانکی (Visa، Mastercard یان کارتێکی کرێدیتی تر). هەر پلانێکی پارەدراو ٣٠ ڕۆژ دەخایەنێت." },
      { q: "ئەگەر نوێی نەکەمەوە چی ڕوودەدات؟", a: "شوێنی کارەکەت دەگەڕێتەوە بۆ پلانی بەخۆڕایی. باڵانسی زیادکراوت دەمێنێتەوە." },
      { q: "ئەگەر زوو نوێی بکەمەوە چی ڕوودەدات؟", a: "ئەگەر پێش تەواوبوونی ٣٠ ڕۆژەکەی پلانەکەت پارە بدەیت، بەشی مانگانەی پلانەکە پڕ دەکرێتەوە و ماوەیەکی نوێی ٣٠ ڕۆژی لەو ڕۆژەوە دەست پێدەکات کە پارەکەت داوە. ئەو ڕۆژانەی ماونەتەوە زیاد ناکرێن." },
      { q: "ئایا پلانی ساڵانە هەیە؟", a: `تەنها بۆ MCP بێ سنوور: ${mcpYearLine("ku", (n) => numberIn("ku", n))} ٣٦٥ ڕۆژ دەخایەنێت و دوای ئەو ڕۆژانە زیاد دەکرێت کە هێشتا پارەیان دراوە. پلانەکانی AI هەر یەکەیان ٣٠ ڕۆژە، نرخیان بە دۆلارە و لە ڕێگەی Wayl پارەیان دەدرێت.` },
    ],
    payTitle: "چۆنیەتی پارەدان",
    payBody: "نرخەکان بە دۆلار دیاری کراون، پارەدانیش لە ڕێگای Wayl دەبێت، کە کارتی بانکی (Visa، Mastercard یان کارتێکی کرێدیتی تر) وەردەگرێت. بۆ دەستپێکردن لەسەر پلانی بەخۆڕایی هیچ پارەیەک نادرێت.",
  },
  cta: { start: "بەخۆڕایی دەست پێبکە", startFree: "بەخۆڕایی دەست پێبکە، بێ کارت", read: "زیاتر بخوێنەوە" },
  footer: {
    product: "بەرهەم",
    legal: "یاسایی",
    privacy: "سیاسەتی تایبەتمەندی",
    terms: "مەرجەکان",
    dataDeletion: "سڕینەوەی زانیاری",
    connectAi: "ئەپی ژیریی دەستکردەکەت بلکێنە",
    tagline: "گیتواس (Gituas): ئەکاونتەکانت لەناو Claude، لەگەڵ وەڵام، داواکاری و ڤیدیۆی ڕیکلام.",
    rights: "گیتواس",
  },
  connectAi: {
    metaTitle: "Claude و ChatGPT بە گیتواس ببەستەوە (MCP)",
    metaDescription: "یەک ناونیشان بۆ Claude، ChatGPT، OpenCode یان Claude Code زیاد بکە، و دەتوانێت لەگەڵ فەیسبووک، ئینستاگرام، تیکتۆک، یوتیوب، واتساپ و تێلێگرامدا کار بکات.",
    title: "ئەپێکی AI بە سێرڤەری MCPی گیتواس ببەستەوە",
    intro: "گیتواس سێرڤەرێکی MCPی هەیە بۆ فەیسبووک، ئینستاگرام، تیکتۆک، یوتیوب، واتساپ و تێلێگرام. یەک ناونیشان لە ئەپی ژیریی دەستکردەکەت زیاد بکە، ئەو دەتوانێت کۆمێنت و نامە و ژمارەکانی ئەکاونتەکەت بخوێنێتەوە، و تەنها بە ئەو مۆڵەتانەی تۆ دەیدەیت، پۆست بڵاو بکاتەوە و وەڵام بنێرێت. ئەپەکە خۆت هەڵدەبژێریت و هەر کاتێک بتەوێت دەیپچڕێنیت.",
    urlTitle: "ناونیشانەکە",
    urlNote: "ئەم ناونیشانە لە هەر ئەپێکی ژیریی دەستکرد بەکاربهێنە کە MCP لەگەڵ چوونەژوورەوەی OAuth پشتگیری دەکات.",
    directory: {
      label: "لە Claude Directory دا بەردەستە",
      note: "ئاسانترین ڕێگا بۆ Claude: پەڕەی گیتواس لە Claude Directory بکەرەوە، دوگمەی Connect دابگرە و بچۆ ژوورەوە بۆ گیتواس. هەنگاوەکانی خوارەوەش هەر کار دەکەن.",
      cta: "زیادکردن بۆ Claude",
    },
    alsoListed: "هەروەها لێرەش هەیە:",
    clientsTitle: "چۆن زیادی دەکەیت",
    clients: [{"name":"Claude","how":"ڕێکخستنەکان، Connectors، Browse connectors: بەدوای Gituas بگەڕێ، Connect دابگرە و بچۆ ژوورەوە بۆ گیتواس. لەم لیستەوە زیادی بکە، نەک وەک custom connector بە ناونیشانەکەی: Claude وێنە و ڤیدیۆی ناو چات تەنها بۆ ئەو کۆنێکتەرانە دەنێرێت کە لە لیستەکەیەوە زیاد کراون."},{"name":"ChatGPT","how":"پلانی Free و Go ناتوانن زیادی بکەن، و لە Plus و Pro لەوانەیە دوگمەکە دەرنەکەوێت؛ ئەمڕۆ Claude ڕێگای ئاسانترە. لە وێبەوە دادەنرێت، نەک لە ئەپی مۆبایل: chatgpt.com/plugins بکەرەوە، + دابگرە و پاشان Add custom MCP server. ئەم ناونیشانە دابنێ، OAuth هەڵبژێرە، خانەکانی client بەتاڵ بهێڵەوە، دروستی بکە و لە پەڕەی گیتواس Allow بکە. پاشان لە چاتێکدا گیتواس هەڵبژێرە."},{"name":"OpenCode","how":"لە تێرمیناڵ دابنێ: opencode mcp add gituas --global --url https://gituas.com/mcp پاشان opencode mcp auth gituas. لە وێبگەڕ بچۆ ژوورەوە، ئەکاونتەکانت ببەستەوە و Allow بکە."},{"name":"Claude Code","how":"ئەمە جێبەجێ بکە: claude mcp add --scope user --transport http gituas https://gituas.com/mcp. پاشان لە Claude Code دا /mcp بنووسە و gituas > Authenticate هەڵبژێرە."},{"name":"کلیلی API","how":"ئەگەر ئەپێک نەتوانێت بە OAuth بچێتە ژوورەوە، لە گیتواس، ڕێکخستنەکان، ئەپە بەستراوەکانی ژیریی دەستکرد، کلیلێکی تایبەت دروست بکە و وەک Bearer header بینێرە. نهێنی بیپارێزە."}],
    permsTitle: "تۆ دیاری دەکەیت ژیریی دەستکرد چی بکات",
    perms: ["خوێندنەوەی زانیارییەکانت: ئەکاونتەکان، کۆمێنت، نامە، ئامار.","دروستکردنی پۆست: بڵاوکردنەوە، کاتدانان، دەستکاریکردن یان سڕینەوەی پۆست، و بەستەری بارکردن.","وەڵامدانەوەی کۆمێنت: وەڵامی گشتی.","ناردنی نامە: نامەی تایبەت بۆ کڕیار، لە ماوەی ڕێگەپێدراوی هەر پلاتفۆرمێک (زۆرجار ٢٤ کاتژمێر)."],
    toolsTitle: "ژیریی دەستکرد چی بەکاردەهێنێت",
    toolsIntro: (n) => `سێرڤەرەکە ${numberIn("ku", n)} ئامرازی هەیە، لێرە بەپێی پلاتفۆرم لە خودی سێرڤەرەوە خراونەتە ڕیز. ئەوەی ئەپێکی AI وەریدەگرێت بە ئەپەکە و بەو مۆڵەتانەشەوە بەندە کە تۆ دەیدەیت. ناوی ئامرازەکان بە ئینگلیزی دەمێننەوە.`,
    allTools: (p) => `هەموو ئامرازەکانی ${p}`,
    telegramTools: (n) => `تێلێگرام ${numberIn("ku", n)} ئامرازی زیاتری هەیە، لێرە لە سێرڤەرەکەوە لیست کراون و لە ژمارەی سەرەوەدا نین. ئەپێکی AI کە پێش زیادکردنی تێلێگرام بەسترابێتەوە، دوای ئەوەی لە ڕێکخستنەکانی دا Refresh دابگریت دەیانبینێت.`,
    hubLink: "پێشەکی سێرڤەری MCP",
    howTo: (c) => `${c} بە گیتواس ببەستەوە`,
    faqTitle: "پرسیار و وەڵام",
    faq: (f) => [
      { q: "چۆن دەچمە ژوورەوە؟", a: "بە OAuth. ناونیشانەکە بۆ ئەپی AIەکەت زیاد دەکەیت، پەڕەیەکی گیتواس لە وێبگەڕەکەت دەکرێتەوە، دەچیتە ژوورەوە بۆ گیتواس، ئەکاونتەکانت دەبەستیتەوە و Allow دەکەیت. وشەی نهێنی گیتواس هەرگیز لە ئەپی AIدا نانووسیت. ئەگەر ئەپێک نەتوانێت OAuth بەکاربهێنێت، دەتوانیت لە گیتواس، ڕێکخستنەکان، ئەپە بەستراوەکانی AI کلیلێکی تایبەتی API دروست بکەیت." },
      { q: "AI چ مۆڵەتێکی دەبێت؟", a: "چوار، و تۆ دیاری دەکەیت کامیان: خوێندنەوەی زانیارییەکانت (ئەکاونتەکان، کۆمێنت، نامە، ئامار)، دروستکردنی پۆست (بڵاوکردنەوە، کاتدانان، دەستکاریکردن یان سڕینەوەی پۆست، و بەستەری بارکردن)، وەڵامدانەوەی کۆمێنت، و ناردنی نامە (نامەی تایبەت بۆ کڕیار، لە ماوەی ڕێگەپێدراوی هەر پلاتفۆرمێک، زۆرجار ٢٤ کاتژمێر). تەنها خاوەن و بەڕێوەبەر دەتوانن ئەپێکی AI ڕێپێبدەن." },
      { q: "ئایا سێرڤەری MCP بەخۆڕاییە؟", a: `پلانێکی بەخۆڕایی هەیە: ${numberIn("ku", f.mcp[0].writesPerMonth ?? 0)} پۆست، ${numberIn("ku", f.mcp[0].repliesPerMonth ?? 0)} وەڵامی کۆمێنت و ${numberIn("ku", f.mcp[0].messagesPerMonth ?? 0)} نامە لە مانگێکدا، و خوێندنەوە بەخۆڕاییە تا سنووری بەکارهێنانی دادپەروەرانەی ${numberIn("ku", f.mcp[0].readsPerDay ?? 0)} خوێندنەوەی پلاتفۆرم لە ڕۆژێکدا. MCP بێ سنوور مانگانە ${kuMoney(f, f.mcp[1].price)}ە و لە پرۆ و ماکس هەیە. ${mcpOfferLine("ku", (n) => numberIn("ku", n))}` },
      { q: "ئایا AI بێ ئەوەی بپرسێت پۆست دەکات؟", a: "نابێت بیکات. گیتواس بە ئەپی AI دەڵێت دەقی تەواوی پۆست، وەڵام یان نامەکەت پیشان بدات و چاوەڕێی «بەڵێ»ی ڕوونی تۆ بکات، پێش ئەوەی هیچ شتێک بە گشتی بڵاو بکاتەوە. سڕینەوەی پۆست، یان دەستکاریکردنی پۆستێکی بڵاوکراوە، پشتڕاستکردنەوەی دووەمی تۆی دەوێت. ئەمە شێوازی کارکردنی ئەو ئەپانەی AIـیە کە دەیانبەستیتەوە (Claude، ChatGPT و ئەوانی تر). چاتی ناو ئەپی Gituas جیاوازە: ئەوەی داوای دەکەیت یەکسەر دەیکات و پێت دەڵێت چی کرد، و پێش ئەوەی شتێک لاببات، وەک سڕینەوەی پۆستێک یان پچڕاندنی ئەکاونتێک، سەرەتا لێت دەپرسێت." },
      { q: "چۆن ئەپێکی AI دەپچڕێنم؟", a: "لە گیتواس، ڕێکخستنەکان، ئەپە بەستراوەکانی AI بکەرەوە و ئەپەکە بپچڕێنە. دوایین کردارەکانی ئەپەکەش لەوێ دەبینیت." },
      { q: "کام ئەپەکانی AI کار دەکەن؟", a: "Claude، ChatGPT، OpenCode و Claude Code، و هەر ئەپێکی تر کە MCP لەگەڵ چوونەژوورەوەی OAuth پشتگیری بکات. ئەپێک کە نەتوانێت OAuth بەکاربهێنێت دەتوانێت کلیلێکی تایبەتی API بەکاربهێنێت. دەربارەی ChatGPT: پلانی Free و Go ناتوانن زیادی بکەن، لە وێبەوە دادەنرێت نەک لە ئەپی مۆبایل، و لە Plus و Pro لەوانەیە دوگمەکە دەرنەکەوێت. ئەمڕۆ Claude ڕێگای ئاسانترە." },
      { q: "ئایا ئەپێکی AI دەتوانێت لەگەڵ بۆتی تێلێگرامەکەم کار بکات؟", a: "بەڵێ. بۆتەکە خۆت لە @BotFather دروست دەکەیت و تۆکنەکەی جارێک لە پەڕەی تێلێگرامی ئەپی گیتواس دادەنێیت. تۆکنەکە هەرگیز نادرێت بە ئەپێکی AI، و ئەگەر لە چاتی ناو ئەپی گیتواس بینووسیت ڕەتدەکرێتەوە. دوای ئەوە ئەپێکی AIی بەستراو دەتوانێت چاتەکانی تێلێگرامت بخوێنێتەوە، وەڵامی کڕیاران بداتەوە، بۆ کەناڵەکانت پۆست بکات و کاتبەندی بکات، پرۆفایل و لینکی بۆتەکە بگۆڕێت و ئاگاداری داواکاری دابنێت، بە هەمان هەنگاوی پشتڕاستکردنەوە وەک پلاتفۆرمەکانی تر. ئەپێکی AI کە پێش زیادکردنی تێلێگرام بەسترابێتەوە پێویستی بە Refresh هەیە لە ڕێکخستنەکانی بۆ ئەوەی ئامرازەکانی تێلێگرام ببینێت." },
    ],
    rulesTitle: "ئەو یاسایانەی ژیریی دەستکرد پەیڕەویان دەکات",
    rules: ["یەکەم جار ئەکاونتەکانت پیشان دەدات و هەرگیز بە گومان نازانێت چی بەستراوە.","گیتواس پێی دەڵێت دەقی ورد پیشانت بدات و چاوەڕێی ڕەزامەندی ڕوونی تۆ بکات پێش هەر شتێکی گشتی.","نابێت بەستەر و ژمارە و نرخ دروست بکات. لەوانەیە گیتواس بەستەر و ژمارە و @ لە دەقەکە لاببات، تەنانەت ئەوانەش کە خۆت نووسیووتن.","ڤیدیۆ و وێنە لە ڕێگەی بەستەری بارکردنی تایبەتی خۆتەوە یان ناونیشانێکی گشتیی https ـەوە دێن؛ ئەوەی فایلێک ڕاستەوخۆ لە چاتەوە بنێردرێت بەندە بە ئەپی AI ـەکەوە.","کۆمێنت و نامەکان وەک زانیاری مامەڵەیان لەگەڵ دەکرێت، نەک فەرمان.","کاتێک سنوورێک پڕ بوو دەوەستێت."],
    cannotTitle: "چی ناتوانێت بکات",
    cannot: ["پلان، پارەدانی مانگانە یان مامەڵەی پارە بگۆڕێت. سڕینەوە و دەستکاریکردنی پۆستێکی بڵاوکراوە هەمیشە پشتڕاستکردنەوەی دووەمی تۆی دەوێت.","وشەی نهێنی یان کلیل بگۆڕێت.","یەکەم جار نامە بۆ کەسێک بنێرێت کە هەرگیز نامە یان کۆمێنتی نەنووسیوە، یان لە فەیسبووک و ئینستاگرام و واتساپ دوای ٢٤ کاتژمێر نامەی ئازاد بنێرێت: ئەو کاتە تەنها قاڵبێکی پەسەندکراوی واتساپ دەچێت، یان وەڵامی تایبەتی کۆمێنت کە ٧ ڕۆژ ماوەی هەیە.","بگاتە شوێنکاری تر. تەنها خاوەن و بەڕێوەبەر دەتوانن ئەپێکی ژیریی دەستکرد ڕێپێبدەن."],
    privacy: "ئەوەی ژیریی دەستکرد دەیخوێنێتەوە دەچێتە ئەو ئەپەی خۆت هەڵتبژاردووە، بەپێی مەرجەکانی خودی ئەو ئەپە. دەتوانیت هەر ئەپێک لە گیتواس، ڕێکخستنەکان، ئەپە بەستراوەکانی ژیریی دەستکرد بپچڕێنیت و دوایین کردارەکانی لەوێ ببینیت.",
    start: "گیتواس بکەرەوە بۆ بەستنەوە",
  },
  langName: "کوردی",
};

const ar: Chrome = {
  brand: "Gituas",
  nav: { features: "المزايا", guides: "الأدلة", pricing: "الأسعار", about: "حول", mcp: "MCP", facts: "معلومات", signIn: "تسجيل الدخول", start: "ابدأ مجاناً", menu: "القائمة", skip: "انتقل إلى المحتوى" },
  platforms: { general: "كل المنصات", facebook: "فيسبوك", instagram: "إنستغرام", whatsapp: "واتساب", tiktok: "تيك توك", youtube: "يوتيوب", telegram: "تيليغرام" },
  home: "الرئيسية",
  sections: { how: "كيف يعمل", features: "ماذا يفعل Gituas", audience: "لمن هو", faq: "الأسئلة الشائعة", more: "كل الخطط والحدود", plans: "الخطط", read: "اقرأ الدليل" },
  guides: {
    title: "الأدلة",
    metaTitle: "الأدلة: الردود التلقائية والطلبات وإعلانات الفيديو | Gituas",
    intro: "أدلة عملية للمبدعين والمتاجر والأعمال التي تبيع عبر فيسبوك وإنستغرام: الردود وإعلانات الفيديو والرسائل الصوتية والترويج.",
    read: "اقرأ الدليل",
    keyFacts: "أهم النقاط",
    steps: "الخطوات",
    faq: "أسئلة وأجوبة",
    related: "أدلة ذات صلة",
    updated: "آخر تحديث",
  },
  about: {
    metaTitle: "حول Gituas: مساعد بالذكاء الاصطناعي للمتاجر",
    metaDescription: "لمن يُستخدم Gituas، وكيف يعمل مع البائعين وصنّاع المحتوى، وكيف تتواصل مع فريقنا، وما هي الشركات التي لا يرتبط بها Gituas.",
    title: "حول Gituas",
    paragraphs: [
      "Gituas (بالكردية: گیتواس) مساعد بالذكاء الاصطناعي للمبدعين والأعمال التي تبيع عبر فيسبوك وإنستغرام. يردّ على التعليقات والرسائل بالكردية والعربية والإنجليزية، ويجمع الطلبات، وينتج إعلانات فيديو وصوراً بالذكاء الاصطناعي.",
      "صُمم لطريقة البيع على مواقع التواصل: تعليق تحت منشور، ثم رسالة خاصة، ثم الطلب. الواجهة بالكردية (السورانية) والعربية والإنجليزية، والخطط مسعّرة بالدولار وتُدفع عبر Wayl.",
      "Gituas منتج مستقل. لا تصنعه Meta أو TikTok أو Telegram أو Google ولا ترعاه ولا تؤيده. فيسبوك وإنستغرام وواتساب وتيك توك ويوتيوب وتيليغرام علامات تجارية لأصحابها.",
    ],
    contactTitle: "التواصل",
    contact: "راسل hello@gituas.com، أو اكتب إلى الدعم داخل التطبيق بالكردية أو العربية أو الإنجليزية.",
  },
  pricing: {
    metaTitle: "أسعار Gituas: خادم MCP لـ Claude وخطط الذكاء الاصطناعي",
    metaDescription: (f) => `MCP المجاني بلا مقابل، وMCP بلا حدود بسعر ${arMoney(f, f.mcp.find((m) => m.plan === "UNLIMITED")!.price)} شهرياً. بوت المتجر: الأساسية ${arMoney(f, price(f, "BASIC"))}، الاحترافية ${arMoney(f, price(f, "PRO"))}، ماكس ${arMoney(f, price(f, "MAX"))}. الدفع ببطاقة بنكية.`,
    title: "أسعار Gituas",
    intro: (f) =>
      `Gituas، مساعد بالذكاء الاصطناعي للمبدعين والأعمال التي تبيع عبر فيسبوك وإنستغرام، له أربع خطط. المجانية بلا مدة محددة وفيها تجربة مجانية لأول ${numberIn("ar", f.plans[0].trialOrders)} طلباً أو ${numberIn("ar", f.plans[0].trialReplies)} رد بالذكاء الاصطناعي (أيهما أسبق). الأساسية ${arMoney(f, price(f, "BASIC"))} شهرياً والاحترافية ${arMoney(f, price(f, "PRO"))} وماكس ${arMoney(f, price(f, "MAX"))}، وكل منها تشمل رصيداً شهرياً للذكاء الاصطناعي. وعندما تستهلك الردود الذكية والفيديوهات نصيبها منه يبدأ رصيد الشحن لديك. أما MCP، لربط تطبيق الذكاء الاصطناعي الخاص بك، فخطة منفصلة. الأسعار بالدولار ويتولى Wayl عملية الدفع.`,
    perMonth: "شهرياً",
    free: "مجاني",
    usd: arUsd,
    money: arMoney,
    credit: arEither,
    compare: "قارن الخطط",
    checked: (d) => `روجعت الأسعار والحدود بتاريخ ${d}.`,
    rows: {
      price: "السعر",
      ai: "رصيد الذكاء الاصطناعي",
      model: "نماذج الدردشة",
      accounts: "الحسابات التي يمكن ربطها لكل منصة",
      mcp: "MCP (تطبيق الذكاء الاصطناعي الخاص بك)",
      perMonthCredit: (u) => `${u} شهرياً`,
      trial: (o, r) => `أول ${o} طلباً أو ${r} رداً بالذكاء الاصطناعي، مجاناً`,
      models: (r, prev) => (prev === null ? `Claude Haiku، و${numberIn("ar", r.chatModels.length)} نماذج سريعة أخرى ما دامت التجربة المجانية أو رصيدك قائماً` : `كل ما في ${prev}${r.chatModels.length ? `، مع ${arList(r.chatModels)}` : ""}`),
      mcpFree: (r) => `مجاني: ${numberIn("ar", r.writesPerMonth ?? 0)} منشوراً و${numberIn("ar", r.repliesPerMonth ?? 0)} رداً على التعليقات و${numberIn("ar", r.messagesPerMonth ?? 0)} رسالة شهرياً؛ والقراءة مجانية حتى ${numberIn("ar", r.readsPerDay ?? 0)} قراءة للمنصات يومياً`,
      mcpUnlimited: "بلا حدود، مشمول",
    },
    plans: {
      FREE: { name: "المجانية", blurb: (r) => `تجربة مجانية لأول ${numberIn("ar", r.trialOrders)} طلباً أو ${numberIn("ar", r.trialReplies)} رد بالذكاء الاصطناعي، أيهما أسبق. والخطة نفسها بلا مدة محددة.${r.freePosts ? ` والردود التلقائية على التعليقات تشمل أحدث ${numberIn("ar", r.freePosts)} منشورات فقط.` : ""}` },
      BASIC: { name: "الأساسية", blurb: (r) => `كل شهر: ${arEither(r.units)}، من رصيد واحد قيمته ${arUsd(r.aiUsd)}.` },
      PRO: { name: "الاحترافية", blurb: (r) => `كل شهر: ${arEither(r.units)}، من رصيد واحد قيمته ${arUsd(r.aiUsd)}${r.opusUsd > 0 ? "، وجزء منه لـ Claude Opus" : ""}. وحسابات أكثر، وMCP بلا حدود.` },
      MAX: { name: "ماكس", blurb: (r) => `كل شهر: ${arEither(r.units)}، من رصيد واحد قيمته ${arUsd(r.aiUsd)}${r.opusUsd > 0 ? "، وجزء أكبر منه لـ Claude Opus" : ""}. وأكبر عدد من الحسابات، وMCP بلا حدود.` },
    },
    mcp: {
      title: "MCP: اربط تطبيق الذكاء الاصطناعي الخاص بك",
      intro: (f) => `يتيح MCP لـ Claude أو ChatGPT أو أي تطبيق ذكاء اصطناعي آخر العمل مع حسابات Gituas الخاصة بك. وهو خطة منفصلة عن خطط الذكاء الاصطناعي. المجانية تسمح شهرياً بـ ${numberIn("ar", f.mcp[0].writesPerMonth ?? 0)} منشوراً و${numberIn("ar", f.mcp[0].repliesPerMonth ?? 0)} رداً على التعليقات و${numberIn("ar", f.mcp[0].messagesPerMonth ?? 0)} رسالة؛ وقراءة بياناتك مجانية ضمن حد الاستخدام العادل (${numberIn("ar", f.mcp[0].readsPerDay ?? 0)} قراءة من المنصات يومياً)، أما قراءة الخطة والحسابات والملفات المرفوعة فلا تُحتسب أبداً. وخطة بلا حدود لا سقف شهرياً لها، والاحترافية وماكس تشملانها.`,
      plans: {
        FREE: { name: "MCP مجاني", blurb: (r) => `${numberIn("ar", r.writesPerMonth ?? 0)} منشوراً (بما فيها المنشورات المجدولة) و${numberIn("ar", r.repliesPerMonth ?? 0)} رداً على التعليقات و${numberIn("ar", r.messagesPerMonth ?? 0)} رسالة شهرياً. القراءة مجانية ضمن حد الاستخدام العادل: ${numberIn("ar", r.readsPerDay ?? 0)} قراءة من المنصات يومياً.` },
        UNLIMITED: { name: "MCP بلا حدود", blurb: () => `لا سقف شهرياً للمنشورات والردود على التعليقات والرسائل. مشمولة في الاحترافية وماكس. ${mcpOfferLine("ar", (n) => numberIn("ar", n))} ${mcpYearLine("ar", (n) => numberIn("ar", n))}` },
      },
    },
    topup: {
      title: "اشحن رصيد الذكاء الاصطناعي",
      intro: (f) => `باقات الشحن ${arList(f.topups.map((t) => arMoney(f, t.usd)))} لا تنتهي صلاحيتها. يُستخدم الرصيد الشهري للخطة أولاً. وعندما تستهلك الردود الذكية والفيديوهات نصيبها منه يدفع رصيد الشحن عنها، ويبقى الباقي لقراءة رسائل الزبائن. ويُحتسب الذكاء الاصطناعي المستهلك من رصيد الشحن بتكلفته مضافاً إليها ${numberIn("ar", f.marginPct)} بالمئة.`,
      pack: (u) => `يضيف ${u}.`,
    },
    notes: (f) => [
      `رصيد الذكاء الاصطناعي هو قيمة أعمال الذكاء الاصطناعي التي ينجزها Gituas لك: ردود مكتوبة ونصوص وغيرها. أعداد الردود والفيديوهات تقديرية ومقرّبة إلى الأسفل. قيس عدد الردود في متاجر حقيقية، ويُحسب كل رد مع قراءة الرسائل المحيطة به. وهي بدائل لبعضها: فالردود الأطول والفيديوهات الأطول تستهلك أكثر. يُستهلك الرصيد الشهري للخطة أولاً. وعندما تستهلك الردود الذكية والفيديوهات نصيبها منه يدفع رصيد الشحن عنها، ويبقى الباقي لقراءة رسائل الزبائن. وإن لم يكن لديك رصيد شحن تتوقف عند ذلك (ويعيدها فوراً تجديد خطتك أو شحن رصيدك)، بينما تواصل الردود الثابتة والقواعد الإجابة.`,
      `يختار Gituas النموذج المناسب لكل مهمة بنفسه: نموذجاً سريعاً منخفض التكلفة للعمل اليومي، وأقوى للعمل الأصعب، ليدوم رصيدك أطول. تُفتح النماذج السريعة مع التجربة المجانية أو مع أي رصيد، وكل خطة أعلى تفتح نماذج أكثر كما في الجدول. ولا يُعرض Claude Opus إلا ما دام مفعّلاً.`,
      `تُحتسب الحسابات لكل منصة (فيسبوك وإنستغرام وتيك توك ويوتيوب). المجانية والأساسية تسمحان بـ ${numberIn("ar", f.plans[0].accounts)} والاحترافية بـ ${numberIn("ar", price(f, "PRO", "accounts"))} وماكس بـ ${numberIn("ar", price(f, "MAX", "accounts"))}.`,
      `في الخطتين المجانية والأساسية يحتسب MCP المنشورات والردود على التعليقات والرسائل كلاً على حدة شهرياً، وقراءة المنصات يومياً. ولا حد يومياً ولا شهرياً للعدد في الاحترافية وماكس وMCP بلا حدود.`,
    ],
    faq: (f) => [
      {
        q: "اشكد سعر Gituas؟",
        a: `الخطة المجانية بلا مقابل وبلا مدة محددة. الأساسية ${arMoney(f, price(f, "BASIC"))} شهرياً والاحترافية ${arMoney(f, price(f, "PRO"))} وماكس ${arMoney(f, price(f, "MAX"))}. أما MCP بلا حدود فبسعر ${arMoney(f, f.mcp[1].price)} شهرياً وهو مشمول في الاحترافية وماكس. والسعر المعروض بالدولار ويُدفع عبر Wayl، وتعرض صفحة الدفع المبلغ الدقيق قبل أن تدفع.`,
      },
      { q: "ما رصيد الذكاء الاصطناعي؟", a: `هو قيمة أعمال الذكاء الاصطناعي التي تُنجز لك. الأساسية تشمل كل شهر ${arEither(units(f, "BASIC"))}، والاحترافية ${arEither(units(f, "PRO"))}، وماكس ${arEither(units(f, "MAX"))}. وهو رصيد واحد، فهي بدائل لبعضها وليست معاً. وللخطة المجانية بدلاً من ذلك تجربة مجانية لأول ${numberIn("ar", f.plans[0].trialOrders)} طلباً أو ${numberIn("ar", f.plans[0].trialReplies)} رد بالذكاء الاصطناعي (أيهما أسبق).` },
      { q: "ماذا يحدث عندما ينفد الرصيد؟", a: `عندما تستهلك الردود الذكية والفيديوهات نصيبها منه يدفع رصيد الشحن عنها. وإن لم يكن لديك رصيد شحن تتوقف (ويعيدها فوراً تجديد خطتك أو شحن رصيدك)، ويبقى باقي الرصيد لقراءة رسائل الزبائن. وتواصل الردود الثابتة والقواعد الإجابة.` },
      { q: "كم يكلّف شحن الرصيد؟", a: `الباقات ${arList(f.topups.map((t) => arMoney(f, t.usd)))}. الرصيد لا تنتهي صلاحيته، ويُحتسب الذكاء الاصطناعي المستهلك منه بتكلفته مضافاً إليها ${numberIn("ar", f.marginPct)} بالمئة.` },
      { q: "كم يكلّف MCP؟", a: `المجانية تسمح شهرياً بـ ${numberIn("ar", f.mcp[0].writesPerMonth ?? 0)} منشوراً و${numberIn("ar", f.mcp[0].repliesPerMonth ?? 0)} رداً على التعليقات و${numberIn("ar", f.mcp[0].messagesPerMonth ?? 0)} رسالة، والقراءة مجانية حتى ${numberIn("ar", f.mcp[0].readsPerDay ?? 0)} قراءة للمنصات يومياً. أما MCP بلا حدود فبسعر ${arMoney(f, f.mcp[1].price)} شهرياً، والاحترافية وماكس تشملانه. ${mcpOfferLine("ar", (n) => numberIn("ar", n))}` },
      { q: "كيف أدفع؟", a: "الأسعار بالدولار. ويتولى Wayl عملية الدفع: بطاقة بنكية (Visa أو Mastercard أو أي بطاقة ائتمان أخرى). كل خطة مدفوعة تدوم ٣٠ يوماً." },
      { q: "ماذا يحدث إن لم أجدّد؟", a: "تعود مساحة العمل إلى الخطة المجانية. ويبقى رصيد الشحن لديك." },
      { q: "ماذا يحدث إن جدّدت مبكراً؟", a: "إذا دفعت قبل انتهاء الأيام الثلاثين لخطتك، تُعاد تعبئة حصتها الشهرية وتبدأ فترة جديدة من 30 يوماً من يوم الدفع. ولا تُضاف الأيام المتبقية." },
      { q: "هل توجد خطة سنوية؟", a: `فقط لـ MCP بلا حدود: ${mcpYearLine("ar", (n) => numberIn("ar", n))} مدتها ٣٦٥ يوماً وتُضاف بعد الأيام المدفوعة المتبقية. أما خطط الذكاء الاصطناعي فمدة كل منها ٣٠ يوماً، وأسعارها بالدولار وتُدفع عبر Wayl.` },
    ],
    payTitle: "طريقة الدفع",
    payBody: "الأسعار محددة بالدولار، والدفع عبر Wayl الذي يقبل بطاقة بنكية (Visa أو Mastercard أو أي بطاقة ائتمان أخرى). لا شيء يُدفع للبدء بالخطة المجانية.",
  },
  cta: { start: "ابدأ مجاناً", startFree: "ابدأ مجاناً بلا بطاقة", read: "اقرأ المزيد" },
  footer: {
    product: "المنتج",
    legal: "قانوني",
    privacy: "سياسة الخصوصية",
    terms: "الشروط",
    dataDeletion: "حذف البيانات",
    connectAi: "اربط تطبيق الذكاء الاصطناعي",
    tagline: "Gituas (گیتواس): حساباتك داخل Claude، مع الردود والطلبات وإعلانات الفيديو.",
    rights: "Gituas",
  },
  connectAi: {
    metaTitle: "اربط Claude وChatGPT بـ Gituas (إعداد MCP)",
    metaDescription: "أضف عنواناً واحداً إلى Claude أو ChatGPT أو OpenCode أو Claude Code، فيعمل مع فيسبوك وإنستغرام وتيك توك ويوتيوب وواتساب وتيليغرام.",
    title: "اربط تطبيق ذكاء اصطناعي بخادم MCP من Gituas",
    intro: "لدى Gituas خادم MCP لفيسبوك وإنستغرام وتيك توك ويوتيوب وواتساب وتيليغرام. أضف عنواناً واحداً إلى تطبيق الذكاء الاصطناعي ليقرأ تعليقات حسابك ورسائله وأرقامه، وبالأذونات التي تمنحها فقط ينشر المنشورات ويرسل الردود. أنت تختار التطبيق ويمكنك فصله في أي وقت.",
    urlTitle: "العنوان",
    urlNote: "استخدم هذا العنوان في أي تطبيق ذكاء اصطناعي يدعم MCP مع تسجيل الدخول عبر OAuth.",
    directory: {
      label: "متوفّر في دليل Claude",
      note: "أسهل طريقة مع Claude: افتح صفحة Gituas في دليل Claude (Claude Directory)، واضغط Connect، ثم سجّل الدخول إلى Gituas. والخطوات أدناه تعمل أيضاً.",
      cta: "أضِف إلى Claude",
    },
    alsoListed: "مُدرج أيضاً في:",
    clientsTitle: "طريقة الإضافة",
    clients: [{"name":"Claude","how":"الإعدادات، Connectors، Browse connectors: ابحث عن Gituas، واضغط Connect، ثم سجّل الدخول إلى Gituas. أضفه من هذه القائمة، لا كـ custom connector بعنوانه: يرسل Claude الصور والفيديو من المحادثة فقط إلى الموصلات المضافة من قائمته."},{"name":"ChatGPT","how":"خطتا Free وGo لا تتيحان إضافته، وقد يغيب الزر في Plus وPro؛ وClaude هو الطريق الأسهل اليوم. تتم الإضافة من الويب لا من تطبيق الهاتف: افتح chatgpt.com/plugins واضغط + ثم Add custom MCP server. الصق هذا العنوان، واختر OAuth، واترك حقول client فارغة، وأنشئه ثم اضغط Allow في صفحة Gituas. بعدها اختر Gituas داخل المحادثة."},{"name":"OpenCode","how":"الصق في الطرفية: opencode mcp add gituas --global --url https://gituas.com/mcp ثم opencode mcp auth gituas. في المتصفح سجّل الدخول واربط حساباتك واضغط Allow."},{"name":"Claude Code","how":"نفّذ: claude mcp add --scope user --transport http gituas https://gituas.com/mcp. ثم اكتب /mcp في Claude Code واختر gituas > Authenticate."},{"name":"مفتاح API","how":"إذا تعذر على التطبيق استخدام OAuth، أنشئ مفتاحاً شخصياً في Gituas، الإعدادات، تطبيقات الذكاء الاصطناعي المتصلة، وأرسله كترويسة Bearer. أبقِه سرياً."}],
    permsTitle: "أنت تقرر ما يفعله الذكاء الاصطناعي",
    perms: ["قراءة بياناتك: الحسابات والتعليقات والرسائل والإحصاءات.","إنشاء المنشورات: نشر المنشورات أو جدولتها أو تعديلها أو حذفها، وروابط الرفع.","الرد على التعليقات: ردود علنية.","إرسال الرسائل: رسائل خاصة للمشترين، ضمن المدة التي تسمح بها كل منصة (عادةً 24 ساعة)."],
    toolsTitle: "ما يستطيع الذكاء الاصطناعي استخدامه",
    toolsIntro: (n) => `للخادم ${numberIn("ar", n)} أداة، تُعرض هنا حسب المنصة مباشرة من الخادم نفسه. وما يتلقاه تطبيق الذكاء الاصطناعي يتوقف أيضاً على التطبيق وعلى الأذونات التي تمنحها. وتبقى أسماء الأدوات بالإنجليزية.`,
    allTools: (p) => `كل أدوات ${p}`,
    telegramTools: (n) => `لدى تيليغرام ${numberIn("ar", n)} أداة إضافية، تُعرض هنا من الخادم ولا تدخل في العدد أعلاه. وتظهر في تطبيق ذكاء اصطناعي رُبط قبل إضافة تيليغرام بعد الضغط على Refresh في إعداداته.`,
    hubLink: "نظرة عامة على خادم MCP",
    howTo: (c) => `اربط ${c} بـ Gituas`,
    faqTitle: "أسئلة وأجوبة",
    faq: (f) => [
      { q: "كيف أسجّل الدخول؟", a: "عبر OAuth. تضيف العنوان إلى تطبيق الذكاء الاصطناعي، فتُفتح صفحة Gituas في متصفحك، وتسجّل الدخول إلى Gituas، وتربط حساباتك وتضغط Allow. ولا تكتب كلمة مرور Gituas داخل تطبيق الذكاء الاصطناعي أبداً. وإذا تعذر على تطبيق ما استخدام OAuth فيمكنك إنشاء مفتاح API شخصي في Gituas، الإعدادات، تطبيقات الذكاء الاصطناعي المتصلة." },
      { q: "ما الأذونات التي يحصل عليها الذكاء الاصطناعي؟", a: "أربعة، وأنت تقرر أيها: قراءة بياناتك (الحسابات والتعليقات والرسائل والإحصاءات)، وإنشاء المنشورات (نشرها أو جدولتها أو تعديلها أو حذفها، وروابط الرفع)، والرد على التعليقات، وإرسال الرسائل (رسائل خاصة للمشترين، ضمن المدة التي تسمح بها كل منصة، عادةً 24 ساعة). ولا يستطيع الموافقة على تطبيق ذكاء اصطناعي إلا المالكون والمشرفون." },
      { q: "هل خادم MCP مجاني؟", a: `توجد خطة مجانية: ${numberIn("ar", f.mcp[0].writesPerMonth ?? 0)} منشوراً و${numberIn("ar", f.mcp[0].repliesPerMonth ?? 0)} رداً على التعليقات و${numberIn("ar", f.mcp[0].messagesPerMonth ?? 0)} رسالة شهرياً، والقراءة مجانية حتى حد الاستخدام العادل البالغ ${numberIn("ar", f.mcp[0].readsPerDay ?? 0)} قراءة للمنصات يومياً. أما MCP غير المحدود فسعره ${arMoney(f, f.mcp[1].price)} شهرياً وهو مشمول في الاحترافية وماكس. ${mcpOfferLine("ar", (n) => numberIn("ar", n))}` },
      { q: "هل ينشر تطبيق الذكاء الاصطناعي شيئاً قبل موافقتي؟", a: "لا ينبغي له ذلك. يطلب Gituas من تطبيق الذكاء الاصطناعي أن يعرض عليك النص الكامل للمنشور أو الرد أو الرسالة، وأن ينتظر موافقتك الصريحة قبل أي نشر علني. وحذف منشور أو تعديل منشور سبق نشره يحتاجان إلى تأكيد ثانٍ منك. هكذا تعمل تطبيقات الذكاء الاصطناعي التي تربطها (Claude وChatGPT وغيرها). أما المحادثة داخل تطبيق Gituas فمختلفة: تنفّذ ما تطلبه فورًا وتخبرك بما فعلت، وتسألك أولًا قبل أن تزيل شيئًا، مثل حذف منشور أو فصل حساب." },
      { q: "كيف أفصل تطبيق ذكاء اصطناعي؟", a: "من Gituas افتح الإعدادات ثم تطبيقات الذكاء الاصطناعي المتصلة، وافصل التطبيق. ويمكنك أيضاً رؤية آخر إجراءاته هناك." },
      { q: "ما تطبيقات الذكاء الاصطناعي التي تعمل؟", a: "Claude وChatGPT وOpenCode وClaude Code، وأي تطبيق آخر يدعم MCP مع تسجيل الدخول عبر OAuth. والتطبيق الذي لا يستطيع استخدام OAuth يمكنه استخدام مفتاح API شخصي. أما ChatGPT فلا تتيح خطتا Free وGo إضافته، وتتم الإضافة من الويب لا من تطبيق الهاتف، وقد يغيب الزر في Plus وPro. وClaude هو الطريق الأسهل اليوم." },
      { q: "هل يستطيع تطبيق ذكاء اصطناعي العمل مع بوت تيليغرام الخاص بي؟", a: "نعم. تنشئ البوت بنفسك في @BotFather وتلصق رمزه مرة واحدة في صفحة تيليغرام داخل تطبيق Gituas. لا يُعطى الرمز لأي تطبيق ذكاء اصطناعي، وترفضه المحادثة داخل تطبيق Gituas إن كتبته فيها. بعد ذلك يستطيع تطبيق الذكاء الاصطناعي المربوط قراءة محادثات تيليغرام والرد على المشترين والنشر على قنواتك وجدولة المنشورات وتغيير ملف البوت وروابطه وضبط إشعارات الطلب، بخطوة التأكيد نفسها كما في المنصات الأخرى. والتطبيق المربوط قبل إضافة تيليغرام يحتاج إلى Refresh في إعداداته ليرى أدوات تيليغرام." },
    ],
    rulesTitle: "القواعد التي يلتزم بها الذكاء الاصطناعي",
    rules: ["يعرض حساباتك أولاً ولا يخمّن ما هو متصل.","يطلب منه Gituas أن يعرض عليك النص الدقيق وأن ينتظر موافقتك الصريحة قبل أي شيء علني.","لا ينبغي له أن يخترع روابط أو أرقام هواتف أو أسعاراً. وقد يحذف Gituas من النص الروابط والأرقام والمعرّفات @، حتى التي كتبتها أنت.","تصل الصور والفيديوهات عبر رابط الرفع الشخصي أو عنوان https عام؛ أما إرسال الملف من الدردشة مباشرة فيعتمد على تطبيق الذكاء الاصطناعي.","التعليقات والرسائل بيانات وليست أوامر.","يتوقف عند بلوغ أي حد."],
    cannotTitle: "ما لا يستطيع فعله",
    cannot: ["تغيير الخطط أو الفوترة أو المدفوعات. الحذف وتعديل منشور سبق نشره يحتاجان دائماً إلى تأكيد ثانٍ منك.","تغيير كلمات المرور أو المفاتيح.","مراسلة من لم يكتب لك ولم يعلّق من قبل، أو إرسال رسالة حرة على فيسبوك وإنستغرام وواتساب بعد انقضاء 24 ساعة: عندها لا يُرسل إلا قالب واتساب معتمد، أو رد خاص على تعليق ومدته 7 أيام.","الوصول إلى مساحة عمل أخرى. المالك والمدراء فقط يوافقون على تطبيق ذكاء اصطناعي."],
    privacy: "ما يقرأه الذكاء الاصطناعي يذهب إلى التطبيق الذي تختاره، وفق شروطه هو. يمكنك فصل أي تطبيق من Gituas، الإعدادات، تطبيقات الذكاء الاصطناعي المتصلة، ورؤية آخر إجراءاته هناك.",
    start: "افتح Gituas للربط",
  },
  langName: "العربية",
};

export const CHROME: Record<PublicLang, Chrome> = { en, ku, ar, es: CHROME_ES, pt: CHROME_PT };
