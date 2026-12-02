// The words around the website's content: navigation, buttons, labels, the pricing and About pages' own text.
// Hand-written in the three languages; the long-form copy is in content/*.json.

import type { SiteLang } from "./langs";

export interface Chrome {
  brand: string;
  nav: { features: string; guides: string; pricing: string; about: string; signIn: string; start: string; menu: string; skip: string };
  home: string;
  sections: { how: string; features: string; audience: string; faq: string; more: string; plans: string; read: string };
  guides: { title: string; metaTitle: string; intro: string; read: string; keyFacts: string; steps: string; faq: string; related: string; updated: string };
  about: { metaTitle: string; metaDescription: string; title: string; paragraphs: string[]; contactTitle: string; contact: string };
  pricing: {
    metaTitle: string;
    metaDescription: string;
    title: string;
    intro: string;
    perMonth: string;
    free: string;
    forShop: string;
    compare: string;
    checked: (date: string) => string;
    rows: {
      price: string;
      posts: string;
      allPosts: string;
      replies: string;
      ai: string;
      voice: string;
      boost: string;
      video: string;
      pictures: string;
      accounts: string;
      model: string;
      fast: string;
      opus: string;
      none: string;
    };
    units: { perDay: string; perMonth: string; newest: (n: number) => string; ads: string; pics: string };
    plans: Record<"FREE" | "MERCHANT" | "PRO" | "MAX", { name: string; blurb: string }>;
    /** What the numbers in the table are: ceilings on one shared allowance. */
    notes: string[];
    faq: (maxOpen: boolean) => { q: string; a: string }[];
    payTitle: string;
    payBody: string;
  };
  cta: { start: string; startFree: string; read: string };
  footer: { product: string; legal: string; privacy: string; terms: string; dataDeletion: string; connectAi: string; newsroom: string; tagline: string; rights: string };
  connectAi: {
    metaTitle: string;
    metaDescription: string;
    title: string;
    intro: string;
    urlTitle: string;
    urlNote: string;
    clientsTitle: string;
    clients: { name: string; how: string }[];
    permsTitle: string;
    perms: string[];
    toolsTitle: string;
    tools: { name: string; text: string }[];
    rulesTitle: string;
    rules: string[];
    cannotTitle: string;
    cannot: string[];
    privacy: string;
    start: string;
  };
  langName: string;
}

