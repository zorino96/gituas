// The guide each of the landing page's 12 features (in their fixed order) leads to; null = no guide of its own.
// The order is the fact pack's: comments, DMs, voice notes, orders, spam, video, pictures, publishing, boost,
// insights, assistant, languages/WhatsApp/payment.
export const FEATURE_GUIDE: (string | null)[] = [
  "automatic-replies-facebook-instagram-comments",
  "ai-replies-without-inventing-prices",
  "kurdish-voice-notes-and-orders",
  "kurdish-voice-notes-and-orders",
  "automatic-replies-facebook-instagram-comments",
  "kurdish-ai-video-ads",
  "kurdish-ai-video-ads",
  null,
  "boost-which-post-and-audience",
  "boost-which-post-and-audience",
  null,
  "sell-on-social-media-iraq-kurdistan",
];

/** The feature page (slug under /features) each of the same 12 features also has, or null. */
export const FEATURE_PAGE: (string | null)[] = [
  "comment-auto-reply",
  "inbox-auto-reply",
  null, null, null, null, null,
  "schedule-posts",
  null, null, null,
  "kurdish-arabic-replies",
];

/** The feature pages that lead on from each guide, so the link goes both ways. */
export const GUIDE_FEATURES: Record<string, string[]> = {
  "automatic-replies-facebook-instagram-comments": ["comment-auto-reply"],
  "ai-replies-without-inventing-prices": ["inbox-auto-reply"],
  "sell-on-social-media-iraq-kurdistan": ["comment-auto-reply", "inbox-auto-reply", "kurdish-arabic-replies"],
  "kurdish-voice-notes-and-orders": ["kurdish-arabic-replies"],
  "kurdish-ai-video-ads": ["schedule-posts"],
  "connect-facebook-page-business-portfolio": ["comment-auto-reply", "inbox-auto-reply"],
  "connect-telegram-bot": ["inbox-auto-reply", "schedule-posts"],
  "reply-to-instagram-comments-with-claude": ["comment-auto-reply"],
  "answer-facebook-page-comments-with-claude": ["comment-auto-reply"],
  "send-whatsapp-messages-from-claude": ["inbox-auto-reply"],
  "reply-to-messenger-messages-with-claude": ["inbox-auto-reply"],
  "schedule-instagram-facebook-posts-from-claude": ["schedule-posts"],
  "upload-to-youtube-from-claude": ["schedule-posts"],
  "kurdish-arabic-sellers-in-europe": ["kurdish-arabic-replies"],
};

/** The short answer pages (/answers/<slug>) each page links to, by page key (see src/lib/site/aeo.ts): so every answer page has inbound links. */
export const ANSWER_LINKS: Record<string, string[]> = {
  home: ["connect-accounts"],
  mcp: ["connect-accounts"],
  "mcp/whatsapp": ["messaging-windows", "connect-accounts"],
  "connect-ai": ["connect-accounts"],
  "features/comment-auto-reply": ["messaging-windows"],
  "features/inbox-auto-reply": ["messaging-windows"],
  "features/schedule-posts": ["connect-accounts"],
};
