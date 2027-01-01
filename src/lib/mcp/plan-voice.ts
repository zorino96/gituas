// How a tool result talks about the plan's limits, per AI app. Every app gets mcp-words.en.ts as it is: the monthly price and the direct
// payment link. ChatGPT's directory does not allow a checkout or upgrade link or a digital-subscription price in a tool, so a connection that
// ChatGPT registered (src/lib/mcp/client-trust.ts, read from the OAuth client's own redirect address, never from the request) gets the same
// facts (used, left, reset day) with the informational plans page instead.
import { mcpPayLink } from "@/lib/billing/pay-link";
import { mcpWords } from "@/lib/i18n/mcp-words";
import type { McpMonthKind } from "@/lib/i18n/mcp-words.ckb";
import type { ClientFamily } from "@/lib/mcp/client-trust";
import { SITE_ORIGIN } from "@/lib/site/langs";

/** The page that explains the plans: information only, nothing is paid there. */
export const PLANS_PAGE = `${SITE_ORIGIN}/en/pricing`;

const NOUN: Record<McpMonthKind, string> = { post: "posts", reply: "comment replies", message: "messages" };
const about = (url: string): string => `The plans are described at ${url}`;

type Words = ReturnType<typeof mcpWords>;
type Refuse = Pick<Words["refuse"], "monthFull" | "monthLow" | "readsFull" | "planFull">;

const en = mcpWords("en");

const OPENAI_REFUSE: Refuse = {
  monthFull: (kind, limit, resetsOn, url) => `Tell the user in their language: the free plan's ${limit} ${NOUN[kind]} for this month are used; nothing was sent; the allowance restarts on ${resetsOn}. ${about(url)}`,
  // No link while something is still left: a plans page added unasked reads as a nudge to upgrade. The "used up" sentences keep it.
  monthLow: (kind, left, limit, resetsOn) => `${left} of ${limit} free ${NOUN[kind]} left this month (restarts ${resetsOn}).`,
  readsFull: (limit, url) => `Tell the user in their language: the free plan's fair-use limit of ${limit} platform reads for today is reached (nothing was lost, and reading the plan, accounts and uploads stays free); it restarts tomorrow. ${about(url)}`,
  planFull: (limit) => `This plan allows ${limit} connected accounts. ${about(PLANS_PAGE)}`,
};

const OPENAI_PLAN: Words["plan"] = {
  ...en.plan,
  free: (leftPosts, limitPosts, leftReplies, limitReplies, leftMessages, limitMessages, readsUsed, readsLimit, resetsOn, url) =>
    `Plan: Free. Left this month: ${leftPosts} of ${limitPosts} posts, ${leftReplies} of ${limitReplies} comment replies, ${leftMessages} of ${limitMessages} messages; each allowance restarts on ${resetsOn}. Reading is free up to a fair-use limit of ${readsLimit} platform reads a day (${readsUsed} used today); reading the plan, accounts and uploads is never counted. Tell the user in their language. ${about(url)}`,
  lineFreeLow: (leftPosts, limitPosts, leftReplies, limitReplies, leftMessages, limitMessages) =>
    `Plan: Free, running low this month: ${leftPosts} of ${limitPosts} posts, ${leftReplies} of ${limitReplies} comment replies, ${leftMessages} of ${limitMessages} messages.`,
  // The fact alone: while the plan still runs, a plans page nobody asked for reads as a nudge to buy.
  ending: (name, on, when) => `The ${name} plan of this workspace ends on ${on} (${when}) and does not renew by itself. Tell the user this once in this conversation, in their language.`,
};

export function planWords(client?: ClientFamily): { refuse: Refuse; plan: Words["plan"] } {
  return client === "openai" ? { refuse: OPENAI_REFUSE, plan: OPENAI_PLAN } : { refuse: en.refuse, plan: en.plan };
}

/** The link a limit sentence carries: the payment link of this workspace, or the plans page for ChatGPT. */
export function planLink(tenantId: string, client?: ClientFamily): string {
  return client === "openai" ? PLANS_PAGE : mcpPayLink(tenantId);
}