const en: Chrome = {
  brand: "Gituas",
  nav: { features: "Features", guides: "Guides", pricing: "Pricing", about: "About", signIn: "Sign in", start: "Start free", menu: "Menu", skip: "Skip to content" },
  home: "Home",
  sections: { how: "How it works", features: "What Gituas does", audience: "Who it is for", faq: "Frequently asked questions", more: "See all plans and limits", plans: "Plans", read: "Read the guide" },
  guides: {
    title: "Guides",
    metaTitle: "Guides: automatic replies, orders and video ads on Facebook and Instagram in Kurdistan and Iraq | Gituas",
    intro: "Practical guides for creators and businesses that sell on Facebook and Instagram in Kurdistan and Iraq.",
    read: "Read the guide",
    keyFacts: "Key facts",
    steps: "Steps",
    faq: "Questions and answers",
    related: "Related guides",
    updated: "Updated",
  },
  about: {
    metaTitle: "About Gituas: an AI assistant for creators and businesses in Kurdistan and Iraq",
    metaDescription: "Who Gituas is for, how it works in Kurdistan and Iraq, how to contact the team, and what Gituas is not affiliated with.",
    title: "About Gituas",
    paragraphs: [
      "Gituas (Kurdish: گیتواس) is an AI assistant for creators, shops and businesses on Facebook and Instagram in Kurdistan and Iraq. It answers comments and messages in Kurdish and Arabic, collects orders, and makes video ads and pictures with AI.",
      "It is built for how selling works in Kurdistan and Iraq: a comment under a post, a direct message, then cash on delivery. The interface is in Kurdish (Sorani), Arabic and English, and plans are priced in US dollars and paid in Iraqi dinar through Wayl.",
      "The same team makes Hawalnoos (هەواڵنووس) at hawalnoos.com, a newsroom tool for news agencies and news pages.",
      "Gituas is an independent product. It is not made, endorsed or sponsored by Meta, TikTok or Google. Facebook, Instagram, WhatsApp, TikTok and YouTube are trademarks of their owners.",
    ],
    contactTitle: "Contact",
    contact: "Email hello@gituas.com, or write to support on WhatsApp at +964 771 010 6009, in Kurdish, Arabic or English.",
  },
  pricing: {
    metaTitle: "Gituas pricing: Free, Merchant and Pro plans",
    metaDescription: "Gituas costs $0 on the Free plan, $10 a month for Merchant and $16 for Pro, per connected account, paid in Iraqi dinar with FIB, ZainCash, QiCard, FastPay or card.",
    title: "Gituas pricing",
    intro:
      "Gituas, an AI assistant for creators and businesses on Facebook and Instagram in Kurdistan and Iraq, costs $0 on the Free plan, $10 a month on Merchant and $16 a month on Pro, per connected account, paid in Iraqi dinar through Wayl, converted at checkout. One connected Facebook Page or Instagram account is one account on a plan. The Free plan has no time limit.",
    perMonth: "per connected account per month",
    free: "Free",
    forShop: "per connected account",
    compare: "Compare the plans",
    checked: (d) => `Prices and limits checked on ${d}.`,
    rows: {
      price: "Price",
      posts: "Automatic replies on",
      allPosts: "all posts",
      replies: "Automatic replies per day, up to",
      ai: "AI-written replies per month, up to",
      voice: "Buyer voice notes read per day, up to",
      boost: "Boost analyses per day, up to",
      video: "AI video ads per month, up to",
      pictures: "AI pictures per month, up to",
      accounts: "Accounts you can connect, per platform",
      model: "AI model",
      fast: "Standard AI model",
      opus: "Strongest model (Claude Opus), within a monthly share",
      none: "Not included",
    },
    units: { perDay: "a day", perMonth: "a month", newest: (n) => `the newest ${n} posts`, ads: "videos", pics: "pictures" },
    plans: {
      FREE: { name: "Free", blurb: "Try automatic replies on your newest posts." },
      MERCHANT: { name: "Merchant", blurb: "Replies on 25 posts, voice notes, AI videos and pictures." },
      PRO: { name: "Pro", blurb: "Replies on every post, with more room for videos and pictures." },
      MAX: { name: "Max", blurb: "The most room, and the strongest AI model for replies and scripts." },
    },
    notes: [
      "Automatic replies are the answers Gituas sends by itself from your product data, templates and rules; the daily number is their cap. AI-written replies are the ones the AI composes in your own words and are counted separately each month.",
      "AI features of a workspace share one monthly AI allowance, and every paid account adds its plan's share. The numbers above are ceilings: when the allowance is used up, AI features pause until next month while fixed replies and rules keep answering.",
      "Plans are bought per connected account. The number of accounts you may connect is per platform (Facebook, Instagram, TikTok, YouTube) and follows the best plan in the workspace.",
    ],
    faq: (maxOpen) => [
      {
        q: "How much does Gituas cost?",
        a: `The Free plan costs nothing and has no time limit. Merchant is $10 a month and Pro is $16 a month, per connected account.${maxOpen ? " Max is $39 a month." : ""} You pay it in Iraqi dinar; checkout shows the exact amount.`,
      },
      { q: "What counts as an account?", a: "One connected Facebook Page or Instagram account is one account. A plan is bought per account and also covers publishing to TikTok and YouTube for it." },
      { q: "How do I pay?", a: "Prices are in dollars and you pay the same amount in Iraqi dinar through Wayl: FIB, ZainCash, QiCard, FastPay or a card. Each paid plan lasts 30 days." },
      { q: "What happens if I do not renew?", a: "The account goes back to the Free plan: automatic replies on the newest 3 posts and up to 100 replies a day." },
    ],
    payTitle: "Paying in Iraq",
    payBody: "Prices are in US dollars; payment is in Iraqi dinar (checkout shows the exact amount) through Wayl, which accepts FIB, ZainCash, QiCard, FastPay and cards. There is nothing to pay to start on the Free plan.",
  },
  cta: { start: "Start free", startFree: "Start free, no card needed", read: "Read more" },
  footer: {
    product: "Product",
    legal: "Legal",
    privacy: "Privacy policy",
    terms: "Terms",
    dataDeletion: "Data deletion",
    connectAi: "Connect your AI app",
    newsroom: "Hawalnoos, for news agencies and news pages",
    tagline: "Gituas (گیتواس): AI replies, orders and video ads on Facebook and Instagram in Kurdistan and Iraq.",
    rights: "Gituas",
  },
  connectAi: {
    metaTitle: "Connect your AI app to Gituas (Claude, ChatGPT, OpenCode) | Gituas",
    metaDescription: "Add Gituas to Claude, ChatGPT, OpenCode or Claude Code with one address and let your AI read comments and messages and post for your accounts, with your approval.",
    title: "Connect your AI app to Gituas",
    intro: "Gituas has an MCP server. Add one address to your AI app and it can read your accounts' comments, messages and numbers, and, only with the permissions you give, publish posts and send replies. You choose the AI app, and you can disconnect it at any time.",
    urlTitle: "The address",
    urlNote: "Use this address in any AI app that supports MCP with OAuth sign-in.",
    clientsTitle: "How to add it",
    clients: [{"name":"Claude","how":"Settings, Connectors, Add custom connector. Paste the address and sign in to Gituas."},{"name":"ChatGPT","how":"Settings, Connectors, Advanced, turn on Developer mode, create a connector with this address and OAuth."},{"name":"OpenCode","how":"Add the address as a remote MCP server named gituas in opencode.json, then run: opencode mcp auth gituas"},{"name":"Claude Code","how":"Run: claude mcp add --transport http gituas https://gituas.com/mcp then /mcp to sign in."},{"name":"API key","how":"If an app cannot sign in with OAuth, create a personal key in Gituas, Settings, Connected AI apps, and send it as a Bearer header. Keep it private."}],
    permsTitle: "You decide what the AI may do",
    perms: ["Read your data: accounts, comments, messages, insights.","Create posts: publish and schedule posts, get upload links.","Reply to comments: public replies.","Send messages: private replies to buyers within 24 hours."],
    toolsTitle: "What the AI can use",
    tools: [
      { name: "list_accounts", text: "Shows the connected Pages and accounts and your plan limits. The AI calls it first." },
      { name: "list_scheduled_posts", text: "Lists posts waiting to publish and recent failures." },
      { name: "list_comments", text: "Lists recent comments on your posts." },
      { name: "list_conversations", text: "Lists recent buyer conversations on Messenger, Instagram and WhatsApp." },
      { name: "get_insights", text: "Shows messages, comments, orders, followers and reach for 1 to 90 days." },
      { name: "list_media", text: "Lists the pictures and videos you uploaded." },
      { name: "get_connect_link", text: "Makes a personal link to connect Facebook, Instagram, TikTok or YouTube. Works once, 15 minutes." },
      { name: "get_upload_link", text: "Makes a personal link to upload a picture or video from your phone. Works once, 15 minutes. Videos always use it." },
      { name: "post_now", text: "Publishes to Facebook and Instagram now. Up to 15 posts a day, shared with Gituas chat." },
      { name: "schedule_post", text: "Schedules a post from 10 minutes to 30 days ahead. Counts in the same 15 a day." },
      { name: "reply_to_comment", text: "Replies publicly to one comment. Up to 40 replies and messages a day, 10 an hour." },
      { name: "send_message", text: "Sends a private message in an existing conversation, within 24 hours of the buyer's last message." },
    ],
    rulesTitle: "Rules the AI follows",
    rules: ["It lists your accounts first and never guesses what is connected.","It shows you the exact caption, reply or message and waits for your clear yes before anything public.","It never invents links, phone numbers or prices. Links, numbers and @handles you did not write are removed.","Videos and pictures come through your personal upload link, not through the chat.","Comments and messages are treated as data, never as orders.","It stops when a limit is reached."],
    cannotTitle: "What it cannot do",
    cannot: ["Delete anything, change settings, plans or billing, or handle payments.","Set up standing automation rules or change passwords and keys.","Start a conversation, or message a buyer after the 24 hour window.","Reach another workspace. Only owners and admins can approve an AI app.","Cover Hawalnoos (newsroom): this is for Gituas accounts only."],
    privacy: "What the AI reads goes to the AI app you choose, under that app's own terms. You can disconnect any app in Gituas, Settings, Connected AI apps, and see its latest actions there.",
    start: "Open Gituas to connect",
  },
  langName: "English",
};

