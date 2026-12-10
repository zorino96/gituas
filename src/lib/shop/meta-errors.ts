/** What a failed Graph call means for the outbox. */
export type MetaFailure = "token" | "rate" | "window" | "gone" | "duplicate" | "too_long" | "other";

export const MAX_ATTEMPTS = 5;

export function classifyMetaError(status: number, body: unknown): MetaFailure {
  const e = ((body ?? {}) as { error?: { code?: number; error_subcode?: number; message?: string } }).error ?? {};
  const msg = (e.message ?? "").toLowerCase();
  if (e.code === 190 || status === 401) return "token";
  if (e.code === 4 || e.code === 17 || e.code === 32 || e.code === 613 || status === 429) return "rate";
  // WhatsApp Cloud API: 131047 = last buyer message is older than 24 h; 130429/131056/80007 = throughput limits; 131026 = not on WhatsApp.
  if (e.code === 131047) return "window";
  if (e.code === 130429 || e.code === 131056 || e.code === 80007) return "rate";
  if (e.code === 131026) return "gone";
  if (e.code === 10900 || /already (been )?replied|only one/.test(msg)) return "duplicate";
  if (e.error_subcode === 2534022 || e.error_subcode === 2018278 || /allowed window|24 hour|outside of/.test(msg)) return "window";
  if (e.error_subcode === 33 || /does not exist|cannot be loaded/.test(msg)) return "gone";
  // Instagram refuses a message over 1,000 bytes ("(#100) Length of param message[text] must be less than or equal to 1000"). The same
  // text can never go through, so it is final: retrying it five times would only delay the owner finding out.
  if ((e.code === 100 && /length of param|must be less than|too long|too many (bytes|characters)/.test(msg)) || /message is too long|text is too long/.test(msg)) return "too_long";
  return "other";
}

export function retryable(f: MetaFailure): boolean {
  return f === "rate" || f === "other";
}

/** Marks an error text whose request may already have reached Meta (timeout, abort, dropped connection). */
export const UNKNOWN_DELIVERY = "unknown_delivery";
/** Failures before anything was sent: the name could not be resolved or no connection opened. Safe to send again. */
const PRE_SEND = /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b/;

/** The error text for a fetch that threw: tagged "unknown_delivery" unless it surely failed before sending. */
export function describeThrown(e: unknown): string {
  const msg = e instanceof Error ? e.message : "request failed";
  const code = String((e as { cause?: { code?: unknown } } | null)?.cause?.code ?? "");
  return PRE_SEND.test(code) ? `${msg} (${code})` : `${UNKNOWN_DELIVERY}: ${msg}`;
}

/**
 * A send that timed out, was aborted or lost its connection may have been delivered. It is never sent again (the buyer would get it
 * twice). Also reads the text of errors thrown by other fetch wrappers (WhatsApp): an HTTP answer starts with its status code, and
 * only a clear connect failure counts as "not sent".
 */
export function isUnknownDelivery(failure: MetaFailure, error: string): boolean {
  if (failure !== "other") return false;
  if (error.startsWith(UNKNOWN_DELIVERY)) return true;
  if (/^\d{3}\b/.test(error) || PRE_SEND.test(error)) return false;
  return /abort|timeout|timed out|fetch failed|terminated|reset|closed|socket|network/i.test(error);
}

/** 2, 4, 8 … minutes, capped at an hour. */
export function backoffMs(attempt: number): number {
  return Math.min(3_600_000, 60_000 * 2 ** attempt);
}
