// The one list of what Gituas can get from a platform but does not have yet, with the words to say so in Kurdish, Arabic and English.
//
// Owner rule: when someone asks the AI (an MCP app such as Claude, ChatGPT, Codex or OpenCode, or the Gituas chat) for something that
// needs a platform permission we do not hold yet but can get, the answer is "coming soon" plus what works now. Never "not supported",
// never silence. Every status is computed from the environment (and, for Facebook Page statistics, the connected Page's own scopes),
// so an entry disappears by itself the day the permission is approved and its switch is set. Pure: no database, no network.

import { tiktokAdsConfigured } from "@/lib/ads/tiktok-config";
import type { Lang } from "@/lib/i18n/lang";

export const SOON_IDS = ["facebook_insights", "youtube_public", "tiktok_ads_create", "meta_ads", "tiktok_schedule", "tiktok_connect", "whatsapp_broadcast"] as const;
export type SoonId = (typeof SOON_IDS)[number];

type Env = Record<string, string | undefined>;

/** What the environment cannot tell: the workspace's own facts. All optional; left out means "not known", never "granted". */
export interface SoonFacts {
  /** At least one connected Facebook Page holds the read_insights scope. */
  facebookReadInsights?: boolean;
  /** This workspace may connect TikTok through the sandbox (its id is in TIKTOK_SANDBOX_TENANTS). */
  tiktokSandboxAllowed?: boolean;
  /** This workspace may create TikTok campaigns before everyone (its id is in TIKTOK_ADS_CREATE_TENANTS). */
  tiktokAdsCreateAllowed?: boolean;
}

export interface SoonText {
  /** The capability's short name. */
  name: string;
  /** One sentence that says it is coming soon (and why, when that helps). */
  soon: string;
  /** One sentence on what works today instead. */
  now: string;
}

/** The switch (an environment variable set to 1) that ends each "coming soon". Facebook statistics, TikTok campaigns and the TikTok connect have a second rule below. */
export const SOON_SWITCH: Record<SoonId, string> = {
  facebook_insights: "INSIGHTS_FOR_ALL",
  youtube_public: "YOUTUBE_PUBLIC",
  tiktok_ads_create: "TIKTOK_ADS_CREATE",
  meta_ads: "META_ADS_ADVANCED",
  tiktok_schedule: "TIKTOK_SCHEDULING",
  // Not a switch that ends it: TIKTOK_SANDBOX=1 is what starts it (see isSoon).
  tiktok_connect: "TIKTOK_SANDBOX",
  // Marketing messages to a list of opted-in customers: not built yet. The switch ends the notice the day it is offered.
  whatsapp_broadcast: "WHATSAPP_BROADCAST",
};

const on = (env: Env, key: string): boolean => env[key]?.trim() === "1";

