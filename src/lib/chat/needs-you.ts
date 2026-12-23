// Why a buyer's last message waits for the owner: one rule for every "needs you" count and mark (the Messages page, the Telegram
// inbox and Today tile, and the chat's read tools). No imports: any side may use it.

const NEEDS_YOU: ReadonlySet<string> = new Set(["needs_you", "complaint", "unclear", "ai_limit"]);

export const waitsForOwner = (reason: string | null | undefined): boolean => !!reason && NEEDS_YOU.has(reason);

/** The mark a chat carries: "unclear" has its own, everything else that waits is "needs_you". */
export const ownerFlag = (reason: string | null | undefined): "needs_you" | "unclear" | undefined =>
  !waitsForOwner(reason) ? undefined : reason === "unclear" ? "unclear" : "needs_you";
