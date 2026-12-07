// The arguments and the description of reply_to_comments, kept apart from the tool itself (src/lib/chat/tools/writes-bulk.ts) so that the
// tool lists of the chat and /mcp can name them without loading the platform code. Pure data and one pure function.

import { z } from "zod";

/** The most comments one batch holds. */
export const BATCH_MAX = 200;
/** What the platforms allow for one public reply (the single tool's own limit). */
export const REPLY_LIMIT = { FB: 8000, IG: 2200 } as const;

export const BULK_SCHEMA = z.object({
  platform: z.enum(["FB", "IG"]).describe("FB = Facebook, IG = Instagram"),
  items: z
    .array(
      z.object({
        comment: z.string().trim().min(1).max(120).describe("The comment's id exactly as list_comments gives it"),
        text: z.string().trim().min(1).max(REPLY_LIMIT.FB).optional().describe("A public reply for this comment only; leave out to use publicText"),
        from: z.string().trim().max(60).optional().describe("The commenter's name as list_comments gives it (the card shows the first names)"),
      }),
    )
    .min(1)
    .max(BATCH_MAX)
    .optional()
    .describe(`The comments to answer, 1 to ${BATCH_MAX}`),
  post: z.string().trim().min(3).max(500).optional().describe("Instead of items: one post's link or id; every comment on it that still waits for a reply is answered (the card lists them)"),
  publicText: z.string().trim().min(1).max(REPLY_LIMIT.FB).optional().describe("The public reply sent under every comment (an item's own text wins)"),
  privateText: z.string().trim().min(1).max(2000).optional().describe("A private message (Meta's private reply) to every commenter, once per comment"),
  like: z.boolean().optional().describe("Facebook only: the Page also likes each comment"),
});
export type BulkArgs = z.output<typeof BULK_SCHEMA>;
export type BulkItemIn = NonNullable<BulkArgs["items"]>[number];

export const BULK_DESCRIPTION =
  "Answers MANY comments at once with ONE confirmation card: use it whenever the person wants several comments answered (everyone who asked for the link, all the waiting comments, a whole post), never one reply_to_comment or private_reply card per comment. " +
  "platform: FB or IG. items: the comments, each { comment: the id exactly as list_comments gives it, from: the commenter's name (shown on the card), text?: this comment's own public reply }, 1 to 200. " +
  "Instead of items you may pass post (one post's link or id): then every comment on that post still waiting for a reply is answered. " +
  "publicText: the public reply under every comment; privateText: a private message to every commenter (Meta allows one per comment, within 7 days of it); like: the Page also likes each comment (Facebook only). At least one of publicText, privateText or a text on every item is needed. " +
  "Read the comments first with list_comments (post: the link) and choose the ones that match what the person asked; write the texts in the language of the comments as the owner would. Links, phone numbers and @handles the owner did not write are removed. " +
  "Nothing goes out at once: after Confirm the batch is sent in the background, about one call every two seconds, comments already answered are skipped, and one message in this chat says how many went out and why the rest did not.";

/** The same comment twice is answered once. */
export const dedupeItems = (items: readonly BulkItemIn[]): BulkItemIn[] => {
  const seen = new Set<string>();
  return items.filter((i) => !seen.has(i.comment) && !!seen.add(i.comment));
};

/** How many public replies and private messages a call holds: a comment's own text or publicText is a public reply, privateText a private message. */
export function countSends(a: { items?: readonly { comment: string; text?: string }[]; publicText?: string; privateText?: string }): { pub: number; priv: number } {
  let pub = 0;
  let priv = 0;
  const seen = new Set<string>();
  for (const i of a.items ?? []) {
    if (seen.has(i.comment)) continue;
    seen.add(i.comment);
    if (i.text?.trim() || a.publicText?.trim()) pub++;
    if (a.privateText?.trim()) priv++;
  }
  return { pub, priv };
}
