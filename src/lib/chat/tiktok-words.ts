// What the chat (and the model behind it) is told about posting to TikTok, in one place so the post tools, post_tiktok and the app's help say the
// same true thing. The facts, as the code does them: Gituas CAN prepare a TikTok post (one video, or 2 to 10 JPEG pictures, with a caption) from the chat and
// from the AI apps (post_tiktok); TikTok's Content Posting rules need the owner to see their own account's settings and press Post, so the result is a
// one-time personal link (about 15 minutes) to a Gituas page where the owner checks the settings and presses Post, and Gituas then sends the post to TikTok.
// The Publish screen posts to TikTok at once the same way, with the owner's own choices. Not possible: Gituas pressing Post for the owner, and scheduling
// a TikTok post (coming soon: the owner can open the link at the time they want).

/** The sentence the post tools carry (post_now, schedule_post). */
export const TIKTOK_TOOL_NOTE =
  "TikTok is not a target here: for TikTok use post_tiktok, which prepares the post and gives the owner a personal link where they check TikTok's settings and press Post themselves (Gituas cannot press Post for them). Never say TikTok cannot be posted.";

/** The sentence of the help text (knowledge.ts) about what the chat does for TikTok. */
export const TIKTOK_HELP_NOTE =
  "For TikTok the chat prepares the post (one video, or 2 to 10 JPEG pictures) and gives a one-time personal link: the owner opens it, checks TikTok's settings for their account and presses Post there, and Gituas then sends it to TikTok; Gituas cannot press Post for them, and a TikTok post cannot be scheduled yet (coming soon). TikTok gives apps like Gituas no access to comments, and no AI model changes that: when the owner pastes a TikTok comment, the chat writes an answer for the owner to post in TikTok.";
