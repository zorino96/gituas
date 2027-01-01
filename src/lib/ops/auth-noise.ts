// Auth.js errors. Anybody on the internet can cause some of them by asking for an address (a scanner trying /api/auth/.env, or a sign-in
// callback with nothing in it): those are not faults. The rest are told under the Auth.js error type, since the class names are minified.
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";

const g = globalThis as typeof globalThis & { __gituasBareCallback?: AsyncLocalStorage<boolean> };

const CALLBACK = /^\/api\/auth\/callback\/[\w-]+\/?\??$/;

/** Marks each request that is a sign-in callback with NO parameters at all: the logged error does not say what was asked. */
export function watchCallbacks(): void {
  if (g.__gituasBareCallback) return;
  const bare = (g.__gituasBareCallback = new AsyncLocalStorage<boolean>());
  subscribe("http.server.request.start", (message) => {
    const request = (message as { request?: { method?: string; url?: string } }).request;
    bare.enterWith(request?.method === "GET" && CALLBACK.test(request.url ?? ""));
  });
}

const word = (v: unknown): string => (typeof v === "string" && /^[A-Za-z][A-Za-z0-9_]{0,50}$/.test(v) ? v : "");
const field = (v: unknown, key: string): unknown => (v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined);

/** What a logged value says about an Auth.js error: null = not one, "" = caused by the stranger's own request, else the words to tell. */
export function authWords(value: unknown): string | null {
  const message = typeof value === "string" ? value : field(value, "message");
  const fragment = typeof message === "string" ? /errors\.authjs\.dev#([a-z]+)/.exec(message)?.[1] : undefined;
  if (!fragment) return null;
  const type = word(field(value, "type")) || fragment;
  if (fragment === "unknownaction") return "";
  // /api/auth/callback/credentials opened as an address: our own sign-in never does that.
  if (fragment === "invalidprovider" && /^Callback for provider type \(/.test(message as string)) return "";
  const err = field(field(value, "cause"), "err");
  const code = word(field(err, "code"));
  // An answer from the provider with nothing in it: the address was opened by hand.
  const asked = field(field(err, "cause"), "parameters");
  if (code === "OAUTH_INVALID_RESPONSE" && asked instanceof URLSearchParams && !asked.toString()) return "";
  if (g.__gituasBareCallback?.getStore() && (type === "InvalidCheck" || type === "CallbackRouteError")) return "";
  return code ? `auth ${type} ${code}` : `auth ${type}`;
}