/** The workspace ids in TIKTOK_SANDBOX_TENANTS (comma separated): the ones allowed to connect TikTok while the sandbox is on. */
export function sandboxTenants(env: Env = process.env): string[] {
  return (env.TIKTOK_SANDBOX_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** True while this capability is still waiting for a permission. Computed fresh from the environment and the facts on every call. */
export function isSoon(id: SoonId, env: Env = process.env, facts: SoonFacts = {}): boolean {
  switch (id) {
    case "facebook_insights":
      return !on(env, "INSIGHTS_FOR_ALL") && !facts.facebookReadInsights;
    case "tiktok_ads_create":
      // On for everyone with TIKTOK_ADS_CREATE=1 once the Ads app is set up (the same rule as tiktokAdsCreateAllowed); a workspace on
      // TIKTOK_ADS_CREATE_TENANTS has it already.
      return !((on(env, "TIKTOK_ADS_CREATE") && tiktokAdsConfigured(env)) || facts.tiktokAdsCreateAllowed);
    case "tiktok_connect":
      // Only while the sandbox app takes new connections; a workspace on the sandbox list can still connect.
      return on(env, "TIKTOK_SANDBOX") && !facts.tiktokSandboxAllowed;
    default:
      return !on(env, SOON_SWITCH[id]);
  }
}

/** The ids still waiting, in the list's order. */
export function activeSoon(env: Env = process.env, facts: SoonFacts = {}): SoonId[] {
  return SOON_IDS.filter((id) => isSoon(id, env, facts));
}

export const SOON_TEXT: Record<SoonId, Record<Lang, SoonText>> = {
  facebook_insights: {
    en: {
      name: "Facebook Page statistics",
      soon: "Facebook Page statistics are coming soon to Gituas.",
      now: "For now Gituas shows messages, comments, orders, and followers and reach from Instagram and YouTube.",
    },
    ar: {
      name: "إحصاءات صفحة فيسبوك",
      soon: "إحصاءات صفحة فيسبوك ستتوفر قريباً في Gituas.",
      now: "حالياً يعرض Gituas الرسائل والتعليقات والطلبات وعدد المتابعين والوصول في إنستغرام ويوتيوب.",
    },
    ckb: {
      name: "ئامارەکانی پەیجی فەیسبووک",
      soon: "ئامارەکانی پەیجی فەیسبووک بەم زووانە لە Gituas بەردەست دەبن.",
      now: "لە ئێستادا Gituas نامە و کۆمێنت و داواکارییەکان و ژمارەی شوێنکەوتووان و گەیشتنی ئینستاگرام و یوتیوب پیشان دەدات.",
    },
  },
  youtube_public: {
    en: {
      name: "Public YouTube uploads",
      soon: "Public YouTube uploads are coming soon to Gituas: until Google finishes its review, videos uploaded through Gituas stay private on YouTube.",
      now: "For now Gituas still uploads the video to the channel, and the owner can make it public in YouTube Studio.",
    },
    ar: {
      name: "الرفع العام إلى يوتيوب",
      soon: "الرفع العام إلى يوتيوب سيتوفر قريباً في Gituas: إلى أن تنهي Google مراجعتها تبقى الفيديوهات المرفوعة عبر Gituas خاصة على يوتيوب.",
      now: "حالياً يرفع Gituas الفيديو إلى القناة ويستطيع المالك جعله عاماً من YouTube Studio.",
    },
    ckb: {
      name: "بارکردنی گشتی بۆ یوتیوب",
      soon: "بارکردنی ڤیدیۆی گشتی بۆ یوتیوب بەم زووانە لە Gituas بەردەست دەبێت: هەتا گووگڵ پێداچوونەوەکەی تەواو دەکات، ئەو ڤیدیۆیانەی لە ڕێگەی Gituas بار دەکرێن لە یوتیوب تایبەت دەمێننەوە.",
      now: "لە ئێستادا Gituas ڤیدیۆکە بۆ کەناڵەکە بار دەکات و خاوەنەکەی دەتوانێت لە YouTube Studio بیکات بە گشتی.",
    },
  },
  tiktok_ads_create: {
    en: {
      name: "Creating TikTok ad campaigns",
      soon: "Creating TikTok ad campaigns directly from Gituas is coming soon.",
      now: "For now Gituas writes the full boost plan for a TikTok post (goal, audience, budget, ad text) and the owner enters it in TikTok Ads Manager.",
    },
    ar: {
      name: "إنشاء حملات إعلانية على تيك توك",
      soon: "إنشاء حملات إعلانية على تيك توك مباشرة من Gituas سيتوفر قريباً.",
      now: "حالياً يكتب Gituas خطة الترويج كاملة لمنشور تيك توك (الهدف والجمهور والميزانية ونص الإعلان) ويُدخلها المالك في TikTok Ads Manager.",
    },
    ckb: {
      name: "دروستکردنی کەمپەینی ڕیکلامی تیکتۆک",
      soon: "دروستکردنی کەمپەینی ڕیکلامی تیکتۆک ڕاستەوخۆ لە Gituas بەم زووانە بەردەست دەبێت.",
      now: "لە ئێستادا Gituas پلانی تەواوی بووست بۆ پۆستێکی تیکتۆک دەنووسێت (ئامانج، ئامانجگرتن، بودجە و دەقی ڕیکلام) و خاوەنەکەی لە TikTok Ads Manager دایدەنێت.",
    },
  },
  meta_ads: {
    en: {
      name: "Facebook and Instagram paid ads",
      soon: "Paid Facebook and Instagram ads on the owner's own ad account are coming soon to Gituas.",
      now: "For now Gituas advises who to target, the budget and the text, and the owner starts the ad with Meta's own Boost button or Ads Manager.",
    },
    ar: {
      name: "الإعلانات المدفوعة على فيسبوك وإنستغرام",
      soon: "الإعلانات المدفوعة على فيسبوك وإنستغرام عبر الحساب الإعلاني للمالك ستتوفر قريباً في Gituas.",
      now: "حالياً يقترح Gituas الجمهور والميزانية والنص، ويبدأ المالك الإعلان بنفسه عبر زر Boost من Meta أو Ads Manager.",
    },
    ckb: {
      name: "ڕیکلامی پارەدار لە فەیسبووک و ئینستاگرام",
      soon: "ڕیکلامی پارەدار لە فەیسبووک و ئینستاگرام بەسەر هەژماری ڕیکلامی خۆی خاوەنەکەوە بەم زووانە لە Gituas بەردەست دەبێت.",
      now: "لە ئێستادا Gituas ڕاوێژ دەدات (کێ ئامانج بگیرێت، بودجە و دەق) و خاوەنەکەی ڕیکلامەکە بە دوگمەی Boost ی Meta خۆی یان Ads Manager دەست پێدەکات.",
    },
  },
  tiktok_schedule: {
    en: {
      name: "Scheduling TikTok posts",
      soon: "Scheduling a TikTok post is coming soon to Gituas.",
      now: "For now Gituas prepares the TikTok post and gives a personal link, and the owner presses Post on it at the time they want. Facebook and Instagram posts can be scheduled.",
    },
    ar: {
      name: "جدولة منشورات تيك توك",
      soon: "جدولة منشور تيك توك ستتوفر قريباً في Gituas.",
      now: "حالياً يجهّز Gituas منشور تيك توك ويعطي رابطاً شخصياً، ويضغط المالك Post بنفسه في الوقت الذي يريده. منشورات فيسبوك وإنستغرام يمكن جدولتها.",
    },
    ckb: {
      name: "خشتەکردنی پۆستی تیکتۆک",
      soon: "خشتەکردنی پۆستی تیکتۆک بەم زووانە لە Gituas بەردەست دەبێت.",
      now: "لە ئێستادا Gituas پۆستی تیکتۆکەکە ئامادە دەکات و بەستەرێکی تایبەت دەدات، و خاوەنەکەی لەو کاتەی دەیەوێت خۆی Post دادەگرێت. پۆستی فەیسبووک و ئینستاگرام دەکرێت خشتە بکرێن.",
    },
  },
  tiktok_connect: {
    en: {
      name: "Connecting a new TikTok account",
      soon: "Connecting a new TikTok account is coming soon to Gituas: TikTok is still reviewing Gituas' login.",
      now: "TikTok accounts that are already connected keep working, and Facebook, Instagram and YouTube can be connected now.",
    },
    ar: {
      name: "ربط حساب تيك توك جديد",
      soon: "ربط حساب تيك توك جديد سيتوفر قريباً في Gituas: ما زالت تيك توك تراجع تسجيل الدخول الخاص بـ Gituas.",
      now: "الحسابات المربوطة سابقاً على تيك توك تعمل، ويمكن الآن ربط فيسبوك وإنستغرام ويوتيوب.",
    },
    ckb: {
      name: "بەستنەوەی هەژماری نوێی تیکتۆک",
      soon: "بەستنەوەی هەژمارێکی نوێی تیکتۆک بەم زووانە لە Gituas بەردەست دەبێت: تیکتۆک هێشتا پێداچوونەوە بۆ چوونەژوورەوەی Gituas دەکات.",
      now: "ئەو هەژمارە تیکتۆکانەی پێشتر بەستراون کار دەکەن، و فەیسبووک و ئینستاگرام و یوتیوب ئێستا دەتوانرێت ببەسترێنەوە.",
    },
  },
  whatsapp_broadcast: {
    en: {
      name: "WhatsApp marketing broadcasts",
      soon: "Sending a WhatsApp marketing message to a list of customers is coming soon to Gituas.",
      now: "For now a message or an approved template goes to one customer at a time, only to people who wrote to the shop first and never after STOP.",
    },
    ar: {
      name: "الرسائل التسويقية الجماعية في واتساب",
      soon: "إرسال رسالة تسويقية في واتساب إلى قائمة من العملاء سيتوفر قريباً في Gituas.",
      now: "حالياً تُرسل الرسالة أو القالب المعتمد إلى عميل واحد في كل مرة، ولمن راسل المتجر أولاً فقط، وبعد كلمة STOP لا يُرسل شيء.",
    },
    ckb: {
      name: "ناردنی نامەی بازاڕگەری بە کۆمەڵ لە واتسئەپ",
      soon: "ناردنی نامەی بازاڕگەری واتسئەپ بۆ لیستی کڕیاران بەم زووانە لە Gituas بەردەست دەبێت.",
      now: "لە ئێستادا نامەکە یان تێمپلەیتی پەسەندکراو بۆ یەک کڕیار دەنێردرێت جارێک، تەنها بۆ ئەوانەی سەرەتا نامەیان بۆ دوکان نووسیوە، و دوای STOP هیچ نانێردرێت.",
    },
  },
};

/** "<capability> is coming soon to Gituas. <what works now>" in the asked language: the sentence a tool result carries. */
export function soonSentence(id: SoonId, lang: Lang = "en"): string {
  const t = SOON_TEXT[id][lang];
  return `${t.soon} ${t.now}`;
}

/** The sentence for a tool result while the capability is still waiting, "" once it is approved (so a result never announces something that exists). */
export function soonNote(id: SoonId, lang: Lang = "en", env: Env = process.env, facts: SoonFacts = {}): string {
  return isSoon(id, env, facts) ? soonSentence(id, lang) : "";
}

/** The `coming_soon` field a tool result carries for one capability. */
export function soonEntry(id: SoonId, lang: Lang = "en"): { id: SoonId; status: "coming_soon"; name: string; message: string; works_now: string } {
  const t = SOON_TEXT[id][lang];
  return { id, status: "coming_soon", name: t.name, message: t.soon, works_now: t.now };
}

/**
 * The rule every AI that talks to a person for Gituas is given (the MCP server instructions and the chat's system prompt), in English
 * because the models read it. Lists only what is still waiting, by the environment; "" when nothing is, so the rule ends with the last
 * approval. The per-workspace answer (a Page that already holds the permission) is what get_coming_soon returns.
 */
export function soonRule(env: Env = process.env): string {
  const ids = activeSoon(env);
  if (!ids.length) return "";
  const names = ids.map((id) => SOON_TEXT[id].en.name).join("; ");
  return (
    `COMING SOON: some things Gituas can get from a platform but has no permission for yet (${names}). ` +
    "If the user asks for one of them, tell them in their own language that it is coming soon (\"will be available soon\"), then offer what works now. " +
    "Never answer \"not supported\", \"impossible\" or stay silent about it. Call get_coming_soon for the current list and the wording; it is free and never counted."
  );
}