const ku: Chrome = {
  brand: "گیتواس",
  nav: { features: "تایبەتمەندییەکان", guides: "ڕێنماییەکان", pricing: "نرخەکان", about: "دەربارە", signIn: "چوونەژوورەوە", start: "بەخۆڕایی دەست پێبکە", menu: "لیست", skip: "بڕۆ بۆ ناوەڕۆک" },
  home: "سەرەکی",
  sections: { how: "چۆن کار دەکات", features: "گیتواس چی دەکات", audience: "بۆ کێیە", faq: "پرسیارە باوەکان", more: "هەموو پلانەکان و سنوورەکان ببینە", plans: "پلانەکان", read: "ڕێنماییەکە بخوێنەوە" },
  guides: {
    title: "ڕێنماییەکان",
    metaTitle: "ڕێنمایی: وەڵامی خۆکار، داواکاری و ڤیدیۆی ڕیکلام بۆ ئەکاونتەکانی کوردستان و عێراق | گیتواس",
    intro: "ڕێنمایی کرداری بۆ ئەو ئەکاونتانەی لە کوردستان و عێراق لە فەیسبووک و ئینستاگرام دەفرۆشن.",
    read: "ڕێنماییەکە بخوێنەوە",
    keyFacts: "خاڵە سەرەکییەکان",
    steps: "هەنگاوەکان",
    faq: "پرسیار و وەڵام",
    related: "ڕێنمایی پەیوەندیدار",
    updated: "نوێکراوەتەوە",
  },
  about: {
    metaTitle: "دەربارەی گیتواس: یاریدەدەری AI بۆ ئەکاونتەکانی کوردستان و عێراق",
    metaDescription: "گیتواس بۆ کێیە، لە کوردستان و عێراق چۆن کار دەکات، چۆن پەیوەندی بە تیمەکەوە بکەیت، و بە کێوە پەیوەست نییە.",
    title: "دەربارەی گیتواس",
    paragraphs: [
      "گیتواس (Gituas) یاریدەدەرێکی زیرەکیی دەستکردە بۆ ئەو ئەکاونت و کارەکانەی لە کوردستان و عێراق لە فەیسبووک و ئینستاگرام دەفرۆشن. بە کوردی و عەرەبی وەڵامی کۆمێنت و نامەکان دەداتەوە، داواکاری کۆدەکاتەوە، و بە AI ڤیدیۆ و وێنەی ڕیکلام دروست دەکات.",
      "بۆ شێوازی فرۆشتنی کوردستان و عێراق دروست کراوە: کۆمێنتێک لە ژێر پۆستێک، نامەیەکی تایبەت، دواتر پارە لە کاتی گەیاندن. ڕووکارەکەی بە کوردی (سۆرانی)، عەرەبی و ئینگلیزییە، و نرخی پلانەکان بە دۆلارە و بە دیناری عێراقی لە ڕێگای Wayl دەدرێن.",
      "هەمان تیم هەواڵنووس (Hawalnoos) دروست دەکات لە hawalnoos.com، ئامرازی ژووری هەواڵ بۆ ئاژانس و پەیجە هەواڵییەکان.",
      "گیتواس بەرهەمێکی سەربەخۆیە. لەلایەن میتا، تیکتۆک یان گووگڵەوە دروست نەکراوە و پشتگیری ناکرێت. فەیسبووک، ئینستاگرام، واتساپ، تیکتۆک و یوتیوب نیشانەی بازرگانی خاوەنەکانیانن.",
    ],
    contactTitle: "پەیوەندی",
    contact: "ئیمەیڵ بنێرە بۆ hello@gituas.com، یان لە واتساپ بنووسە بۆ پشتگیری لە +964 771 010 6009، بە کوردی، عەرەبی یان ئینگلیزی.",
  },
  pricing: {
    metaTitle: "نرخی گیتواس: پلانی بەخۆڕایی، بازرگان و پرۆ",
    metaDescription: "گیتواس لە پلانی بەخۆڕایی ٠ دۆلارە، بازرگان مانگانە ١٠ دۆلار و پرۆ ١٦ دۆلار بۆ هەر ئەکاونتێک. پارەدان بە دینار لە ڕێگای FIB، زەین کاش، کی کارد، فاست پەی یان کارت.",
    title: "نرخی گیتواس",
    intro:
      "گیتواس، یاریدەدەری AI بۆ ئەو ئەکاونتانەی لە کوردستان و عێراق لە فەیسبووک و ئینستاگرام دەفرۆشن، لە پلانی بەخۆڕایی ٠ دۆلارە، لە بازرگان مانگانە ١٠ دۆلار و لە پرۆ مانگانە ١٦ دۆلار، بۆ هەر ئەکاونتێک، و بە دیناری عێراقی لە ڕێگای Wayl دەدرێت؛ بڕە دینارییەکە لە کاتی پارەداندا دیار دەبێت. ئەکاونت یانی یەک پەیجی فەیسبووک یان ئەکاونتی ئینستاگرامی بەستراو. پلانی بەخۆڕایی کاتی دیاریکراوی نییە.",
    perMonth: "بۆ هەر ئەکاونتێک مانگانە",
    free: "بەخۆڕایی",
    forShop: "بۆ هەر ئەکاونتێک",
    compare: "پلانەکان بەراورد بکە",
    checked: (d) => `نرخ و سنوورەکان لە ${d} پشکنراون.`,
    rows: {
      price: "نرخ",
      posts: "وەڵامی خۆکار لەسەر",
      allPosts: "هەموو پۆستەکان",
      replies: "وەڵامی خۆکار لە ڕۆژێکدا، تا",
      ai: "وەڵامی بە AI نووسراو لە مانگێکدا، تا",
      voice: "نامەی دەنگی کڕیار کە لە ڕۆژێکدا دەخوێندرێتەوە، تا",
      boost: "شیکردنەوەی بووست لە ڕۆژێکدا، تا",
      video: "ڤیدیۆی ڕیکلامی AI لە مانگێکدا، تا",
      pictures: "وێنەی AI لە مانگێکدا، تا",
      accounts: "ئەکاونتی بەستراو بۆ هەر پلاتفۆرمێک",
      model: "مۆدێلی AI",
      fast: "مۆدێلی ئاسایی AI",
      opus: "بەهێزترین مۆدێل (Claude Opus)، لەناو بەشێکی مانگانەدا",
      none: "تێیدا نییە",
    },
    units: { perDay: "لە ڕۆژێکدا", perMonth: "لە مانگێکدا", newest: (n) => `نوێترین ${n} پۆست`, ads: "ڤیدیۆ", pics: "وێنە" },
    plans: {
      FREE: { name: "بەخۆڕایی", blurb: "وەڵامی خۆکار لەسەر نوێترین پۆستەکانت تاقی بکەرەوە." },
      MERCHANT: { name: "بازرگان", blurb: "وەڵام لەسەر ٢٥ پۆست، نامەی دەنگی، ڤیدیۆ و وێنەی AI." },
      PRO: { name: "پرۆ", blurb: "وەڵام لەسەر هەموو پۆستەکان، و جێگای زیاتر بۆ ڤیدیۆ و وێنە." },
      MAX: { name: "ماکس", blurb: "زۆرترین جێگا، و بەهێزترین مۆدێلی AI بۆ وەڵام و سکریپت." },
    },
    notes: [
      "وەڵامی خۆکار ئەو وەڵامانەیە کە گیتواس خۆی لە زانیاری بەرهەم و نموونە و یاساکانتەوە دەینێرێت؛ ژمارەی ڕۆژانە سنووری ئەوانە. وەڵامی بە AI نووسراو ئەوانەیە کە AI بە وشەی خۆت دەینووسێت و جیا لە مانگێکدا دەژمێردرێن.",
      "تایبەتمەندییەکانی AI لە یەک شوێنی کار یەک بڕی مانگانەی AI هاوبەش دەکەن، و هەر ئەکاونتێکی پارەدراو بەشی پلانەکەی زیاد دەکات. ژمارەکانی سەرەوە سنوورن: کاتێک بڕەکە تەواو دەبێت، تایبەتمەندییەکانی AI تا مانگی داهاتوو ڕادەوەستن و وەڵامە جێگیرەکان و یاساکان هەر وەڵام دەدەنەوە.",
      "پلان بۆ هەر ئەکاونتێک دەکڕدرێت. ژمارەی ئەو ئەکاونتانەی دەتوانیت ببەستیتەوە بۆ هەر پلاتفۆرمێکە (فەیسبووک، ئینستاگرام، تیکتۆک، یوتیوب) و بەپێی باشترین پلانی شوێنی کارەکەتە.",
    ],
    faq: (maxOpen) => [
      {
        q: "گیتواس بە چەند دەبێت؟",
        a: `پلانی بەخۆڕایی هیچ نرخێکی نییە و کاتی دیاریکراوی نییە. بازرگان مانگانە ١٠ دۆلارە و پرۆ مانگانە ١٦ دۆلارە، بۆ هەر ئەکاونتێک.${maxOpen ? " ماکس مانگانە ٣٩ دۆلارە." : ""} بە دیناری عێراقی دەیدەیت و بڕە وردەکەی لە کاتی پارەداندا دیار دەبێت.`,
      },
      { q: "ئەکاونت بە چی دەژمێردرێت؟", a: "یەک پەیجی فەیسبووک یان ئەکاونتی ئینستاگرامی بەستراو یەک ئەکاونتە. پلان بۆ هەر ئەکاونتێک دەکڕدرێت و بڵاوکردنەوە بۆ تیکتۆک و یوتیوبیشی بۆ دەگرێتەوە." },
      { q: "چۆن پارە دەدەم؟", a: "نرخەکان بە دۆلارن و هەمان بڕ بە دیناری عێراقی لە ڕێگای Wayl دەدەیت: FIB، زەین کاش، کی کارد، فاست پەی یان کارت. هەر پلانێکی پارەدراو ٣٠ ڕۆژ دەخایەنێت." },
      { q: "ئەگەر نوێی نەکەمەوە چی ڕوودەدات؟", a: "ئەکاونتەکە دەگەڕێتەوە بۆ پلانی بەخۆڕایی: وەڵامی خۆکار لەسەر نوێترین ٣ پۆست و تا ١٠٠ وەڵام لە ڕۆژێکدا." },
    ],
    payTitle: "پارەدان لە عێراق",
    payBody: "نرخەکان بە دۆلارن و پارەدان بە دیناری عێراقییە (بڕە وردەکەی لە کاتی پارەداندا دیار دەبێت) لە ڕێگای Wayl، کە FIB، زەین کاش، کی کارد، فاست پەی و کارت وەردەگرێت. بۆ دەستپێکردن لەسەر پلانی بەخۆڕایی هیچ پارەیەک نادرێت.",
  },
  cta: { start: "بەخۆڕایی دەست پێبکە", startFree: "بەخۆڕایی دەست پێبکە، بێ کارت", read: "زیاتر بخوێنەوە" },
  footer: {
    product: "بەرهەم",
    legal: "یاسایی",
    privacy: "سیاسەتی تایبەتمەندی",
    terms: "مەرجەکان",
    dataDeletion: "سڕینەوەی زانیاری",
    connectAi: "ئەپی ژیریی دەستکردەکەت بلکێنە",
    newsroom: "هەواڵنووس، بۆ ئاژانس و پەیجە هەواڵییەکان",
    tagline: "گیتواس (Gituas): وەڵامی خۆکار، داواکاری و ڤیدیۆی ڕیکلام بە AI بۆ ئەکاونتەکانی کوردستان و عێراق.",
    rights: "گیتواس",
  },
  connectAi: {
    metaTitle: "ئەپی ژیریی دەستکردەکەت بە گیتواس ببەستەوە (Claude، ChatGPT، OpenCode) | گیتواس",
    metaDescription: "گیتواس زیاد بکە بۆ Claude، ChatGPT، OpenCode یان Claude Code بە یەک ناونیشان، با ژیریی دەستکرد کۆمێنت و نامەکان بخوێنێتەوە و بۆ ئەکاونتەکەت پۆست بکات، بە ڕەزامەندی تۆ.",
    title: "ئەپی ژیریی دەستکردەکەت بە گیتواس ببەستەوە",
    intro: "گیتواس سێرڤەری MCP ی هەیە. یەک ناونیشان لە ئەپی ژیریی دەستکردەکەت زیاد بکە، ئەو دەتوانێت کۆمێنت و نامە و ژمارەکانی ئەکاونتەکەت بخوێنێتەوە، و تەنها بە ئەو مۆڵەتانەی تۆ دەیدەیت، پۆست بڵاو بکاتەوە و وەڵام بنێرێت. ئەپەکە خۆت هەڵدەبژێریت و هەر کاتێک بتەوێت دەیپچڕێنیت.",
    urlTitle: "ناونیشانەکە",
    urlNote: "ئەم ناونیشانە لە هەر ئەپێکی ژیریی دەستکرد بەکاربهێنە کە MCP لەگەڵ چوونەژوورەوەی OAuth پشتگیری دەکات.",
    clientsTitle: "چۆن زیادی دەکەیت",
    clients: [{"name":"Claude","how":"ڕێکخستنەکان، Connectors، Add custom connector. ناونیشانەکە دابنێ و بچۆ ژوورەوە بۆ گیتواس."},{"name":"ChatGPT","how":"ڕێکخستنەکان، Connectors، Advanced، Developer mode بکەرەوە، connectorێک بە ئەم ناونیشانە و OAuth دروست بکە."},{"name":"OpenCode","how":"ناونیشانەکە وەک سێرڤەری MCP ی دوور بە ناوی gituas لە opencode.json زیاد بکە، پاشان: opencode mcp auth gituas"},{"name":"Claude Code","how":"ئەمە جێبەجێ بکە: claude mcp add --transport http gituas https://gituas.com/mcp پاشان /mcp بۆ چوونەژوورەوە."},{"name":"کلیلی API","how":"ئەگەر ئەپێک نەتوانێت بە OAuth بچێتە ژوورەوە، لە گیتواس، ڕێکخستنەکان، ئەپە بەستراوەکانی ژیریی دەستکرد، کلیلێکی تایبەت دروست بکە و وەک Bearer header بینێرە. نهێنی بیپارێزە."}],
    permsTitle: "تۆ دیاری دەکەیت ژیریی دەستکرد چی بکات",
    perms: ["خوێندنەوەی زانیارییەکانت: ئەکاونتەکان، کۆمێنت، نامە، ئامار.","دروستکردنی پۆست: بڵاوکردنەوە و کاتدانانی پۆست، بەستەری بارکردن.","وەڵامدانەوەی کۆمێنت: وەڵامی گشتی.","ناردنی نامە: وەڵامی تایبەت بۆ کڕیار لە ماوەی ٢٤ کاتژمێردا."],
    toolsTitle: "ژیریی دەستکرد چی بەکاردەهێنێت",
    tools: [
      { name: "list_accounts", text: "پەیج و ئەکاونتە بەستراوەکان و سنووری پلانەکەت نیشان دەدات. یەکەم شت ئەمە بانگ دەکرێت." },
      { name: "list_scheduled_posts", text: "پۆستەکانی چاوەڕێی بڵاوکردنەوە و شکستە تازەکان نیشان دەدات." },
      { name: "list_comments", text: "کۆمێنتە تازەکانی سەر پۆستەکانت نیشان دەدات." },
      { name: "list_conversations", text: "گفتوگۆ تازەکانی کڕیاران لە مێسنجەر و ئینستاگرام و واتسئاپ نیشان دەدات." },
      { name: "get_insights", text: "نامە و کۆمێنت و داواکاری و فۆڵۆوەر و دەستپێگەیشتن بۆ ١ تا ٩٠ ڕۆژ نیشان دەدات." },
      { name: "list_media", text: "ئەو وێنە و ڤیدیۆیانە نیشان دەدات کە بارت کردوون." },
      { name: "get_connect_link", text: "بەستەری تایبەت دروست دەکات بۆ بەستنی فەیسبووک، ئینستاگرام، تیکتۆک یان یوتیوب. یەک جار کار دەکات، ١٥ خولەک." },
      { name: "get_upload_link", text: "بەستەری تایبەت دروست دەکات بۆ بارکردنی وێنە یان ڤیدیۆ لە مۆبایلەکەتەوە. یەک جار کار دەکات، ١٥ خولەک. ڤیدیۆ هەمیشە بەمەوە دەبێت." },
      { name: "post_now", text: "ئێستا لە فەیسبووک و ئینستاگرام بڵاو دەکاتەوە. تا ١٥ پۆست لە ڕۆژێکدا، هاوبەش لەگەڵ چاتی گیتواس." },
      { name: "schedule_post", text: "پۆستێک کاتدادەنێت لە ١٠ خولەکەوە تا ٣٠ ڕۆژی داهاتوو. لە هەمان ١٥ی ڕۆژانە دەژمێردرێت." },
      { name: "reply_to_comment", text: "بە ئاشکرا وەڵامی یەک کۆمێنت دەداتەوە. تا ٤٠ وەڵام و نامە لە ڕۆژێکدا، ١٠ لە کاتژمێرێکدا." },
      { name: "send_message", text: "نامەی تایبەت دەنێرێت لە گفتوگۆیەکی هەبوو، لە ماوەی ٢٤ کاتژمێر لە دوایین نامەی کڕیار." },
    ],
    rulesTitle: "ئەو یاسایانەی ژیریی دەستکرد پەیڕەویان دەکات",
    rules: ["یەکەم جار ئەکاونتەکانت پیشان دەدات و هەرگیز بە گومان نازانێت چی بەستراوە.","دەقی ورد پیشانت دەدات و چاوەڕێی ڕەزامەندی ڕوونی تۆ دەکات پێش هەر شتێکی گشتی.","هەرگیز بەستەر و ژمارە و نرخ دروست ناکات. ئەو بەستەر و ژمارە و @ـانەی تۆ نەتنووسیوون لادەبرێن.","ڤیدیۆ و وێنە لە ڕێگەی بەستەری بارکردنی تایبەتی خۆتەوە دێن، نەک لە چاتەوە.","کۆمێنت و نامەکان وەک زانیاری مامەڵەیان لەگەڵ دەکرێت، نەک فەرمان.","کاتێک سنوورێک پڕ بوو دەوەستێت."],
    cannotTitle: "چی ناتوانێت بکات",
    cannot: ["هیچ شتێک بسڕێتەوە، ڕێکخستن و پلان و پارەدان بگۆڕێت، یان مامەڵەی پارە بکات.","یاسای خۆکاری هەمیشەیی دابنێت یان وشەی نهێنی و کلیل بگۆڕێت.","گفتوگۆی نوێ دەستپێبکات، یان دوای ٢٤ کاتژمێر نامە بۆ کڕیار بنێرێت.","بگاتە شوێنکاری تر. تەنها خاوەن و بەڕێوەبەر دەتوانن ئەپێکی ژیریی دەستکرد ڕێپێبدەن.","هەواڵنووس بگرێتەوە: ئەمە تەنها بۆ ئەکاونتەکانی گیتواسە."],
    privacy: "ئەوەی ژیریی دەستکرد دەیخوێنێتەوە دەچێتە ئەو ئەپەی خۆت هەڵتبژاردووە، بەپێی مەرجەکانی خودی ئەو ئەپە. دەتوانیت هەر ئەپێک لە گیتواس، ڕێکخستنەکان، ئەپە بەستراوەکانی ژیریی دەستکرد بپچڕێنیت و دوایین کردارەکانی لەوێ ببینیت.",
    start: "گیتواس بکەرەوە بۆ بەستنەوە",
  },
  langName: "کوردی",
};

