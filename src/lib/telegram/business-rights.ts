// The Business rights the owner can read in plain words. Pure: shared by the page card (client) and the state reader (server).
export const BUSINESS_RIGHT_KEYS = ["can_reply", "can_read_messages", "can_delete_sent_messages", "can_delete_all_messages", "can_manage_stories"] as const;
export type BusinessRightKey = (typeof BUSINESS_RIGHT_KEYS)[number];
