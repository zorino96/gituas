// A stand-in for Graph: conversations in pages with cursors (and the token in paging.next, as Meta writes it), and their messages.
export const TOKEN = "SECRET-TOKEN-123";

export interface FakeChat {
  id: string;
  buyer: string;
  /** The buyer wrote last: the chat is waiting. */
  waiting: boolean;
  /** Messages in the thread, oldest first; made up when not given. */
  count?: number;
  /** updated_time in ms; by default a minute older than the chat before it. */
  at?: number;
  /** This many of the newest messages are the shop's own. */
  ours?: number;
  /** The newest message is this many ms old. */
  quiet?: number;
  /** Only the account with this token may read it, and only that one lists it. */
  token?: string;
  /** Every message's words. */
  text?: string;
  /** The list gives no updated_time for it. */
  noTime?: boolean;
}

export interface FakeOptions {
  /** Threads whose messages call fails. */
  broken?: Set<string>;
  /** Threads whose messages call answers with a rate limit. */
  limited?: Set<string>;
  /** The conversation list itself answers with a rate limit from this cursor on. */
  listLimitedAfter?: string;
  /** Each thread takes this long to answer. */
  delay?: number;
}

const RATE = { error: { code: 613, message: "Calls to this api have exceeded the rate limit." } };

export function fakeGraph(self: string, chats: FakeChat[], opts: FakeOptions = {}) {
  const calls: string[] = [];
  const sent: { to: string; token: string }[] = [];
  let running = 0;
  const seen = { most: 0 };
  const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body }) as unknown as Response;
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    calls.push(url.toString());
    const token = url.searchParams.get("access_token") ?? "";
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { recipient: { id: string }; access_token: string };
      sent.push({ to: body.recipient.id, token: body.access_token });
      return reply(200, { message_id: "sent" });
    }
    const limit = Number(url.searchParams.get("limit"));
    const after = url.searchParams.get("after");
    const paged = <T>(rows: T[], from: number) => {
      const end = from + limit;
      const more = end < rows.length;
      // Graph gives cursors even on the last page; only `next` says there is one more.
      return { data: rows.slice(from, end), paging: { cursors: { after: `c${end}` }, ...(more ? { next: `https://graph.example/x?access_token=${TOKEN}&after=c${end}` } : {}) } };
    };
    const from = after ? Number(after.slice(1)) : 0;
    if (url.pathname.endsWith("/conversations")) {
      if (opts.listLimitedAfter !== undefined && (after ?? "") >= opts.listLimitedAfter) return reply(400, RATE);
      // Newest first, as the chats are now: one answered since the last call has moved to the top.
      const rows = chats.map((c, i) => ({ c, at: c.at ?? Date.UTC(2026, 11, 29) - i * 60_000 })).filter((x) => !x.c.token || x.c.token === token);
      return reply(200, paged(rows.sort((a, b) => b.at - a.at).map((x) => ({ id: x.c.id, ...(x.c.noTime ? {} : { updated_time: new Date(x.at).toISOString() }) })), from));
    }
    const id = decodeURIComponent(url.pathname.split("/").at(-2)!);
    running++;
    seen.most = Math.max(seen.most, running);
    await new Promise((r) => setTimeout(r, opts.delay ?? 1));
    running--;
    if (opts.limited?.has(id)) return reply(400, RATE);
    if (opts.broken?.has(id)) throw new TypeError("fetch failed");
    const chat = chats.find((c) => c.id === id && (!c.token || c.token === token));
    if (!chat) return reply(400, { error: { code: 100, message: "no such thread" } });
    const count = chat.count ?? 2;
    const oldestFirst = Array.from({ length: count }, (_, i) => {
      // The last message is the buyer's when the chat is waiting, the shop's when it was answered.
      const mine = count - 1 - i < (chat.ours ?? 0) || (chat.waiting ? (count - 1 - i) % 2 === 1 : (count - 1 - i) % 2 === 0);
      return {
        id: `${id}-m${i}`,
        message: chat.text ?? `message ${i}`,
        from: mine ? { id: self, username: "shop" } : { id: chat.buyer, username: `name-${chat.buyer}` },
        created_time: new Date(Date.now() - (chat.quiet ?? 0) - (count - i) * 60_000).toISOString(),
      };
    });
    return reply(200, paged([...oldestFirst].reverse(), from));
  };
  return { fetcher, calls, sent, seen };
}

/** 45 chats, answered ones on top: the only waiting ones are the 26th and the 44th. */
export const fortyFive = (): FakeChat[] => Array.from({ length: 45 }, (_, i) => ({ id: `t_${i + 1}`, buyer: `b${i + 1}`, waiting: i === 25 || i === 43 }));