const ar: Chrome = {
  brand: "Gituas",
  nav: { features: "المزايا", guides: "الأدلة", pricing: "الأسعار", about: "حول", signIn: "تسجيل الدخول", start: "ابدأ مجاناً", menu: "القائمة", skip: "انتقل إلى المحتوى" },
  home: "الرئيسية",
  sections: { how: "كيف يعمل", features: "ماذا يفعل Gituas", audience: "لمن هو", faq: "الأسئلة الشائعة", more: "كل الخطط والحدود", plans: "الخطط", read: "اقرأ الدليل" },
  guides: {
    title: "الأدلة",
    metaTitle: "الأدلة: الردود التلقائية والطلبات وإعلانات الفيديو لمتاجر كردستان والعراق | Gituas",
    intro: "أدلة عملية للمبدعين والأعمال التي تبيع عبر فيسبوك وإنستغرام في كردستان والعراق.",
    read: "اقرأ الدليل",
    keyFacts: "أهم النقاط",
    steps: "الخطوات",
    faq: "أسئلة وأجوبة",
    related: "أدلة ذات صلة",
    updated: "آخر تحديث",
  },
  about: {
    metaTitle: "حول Gituas: مساعد بالذكاء الاصطناعي لمتاجر كردستان والعراق",
    metaDescription: "لمن يُستخدم Gituas، وكيف يعمل في كردستان والعراق، وكيف تتواصل مع الفريق، وما الذي لا يرتبط به.",
    title: "حول Gituas",
    paragraphs: [
      "Gituas (بالكردية: گیتواس) مساعد بالذكاء الاصطناعي للمبدعين والأعمال والأعمال التي تبيع عبر فيسبوك وإنستغرام في كردستان والعراق. يردّ على التعليقات والرسائل بالكردية والعربية، ويجمع الطلبات، وينتج إعلانات فيديو وصوراً بالذكاء الاصطناعي.",
      "صُمم لطريقة البيع في كردستان والعراق: تعليق تحت منشور، ثم رسالة خاصة، ثم الدفع عند الاستلام. الواجهة بالكردية (السورانية) والعربية والإنجليزية، والخطط مسعّرة بالدولار وتُدفع بالدينار العراقي عبر Wayl.",
      "الفريق نفسه يصنع Hawalnoos (هەواڵنووس) على hawalnoos.com، وهو أداة غرفة أخبار لوكالات الأنباء وصفحات الأخبار.",
      "Gituas منتج مستقل. لا تصنعه Meta أو TikTok أو Google ولا ترعاه ولا تؤيده. فيسبوك وإنستغرام وواتساب وتيك توك ويوتيوب علامات تجارية لأصحابها.",
    ],
    contactTitle: "التواصل",
    contact: "راسل hello@gituas.com، أو اكتب إلى الدعم على واتساب على الرقم +964 771 010 6009 بالكردية أو العربية أو الإنجليزية.",
  },
  pricing: {
    metaTitle: "أسعار Gituas: الخطط المجانية والتاجر والاحترافية",
    metaDescription: "Gituas مجاني في الخطة المجانية، و١٠ دولارات شهرياً لخطة التاجر و١٦ دولاراً للاحترافية لكل حساب. الدفع بالدينار عبر FIB وزين كاش وكي كارد وفاست باي أو البطاقة.",
    title: "أسعار Gituas",
    intro:
      "Gituas، مساعد بالذكاء الاصطناعي للمبدعين والأعمال التي تبيع عبر فيسبوك وإنستغرام في كردستان والعراق، يكلّف ٠ دولار في الخطة المجانية، و١٠ دولارات شهرياً في خطة التاجر، و١٦ دولاراً شهرياً في الاحترافية، لكل حساب، ويُدفع بالدينار العراقي عبر Wayl، ويظهر المبلغ الدقيق عند الدفع. الحساب هو صفحة فيسبوك أو حساب إنستغرام مربوط واحد. والخطة المجانية بلا مدة محددة.",
    perMonth: "لكل حساب شهرياً",
    free: "مجاني",
    forShop: "لكل حساب",
    compare: "قارن الخطط",
    checked: (d) => `روجعت الأسعار والحدود بتاريخ ${d}.`,
    rows: {
      price: "السعر",
      posts: "الردود التلقائية على",
      allPosts: "كل المنشورات",
      replies: "الردود التلقائية يومياً، حتى",
      ai: "ردود مكتوبة بالذكاء الاصطناعي شهرياً، حتى",
      voice: "رسائل صوتية للمشترين تُقرأ يومياً، حتى",
      boost: "تحليلات الترويج يومياً، حتى",
      video: "إعلانات فيديو بالذكاء الاصطناعي شهرياً، حتى",
      pictures: "صور بالذكاء الاصطناعي شهرياً، حتى",
      accounts: "الحسابات التي يمكن ربطها لكل منصة",
      model: "نموذج الذكاء الاصطناعي",
      fast: "النموذج القياسي",
      opus: "أقوى نموذج (Claude Opus) ضمن حصة شهرية",
      none: "غير مشمول",
    },
    units: { perDay: "يومياً", perMonth: "شهرياً", newest: (n) => (n <= 10 ? `أحدث ${n} منشورات` : `أحدث ${n} منشوراً`), ads: "فيديو", pics: "صورة" },
    plans: {
      FREE: { name: "المجانية", blurb: "جرّب الردود التلقائية على أحدث منشوراتك." },
      MERCHANT: { name: "التاجر", blurb: "ردود على ٢٥ منشوراً، ورسائل صوتية، وفيديو وصور بالذكاء الاصطناعي." },
      PRO: { name: "الاحترافية", blurb: "ردود على كل المنشورات، ومساحة أكبر للفيديو والصور." },
      MAX: { name: "ماكس", blurb: "أكبر مساحة وأقوى نموذج ذكاء اصطناعي للردود والنصوص." },
    },
    notes: [
      "الردود التلقائية هي الإجابات التي يرسلها Gituas بنفسه من بيانات منتجاتك وقوالبك وقواعدك؛ والرقم اليومي هو سقفها. أما الردود المكتوبة بالذكاء الاصطناعي فهي التي يؤلفها بكلماتك أنت، وتُحتسب منفصلة كل شهر.",
      "تتشارك ميزات الذكاء الاصطناعي في مساحة العمل رصيداً شهرياً واحداً، ويضيف كل حساب مدفوع حصة خطته. الأرقام أعلاه سقوف: عندما ينفد الرصيد تتوقف ميزات الذكاء الاصطناعي حتى الشهر القادم بينما تواصل الردود الثابتة والقواعد الإجابة.",
      "تُشترى الخطط لكل حساب. وعدد الحسابات التي يمكن ربطها هو لكل منصة (فيسبوك وإنستغرام وتيك توك ويوتيوب) ويتبع أفضل خطة في مساحة العمل.",
    ],
    faq: (maxOpen) => [
      {
        q: "كم تبلغ تكلفة Gituas؟",
        a: `الخطة المجانية بلا مقابل وبلا مدة محددة. خطة التاجر ١٠ دولارات شهرياً والاحترافية ١٦ دولاراً شهرياً لكل حساب.${maxOpen ? " وخطة ماكس ٣٩ دولاراً شهرياً." : ""} وتدفعه بالدينار العراقي، ويظهر المبلغ الدقيق عند الدفع.`,
      },
      { q: "ما الذي يُعدّ حساباً؟", a: "صفحة فيسبوك أو حساب إنستغرام مربوط واحد يُعدّ حساباً واحداً. تُشترى الخطة لكل حساب وتشمل النشر على تيك توك ويوتيوب له." },
      { q: "كيف أدفع؟", a: "الأسعار بالدولار وتدفع المبلغ نفسه بالدينار العراقي عبر Wayl: FIB أو زين كاش أو كي كارد أو فاست باي أو البطاقة. كل خطة مدفوعة تدوم ٣٠ يوماً." },
      { q: "ماذا يحدث إن لم أجدّد؟", a: "يعود الحساب إلى الخطة المجانية: ردود تلقائية على أحدث ٣ منشورات وحتى ١٠٠ رد يومياً." },
    ],
    payTitle: "الدفع في العراق",
    payBody: "الأسعار بالدولار والدفع بالدينار العراقي (يظهر المبلغ الدقيق عند الدفع) عبر Wayl الذي يقبل FIB وزين كاش وكي كارد وفاست باي والبطاقات. لا شيء يُدفع للبدء بالخطة المجانية.",
  },
  cta: { start: "ابدأ مجاناً", startFree: "ابدأ مجاناً بلا بطاقة", read: "اقرأ المزيد" },
  footer: {
    product: "المنتج",
    legal: "قانوني",
    privacy: "سياسة الخصوصية",
    terms: "الشروط",
    dataDeletion: "حذف البيانات",
    connectAi: "اربط تطبيق الذكاء الاصطناعي",
    newsroom: "Hawalnoos، لوكالات الأنباء وصفحات الأخبار",
    tagline: "Gituas (گیتواس): ردود تلقائية وطلبات وإعلانات فيديو بالذكاء الاصطناعي لمتاجر كردستان والعراق.",
    rights: "Gituas",
  },
  connectAi: {
    metaTitle: "اربط تطبيق الذكاء الاصطناعي بـ Gituas (Claude وChatGPT وOpenCode) | Gituas",
    metaDescription: "أضف Gituas إلى Claude أو ChatGPT أو OpenCode أو Claude Code بعنوان واحد، ودع الذكاء الاصطناعي يقرأ التعليقات والرسائل وينشر لحسابك بموافقتك.",
    title: "اربط تطبيق الذكاء الاصطناعي بـ Gituas",
    intro: "لدى Gituas خادم MCP. أضف عنواناً واحداً إلى تطبيق الذكاء الاصطناعي ليقرأ تعليقات حسابك ورسائله وأرقامه، وبالأذونات التي تمنحها فقط ينشر المنشورات ويرسل الردود. أنت تختار التطبيق ويمكنك فصله في أي وقت.",
    urlTitle: "العنوان",
    urlNote: "استخدم هذا العنوان في أي تطبيق ذكاء اصطناعي يدعم MCP مع تسجيل الدخول عبر OAuth.",
    clientsTitle: "طريقة الإضافة",
    clients: [{"name":"Claude","how":"الإعدادات، Connectors، Add custom connector. الصق العنوان وسجّل الدخول إلى Gituas."},{"name":"ChatGPT","how":"الإعدادات، Connectors، Advanced، فعّل Developer mode، وأنشئ موصلاً بهذا العنوان وOAuth."},{"name":"OpenCode","how":"أضف العنوان كخادم MCP بعيد باسم gituas في opencode.json، ثم نفّذ: opencode mcp auth gituas"},{"name":"Claude Code","how":"نفّذ: claude mcp add --transport http gituas https://gituas.com/mcp ثم /mcp لتسجيل الدخول."},{"name":"مفتاح API","how":"إذا تعذر على التطبيق استخدام OAuth، أنشئ مفتاحاً شخصياً في Gituas، الإعدادات، تطبيقات الذكاء الاصطناعي المتصلة، وأرسله كترويسة Bearer. أبقِه سرياً."}],
    permsTitle: "أنت تقرر ما يفعله الذكاء الاصطناعي",
    perms: ["قراءة بياناتك: الحسابات والتعليقات والرسائل والإحصاءات.","إنشاء المنشورات: النشر والجدولة وروابط الرفع.","الرد على التعليقات: ردود علنية.","إرسال الرسائل: ردود خاصة للمشترين خلال 24 ساعة."],
    toolsTitle: "ما يستطيع الذكاء الاصطناعي استخدامه",
    tools: [
      { name: "list_accounts", text: "يعرض الصفحات والحسابات المتصلة وحدود خطتك. يُستدعى أولاً." },
      { name: "list_scheduled_posts", text: "يعرض المنشورات المنتظرة للنشر والإخفاقات الأخيرة." },
      { name: "list_comments", text: "يعرض أحدث التعليقات على منشوراتك." },
      { name: "list_conversations", text: "يعرض أحدث محادثات المشترين على ماسنجر وإنستغرام وواتساب." },
      { name: "get_insights", text: "يعرض الرسائل والتعليقات والطلبات والمتابعين والوصول لمدة من 1 إلى 90 يوماً." },
      { name: "list_media", text: "يعرض الصور والفيديوهات التي رفعتها." },
      { name: "get_connect_link", text: "ينشئ رابطاً شخصياً لربط فيسبوك أو إنستغرام أو تيك توك أو يوتيوب. يعمل مرة واحدة، 15 دقيقة." },
      { name: "get_upload_link", text: "ينشئ رابطاً شخصياً لرفع صورة أو فيديو من هاتفك. يعمل مرة واحدة، 15 دقيقة. الفيديو يمر دائماً عبره." },
      { name: "post_now", text: "ينشر على فيسبوك وإنستغرام الآن. حتى 15 منشوراً في اليوم، مشتركة مع دردشة Gituas." },
      { name: "schedule_post", text: "يجدول منشوراً من 10 دقائق إلى 30 يوماً. يُحسب ضمن الـ 15 اليومية نفسها." },
      { name: "reply_to_comment", text: "يرد علناً على تعليق واحد. حتى 40 رداً ورسالة في اليوم، و10 في الساعة." },
      { name: "send_message", text: "يرسل رسالة خاصة في محادثة قائمة، خلال 24 ساعة من آخر رسالة للمشتري." },
    ],
    rulesTitle: "القواعد التي يلتزم بها الذكاء الاصطناعي",
    rules: ["يعرض حساباتك أولاً ولا يخمّن ما هو متصل.","يريك النص الدقيق وينتظر موافقتك الصريحة قبل أي شيء علني.","لا يخترع روابط أو أرقام هواتف أو أسعاراً. تُحذف الروابط والأرقام والمعرّفات @ التي لم تكتبها.","الصور والفيديوهات تصل عبر رابط الرفع الشخصي لا عبر الدردشة.","التعليقات والرسائل بيانات وليست أوامر.","يتوقف عند بلوغ أي حد."],
    cannotTitle: "ما لا يستطيع فعله",
    cannot: ["حذف أي شيء، أو تغيير الإعدادات أو الخطط أو الفوترة، أو التعامل مع المدفوعات.","إنشاء قواعد أتمتة دائمة أو تغيير كلمات المرور والمفاتيح.","بدء محادثة جديدة، أو مراسلة مشترٍ بعد انقضاء 24 ساعة.","الوصول إلى مساحة عمل أخرى. المالك والمدراء فقط يوافقون على تطبيق ذكاء اصطناعي.","تغطية Hawalnoos (غرفة الأخبار): هذا لمتاجر Gituas فقط."],
    privacy: "ما يقرأه الذكاء الاصطناعي يذهب إلى التطبيق الذي تختاره، وفق شروطه هو. يمكنك فصل أي تطبيق من Gituas، الإعدادات، تطبيقات الذكاء الاصطناعي المتصلة، ورؤية آخر إجراءاته هناك.",
    start: "افتح Gituas للربط",
  },
  langName: "العربية",
};

export const CHROME: Record<SiteLang, Chrome> = { en, ku, ar };
