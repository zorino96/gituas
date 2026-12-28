// The answer-engine copy of each page (content/aeo/*.json): short question-and-answer blocks, a definition and a how-to.
// One file per page; the files are imported statically so a missing file fails the build, and the text carries the same
// {tokens} as the rest of the content (prices and limits are filled from the product's own constants) plus {tools}.

import { toolCount } from "@/lib/mcp/catalog";

import type { AeoFile, AeoPageCopy, AeoPageKey } from "./aeo-types";
import { CONTENT_UPDATED, fillDeep } from "./content";
import { isSiteLang, SITE_LANGS, type PartialLang, type PublicLang, type SitePath } from "./langs";
import { SITE_PAGES } from "./pages";
import { numberIn } from "./pricing";

import a_es from "./content/es/aeo.json";
import a_pt from "./content/pt/aeo.json";
import a_about from "./content/aeo/about.json";
import a_compare_ai_replies_vs_keyword_bots from "./content/aeo/compare-ai-replies-vs-keyword-bots.json";
import a_compare_gituas_vs_manychat from "./content/aeo/compare-gituas-vs-manychat.json";
import a_compare_gituas_vs_mangbot from "./content/aeo/compare-gituas-vs-mangbot.json";
import a_compare_gituas_vs_metricool_mcp from "./content/aeo/compare-gituas-vs-metricool-mcp.json";
import a_compare_gituas_vs_buffer_mcp from "./content/aeo/compare-gituas-vs-buffer-mcp.json";
import a_connect_ai from "./content/aeo/connect-ai.json";
import a_facts from "./content/aeo/facts.json";
import a_feature_comment_auto_reply from "./content/aeo/feature-comment-auto-reply.json";
import a_feature_inbox_auto_reply from "./content/aeo/feature-inbox-auto-reply.json";
import a_feature_kurdish_arabic_replies from "./content/aeo/feature-kurdish-arabic-replies.json";
import a_feature_schedule_posts from "./content/aeo/feature-schedule-posts.json";
import a_guide_ai_replies_without_inventing_prices from "./content/aeo/guide-ai-replies-without-inventing-prices.json";
import a_guide_automatic_replies_facebook_instagram_comments from "./content/aeo/guide-automatic-replies-facebook-instagram-comments.json";
import a_guide_boost_which_post_and_audience from "./content/aeo/guide-boost-which-post-and-audience.json";
import a_guide_connect_facebook_page_business_portfolio from "./content/aeo/guide-connect-facebook-page-business-portfolio.json";
import a_guide_connect_telegram_bot from "./content/aeo/guide-connect-telegram-bot.json";
import a_guide_reply_to_instagram_comments_with_claude from "./content/aeo/guide-reply-to-instagram-comments-with-claude.json";
import a_guide_reply_to_instagram_dms_with_claude from "./content/aeo/guide-reply-to-instagram-dms-with-claude.json";
import a_guide_answer_facebook_page_comments_with_claude from "./content/aeo/guide-answer-facebook-page-comments-with-claude.json";
import a_guide_upload_to_youtube_from_claude from "./content/aeo/guide-upload-to-youtube-from-claude.json";
import a_guide_schedule_instagram_facebook_posts_from_claude from "./content/aeo/guide-schedule-instagram-facebook-posts-from-claude.json";
import a_guide_send_whatsapp_messages_from_claude from "./content/aeo/guide-send-whatsapp-messages-from-claude.json";
import a_guide_reply_to_messenger_messages_with_claude from "./content/aeo/guide-reply-to-messenger-messages-with-claude.json";
import a_guide_kurdish_arabic_sellers_in_europe from "./content/aeo/guide-kurdish-arabic-sellers-in-europe.json";
import a_guide_kurdish_ai_video_ads from "./content/aeo/guide-kurdish-ai-video-ads.json";
import a_guide_kurdish_voice_notes_and_orders from "./content/aeo/guide-kurdish-voice-notes-and-orders.json";
import a_guide_sell_on_social_media_iraq_kurdistan from "./content/aeo/guide-sell-on-social-media-iraq-kurdistan.json";
import a_home from "./content/aeo/home.json";
import a_mcp from "./content/aeo/mcp.json";
import a_mcp_facebook from "./content/aeo/mcp-facebook.json";
import a_mcp_instagram from "./content/aeo/mcp-instagram.json";
import a_mcp_telegram from "./content/aeo/mcp-telegram.json";
import a_mcp_tiktok from "./content/aeo/mcp-tiktok.json";
import a_mcp_whatsapp from "./content/aeo/mcp-whatsapp.json";
import a_mcp_youtube from "./content/aeo/mcp-youtube.json";
import a_pricing from "./content/aeo/pricing.json";

