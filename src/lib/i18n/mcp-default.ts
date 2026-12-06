// The language of the pages an AI app sends a person to (the connect consent page, the personal links, the sign-in and sign-up that
// lead into them, the platform page choice and the "back to your AI app" page). Those people come from ChatGPT, Claude and the like, so
// the pages open in English whatever language the browser guesses, and without touching the language the person saved for the shop.
//
// The saved language (gm_lang) is never read or written here. A visitor who picks another language on one of these pages sets a second,
// short-lived cookie (gm_lang_mcp, lasts until the browser closes), so the switch works inside the flow and the shop keeps its own choice.
// Pure functions (no next/headers), so every rule is table-tested (tests/i18n/mcp-default.test.ts).

import { isLang, type Lang } from "./lang";

export const MCP_LANG_COOKIE = "gm_lang_mcp";
export const MCP_DEFAULT_LANG: Lang = "en";

/** The pages of the flow: the consent page, the personal links and the page the connect ends on (inside /app, still part of the flow). */
const FLOW_PATH = /^\/(?:mcp-oauth|mcp-link)(?:\/|$)|^\/app\/mcp-done(?:\/|$)/;

function cleanPath(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** Whether a path (or an address, or a path with a query) is a page of an AI app's connect flow. */
export function mcpFlowPath(pathOrUrl: unknown): boolean {
  if (typeof pathOrUrl !== "string" || !pathOrUrl) return false;
  let path = pathOrUrl;
  try {
    path = new URL(pathOrUrl, "https://gituas.invalid").pathname;
  } catch {
    /* keep the raw value */
  }
  return FLOW_PATH.test(cleanPath(path));
}

/** Whether a `next` / `callbackUrl` value (where a sign-in or sign-up returns to) points into the flow. */
export function mcpFlowNext(next: unknown): boolean {
  return mcpFlowPath(next);
}

/** Whether a query string carries a `next` or `callbackUrl` that points into the flow (the sign-in pages and the gate use this). */
export function mcpFlowSearch(search: string): boolean {
  const params = new URLSearchParams(search);
  return mcpFlowNext(params.get("next")) || mcpFlowNext(params.get("callbackUrl"));
}

/** Whether a request was made from a page of the flow: a flow path, or a sign-in page whose `next` leads into it (server actions read the Referer). */
export function mcpFlowReferer(referer: string | null | undefined): boolean {
  if (!referer) return false;
  try {
    const u = new URL(referer);
    return mcpFlowPath(u.pathname) || mcpFlowSearch(u.search);
  } catch {
    return false;
  }
}

/** The language of a flow page: the flow's own cookie when it holds one of ours, else English. Never the saved shop language, never a guess. */
export function mcpLangFrom(cookieValue: unknown): Lang {
  return isLang(cookieValue) ? cookieValue : MCP_DEFAULT_LANG;
}

/** The flow's cookie lasts until the browser closes (no maxAge): a choice made while connecting an AI app is not a saved preference. */
export function mcpLangCookieOptions(): { sameSite: "lax"; secure: boolean; path: string } {
  return { sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" };
}
