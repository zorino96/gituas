/** The merchant app's view of posts and comments, the same shape for both platforms. */

export type Platform = "FB" | "IG";
export type CommentState = "unanswered" | "answered" | "hidden";

export interface MReply {
  id: string;
  author: string;
  text: string;
  createdAt?: string;
  /** Written by the merchant's own Page or account. */
  fromUs: boolean;
  /** Hidden by the owner: a hidden word waits for no answer. */
  hidden?: boolean;
}

export interface MComment {
  platform: Platform;
  id: string;
  postId: string;
  author: string;
  text: string;
  createdAt?: string;
  hidden: boolean;
  /** Written by the merchant's own account — never a customer waiting for a reply. */
  fromUs: boolean;
  replies: MReply[];
}

export interface MPost {
  platform: Platform;
  id: string;
  caption: string;
  thumbUrl?: string;
  permalink?: string;
  createdAt?: string;
  commentCount: number;
  comments: MComment[];
  /** The account's name, set when a read covered several accounts of the platform. */
  account?: string;
}

export interface MMessage {
  id: string;
  text: string;
  fromUs: boolean;
  createdAt?: string;
}

export interface MConversation {
  platform: Platform;
  id: string;
  participantId?: string;
  participantName?: string;
  messages: MMessage[];
  /** Meta only lets a business answer within 24 hours of the customer's last message. */
  withinWindow: boolean;
  updatedAt?: string;
  /** The account the chat belongs to, set when a read covered several accounts of the platform. */
  account?: { id: string; name: string };
  /** The thread has older messages than the ones here. */
  olderExist?: boolean;
}

// ---------- reading conversations page by page (Messenger and Instagram) ----------

/** Message calls running at the same time for one account: Instagram allows only a few calls a second. */
const MESSAGE_CALLS = 6;
/** A message call that hangs gives its place back after this long. */
export const MESSAGE_CALL_MS = 15_000;

const gates = new Map<string, { free: number; queue: (() => void)[] }>();

/** Runs `fn` when one of the account's places is free, whoever else in this process is reading the same account. */
export async function inTurn<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
  let g = gates.get(accountId);
  if (!g) gates.set(accountId, (g = { free: MESSAGE_CALLS, queue: [] }));
  const gate = g;
  if (gate.free > 0) gate.free--;
  else await new Promise<void>((go) => gate.queue.push(go));
  try {
    return await fn();
  } finally {
    const waiting = gate.queue.shift();
    if (waiting) waiting();
    else gate.free++;
  }
}

/** Meta's ways of saying "too many calls, wait". */
export function isRateLimit(status: number, body: unknown): boolean {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return status === 429 || (typeof code === "number" && [4, 17, 32, 613, 80001, 80002, 80006].includes(code));
}

/** Why one chat could not be read: Meta does not give it to this account, the connection is no longer valid, "slow down", or no answer. */
export type ChatMiss = "gone" | "expired" | "slow" | "failed";

export function chatMiss(status: number, body: unknown): ChatMiss {
  if (isRateLimit(status, body)) return "slow";
  if ((body as { error?: { code?: unknown } } | null)?.error?.code === 190) return "expired";
  return status >= 400 && status < 500 ? "gone" : "failed";
}

/** Why one comment could not be read by its id: the chat reasons, or Meta does not allow this connection to see it. */
export type CommentMiss = ChatMiss | "refused";

export function commentMiss(status: number, body: unknown): CommentMiss {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  if (code === 10 || (typeof code === "number" && code >= 200 && code <= 299)) return "refused";
  return chatMiss(status, body);
}

/** What a refusal of Meta's list reads comes to, from our own error line (which is never shown). */
export function problemKind(raw: string | undefined): "slow" | "expired" | "refused" | "failed" {
  const s = raw ?? "";
  if (/"code":(4|17|32|613|80001|80002|80006)\b|\(#(4|17|32|613)\)|rate limit|request limit|too many/i.test(s)) return "slow";
  if (/"code":190\b|\(190\)|expired|reconnect|not connected|access token/i.test(s)) return "expired";
  if (/"code":(10|2\d\d)\b|\(#(10|2\d\d)\)|permission/i.test(s)) return "refused";
  return "failed";
}

/**
 * Where the next page of a Graph list starts, or undefined at the end. Only the cursor is taken: `paging.next` is a full address
 * with the access token in it.
 */
export function nextCursor(list: unknown): string | undefined {
  const paging = (list as { paging?: { next?: string; cursors?: { after?: string } } } | null)?.paging;
  return paging?.next ? paging.cursors?.after : undefined;
}
