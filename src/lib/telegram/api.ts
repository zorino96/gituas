// Thin Telegram Bot API client. Never throws, never logs, never leaks the token.
// Telegram ids can pass 2^31 (and chat ids can be negative), so ids travel as strings.
import type { MetaFailure } from "@/lib/shop/meta-errors";

export type TgOk<T> = { ok: true; result: T };
export type TgErr = {
  ok: false;
  status: number;
  code: number;
  description: string;
  retryAfter?: number;
};
export type TgResult<T> = TgOk<T> | TgErr;

const API = "https://api.telegram.org";

function scrub(text: string, token: string): string {
  return token ? text.split(token).join("***") : text;
}

export async function tgCall<T>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  opts?: { timeoutMs?: number },
): Promise<TgResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(opts?.timeoutMs ?? 10_000),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "error";
    return {
      ok: false,
      status: 0,
      code: 0,
      description: scrub(name === "TimeoutError" ? "timeout" : "network error", token),
    };
  }
  let json: {
    ok?: boolean;
    result?: T;
    error_code?: number;
    description?: string;
    parameters?: { retry_after?: number };
  } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (res.ok && json?.ok === true) return { ok: true, result: json.result as T };
  const retryAfter = json?.parameters?.retry_after;
  return {
    ok: false,
    status: res.status,
    code: json?.error_code ?? res.status,
    description: scrub(String(json?.description ?? "request failed"), token),
    ...(typeof retryAfter === "number" ? { retryAfter } : {}),
  };
}

export function tgFailure(res: TgErr): MetaFailure {
  const code = res.code || res.status;
  if (res.status === 0 || res.status >= 500) return "other";
  if (code === 401) return "token";
  if (code === 403) return "gone";
  if (code === 429) return "rate";
  if (code === 400) {
    if (/chat not found|user not found|PEER_ID_INVALID/i.test(res.description)) return "gone";
    if (/too long/i.test(res.description)) return "too_long";
  }
  return "other";
}

export function tgErrorText(res: TgErr, token = ""): string {
  return scrub(`${res.code} ${res.description}`, token).slice(0, 300);
}

export async function getMe(
  token: string,
): Promise<TgResult<{ id: string; username: string | null }>> {
  const r = await tgCall<{ id: number | string; username?: string }>(token, "getMe");
  if (!r.ok) return r;
  return { ok: true, result: { id: String(r.result.id), username: r.result.username ?? null } };
}

export function setWebhook(
  token: string,
  o: { url: string; secret: string; allowedUpdates?: string[] },
): Promise<TgResult<boolean>> {
  return tgCall<boolean>(token, "setWebhook", {
    url: o.url,
    secret_token: o.secret,
    allowed_updates: o.allowedUpdates ?? ["message", "callback_query"],
    max_connections: 40,
    drop_pending_updates: false,
  });
}

export function deleteWebhook(token: string, dropPending = false): Promise<TgResult<boolean>> {
  return tgCall<boolean>(token, "deleteWebhook", { drop_pending_updates: dropPending });
}

export async function getWebhookInfo(
  token: string,
): Promise<
  TgResult<{ url: string; lastError: string | null; pending: number }>
> {
  const r = await tgCall<{
    url?: string;
    last_error_message?: string;
    pending_update_count?: number;
  }>(token, "getWebhookInfo");
  if (!r.ok) return r;
  return {
    ok: true,
    result: {
      url: r.result.url ?? "",
      lastError: r.result.last_error_message ? scrub(r.result.last_error_message, token) : null,
      pending: r.result.pending_update_count ?? 0,
    },
  };
}

export async function getFileInfo(
  token: string,
  fileId: string,
): Promise<TgResult<{ path: string; size: number | null }>> {
  const r = await tgCall<{ file_path?: string; file_size?: number }>(token, "getFile", {
    file_id: fileId,
  });
  if (!r.ok) return r;
  if (!r.result.file_path) {
    return { ok: false, status: 200, code: 0, description: "no file path" };
  }
  return { ok: true, result: { path: r.result.file_path, size: r.result.file_size ?? null } };
}

export function fileUrl(token: string, path: string): string {
  return `${API}/file/bot${token}/${path}`;
}

// Without opts the body is exactly {callback_query_id}. Text is clipped to Telegram's 200 characters.
export function answerCallbackQuery(
  token: string,
  id: string,
  opts?: { text?: string; showAlert?: boolean },
): Promise<TgResult<boolean>> {
  if (!opts) return tgCall<boolean>(token, "answerCallbackQuery", { callback_query_id: id });
  const text = opts.text ? Array.from(opts.text).slice(0, 200).join("") : undefined;
  return tgCall<boolean>(token, "answerCallbackQuery", {
    callback_query_id: id,
    ...(text ? { text } : {}),
    ...(opts.showAlert !== undefined ? { show_alert: opts.showAlert } : {}),
  });
}

export function sendChatAction(
  token: string,
  chatId: string,
  action = "typing",
): Promise<TgResult<boolean>> {
  return tgCall<boolean>(token, "sendChatAction", { chat_id: chatId, action });
}