const FILES = {
  "about": a_about,
  "compare/ai-replies-vs-keyword-bots": a_compare_ai_replies_vs_keyword_bots,
  "compare/gituas-vs-manychat": a_compare_gituas_vs_manychat,
  "compare/gituas-vs-mangbot": a_compare_gituas_vs_mangbot,
  "compare/gituas-vs-metricool-mcp": a_compare_gituas_vs_metricool_mcp,
  "compare/gituas-vs-buffer-mcp": a_compare_gituas_vs_buffer_mcp,
  "connect-ai": a_connect_ai,
  "facts": a_facts,
  "features/comment-auto-reply": a_feature_comment_auto_reply,
  "features/inbox-auto-reply": a_feature_inbox_auto_reply,
  "features/kurdish-arabic-replies": a_feature_kurdish_arabic_replies,
  "features/schedule-posts": a_feature_schedule_posts,
  "guides/ai-replies-without-inventing-prices": a_guide_ai_replies_without_inventing_prices,
  "guides/automatic-replies-facebook-instagram-comments": a_guide_automatic_replies_facebook_instagram_comments,
  "guides/boost-which-post-and-audience": a_guide_boost_which_post_and_audience,
  "guides/connect-facebook-page-business-portfolio": a_guide_connect_facebook_page_business_portfolio,
  "guides/connect-telegram-bot": a_guide_connect_telegram_bot,
  "guides/reply-to-instagram-comments-with-claude": a_guide_reply_to_instagram_comments_with_claude,
  "guides/reply-to-instagram-dms-with-claude": a_guide_reply_to_instagram_dms_with_claude,
  "guides/answer-facebook-page-comments-with-claude": a_guide_answer_facebook_page_comments_with_claude,
  "guides/upload-to-youtube-from-claude": a_guide_upload_to_youtube_from_claude,
  "guides/schedule-instagram-facebook-posts-from-claude": a_guide_schedule_instagram_facebook_posts_from_claude,
  "guides/send-whatsapp-messages-from-claude": a_guide_send_whatsapp_messages_from_claude,
  "guides/reply-to-messenger-messages-with-claude": a_guide_reply_to_messenger_messages_with_claude,
  "guides/kurdish-arabic-sellers-in-europe": a_guide_kurdish_arabic_sellers_in_europe,
  "guides/kurdish-ai-video-ads": a_guide_kurdish_ai_video_ads,
  "guides/kurdish-voice-notes-and-orders": a_guide_kurdish_voice_notes_and_orders,
  "guides/sell-on-social-media-iraq-kurdistan": a_guide_sell_on_social_media_iraq_kurdistan,
  "home": a_home,
  "mcp": a_mcp,
  "mcp/facebook": a_mcp_facebook,
  "mcp/instagram": a_mcp_instagram,
  "mcp/telegram": a_mcp_telegram,
  "mcp/tiktok": a_mcp_tiktok,
  "mcp/whatsapp": a_mcp_whatsapp,
  "mcp/youtube": a_mcp_youtube,
  "pricing": a_pricing,
} as unknown as Record<string, AeoFile>;

/** Spanish and Portuguese: one file per language, only for the pages they have. */
const PARTIAL = { es: a_es, pt: a_pt } as unknown as Record<PartialLang, Record<string, AeoPageCopy>>;

/** Every page key that has an answer-engine file. */
export const AEO_KEYS = Object.keys(FILES) as AeoPageKey[];

/** The page key of a registered path, or null (the legal pages and the guides index have none). */
export const aeoKeyForPath = (path: SitePath): AeoPageKey | null => {
  const key = (path === "" ? "home" : path.slice(1)) as AeoPageKey;
  return key in FILES ? key : null;
};

const cache = new Map<string, AeoPageCopy>();

/** The answer-engine copy of a page in one language, with every {token} filled. Unknown keys give an empty copy. */
export function aeoFor(lang: PublicLang, key: AeoPageKey): AeoPageCopy {
  const id = `${lang}:${key}`;
  let copy = cache.get(id);
  if (!copy) {
    const source = isSiteLang(lang) ? FILES[key]?.[lang] : PARTIAL[lang][key];
    if (!source) return { blocks: [] };
    const filled = fillDeep(source, lang);
    copy = JSON.parse(JSON.stringify(filled).replaceAll("{tools}", numberIn(lang, toolCount()))) as AeoPageCopy;
    cache.set(id, copy);
  }
  return copy;
}

/** The date (ISO) of the last real edit of a page's answer-engine copy, or null when the page has no file. */
export const aeoUpdated = (key: AeoPageKey): string | null => FILES[key]?.updated ?? null;

/** The newest of the given ISO dates (empty and null ones are skipped). */
export const latestDate = (...dates: (string | null | undefined)[]): string => dates.filter((d): d is string => !!d).reduce((a, b) => (b > a ? b : a), "");

/** True when the page has any answer-engine content in some language. */
export const hasAeo = (key: AeoPageKey): boolean => SITE_LANGS.some((l) => {
  const c = FILES[key]?.[l];
  return !!c && (c.blocks.length > 0 || !!c.definition || !!c.howTo);
});

/** A guide may carry an answer-engine how-to only when it has no steps of its own (so its page never states two HowTo nodes). */
export const guideAllowsAeoHowTo = (slug: string, hasOwnSteps: boolean): boolean => slug === "ai-replies-without-inventing-prices" && !hasOwnSteps;

/** The date a page was last really edited: its own date (the registry's unless given) or its answer-engine copy's, whichever is newer. */
export const modifiedFor = (path: SitePath, key: AeoPageKey | null, own?: string): string =>
  latestDate(own ?? SITE_PAGES.find((p) => p.path === path)?.updated ?? CONTENT_UPDATED, key ? aeoUpdated(key) : null);
