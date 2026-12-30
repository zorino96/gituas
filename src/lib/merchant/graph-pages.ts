import { isRateLimit, MESSAGE_CALL_MS } from "./types";

/** A Graph list as it comes: the rows and, when there are more, the address of the next page (it holds the token). */
export interface GraphList<T> {
  data?: T[];
  paging?: { next?: string; cursors?: { after?: string } };
}

/**
 * The rows of a list whose first page is in hand, then page by page along Graph's own `paging.next`, until `max` rows, the deadline or
 * a refusal. `more` says that rows exist that are not here. Only an address on `host`'s own origin is followed.
 */
export async function restOfList<T>(first: GraphList<T> | undefined, host: string, max: number, deadline = Date.now() + MESSAGE_CALL_MS): Promise<{ rows: T[]; more: boolean; rateLimited: boolean }> {
  const rows = [...(first?.data ?? [])];
  let next = first?.paging?.next;
  let rateLimited = false;
  const origin = new URL(host).origin;
  while (next && rows.length < max) {
    const ms = Math.min(MESSAGE_CALL_MS, deadline - Date.now());
    if (ms < 1_000) break;
    try {
      const url = new URL(next);
      if (url.origin !== origin) break;
      const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
      const j = (await r.json()) as GraphList<T>;
      if (!r.ok) {
        rateLimited = isRateLimit(r.status, j);
        break;
      }
      rows.push(...(j.data ?? []));
      next = j.paging?.next;
    } catch {
      break;
    }
  }
  return { rows, more: !!next, rateLimited };
}

/** The only parts of a `paging.next` that say WHERE the next page of a post list starts. */
const MARK_KEYS = ["after", "until", "since", "__paging_token"];

/**
 * Where the next page of a list of posts starts, as a small query string with no token in it, or undefined at the end. A Facebook
 * feed pages by time and not only by cursor, so both kinds are kept.
 */
export function olderMark(list: unknown): string | undefined {
  const paging = (list as GraphList<unknown> | null)?.paging;
  if (!paging?.next) return undefined;
  if (paging.cursors?.after) return new URLSearchParams({ after: paging.cursors.after }).toString();
  try {
    return markQuery(new URL(paging.next).search.slice(1)) || undefined;
  } catch {
    return undefined;
  }
}

/** A mark as it may go into a Graph address: it comes back from the browser, so anything else in it is dropped. */
export function markQuery(mark: string | undefined): string {
  if (!mark || mark.length > 2_000) return "";
  return new URLSearchParams([...new URLSearchParams(mark)].filter(([k]) => MARK_KEYS.includes(k))).toString();
}
