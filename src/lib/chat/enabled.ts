// The chat can be switched off without a deploy-time code change: CHAT_ENABLED=0 sends everyone back to the older assistant.

export const chatEnabled = (): boolean => process.env.CHAT_ENABLED?.trim() !== "0";


/**
 * Chat-only shell. The chat is the whole app (classic pages sit behind "More"). On unless CHAT_ONLY=0, which is the kill switch.
 * It only has effect while the chat is on: CHAT_ENABLED=0 always wins.
 */
export const chatOnly = (): boolean => process.env.CHAT_ONLY?.trim() !== "0" && chatEnabled();
