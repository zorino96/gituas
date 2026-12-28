// Where a new person came from, kept small: the campaign tags, the referring site's host and the first page they opened. The proxy
// puts it in a first-party cookie on a first visit that came through a campaign link or from another website; sign-up (e-mail, Google
// or GitHub) copies it to the user and deletes the cookie (src/lib/workspace/birth.ts). Pure functions; everything read back is cleaned again.

import { SHOP_ORIGIN } from "@/lib/hosts";

export const SOURCE_COOKIE = "gm_src";

export interface SignupSource {
  source?: string;
  medium?: string;
  campaign?: string;
  /** The referring site's host, never its page. */
  referrer?: string;
  /** The first page opened, without its query. */
  landing?: string;
}

export function sourceCookieOptions(): { httpOnly: boolean; sameSite: "lax"; secure: boolean; path: string; maxAge: number } {
  return { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 };
}

/** One campaign tag: short and on one line. Some mail tools put the reader's address in a tag; that is dropped. */
function tag(v: unknown): string | undefined {
  if (typeof v !== "string" || v.includes("@")) return undefined;
  return Array.from(v.replace(/\p{C}+/gu, " ").trim()).slice(0, 80).join("") || undefined;
}

/** A site name; its last part has a letter first, so a bare internet address is not one. */
const HOST = /^(?=.{4,100}$)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/;
const OWN_HOST = new URL(SHOP_ORIGIN).hostname;

/** The host of another website, or undefined for none, our own, the Google sign-in page a person comes back from, or something that is not a site name. */
function otherHost(referer: string | null | undefined): string | undefined {
  try {
    const host = new URL(referer ?? "").hostname.toLowerCase().replace(/^www\./, "");
    return HOST.test(host) && host !== OWN_HOST && host !== "accounts.google.com" && !host.endsWith(`.${OWN_HOST}`) ? host : undefined;
  } catch {
    return undefined;
  }
}

/** The public website's pages are kept as they are; of any other page only the first part, since the rest can hold a private token (/join/…). */
function landingOf(path: unknown): string | undefined {
  if (typeof path !== "string" || !/^\/[\w%.~/-]*$/.test(path)) return undefined;
  return (/^\/(en|ku|ar|es|pt)(\/|$)/.test(path) ? path : `/${path.split("/")[1]}`).slice(0, 200);
}

/** Pages that are not a visit to Gituas itself: files, plumbing, and a shop's own order link (/w/…), which its buyers open. */
const NOT_A_VISIT = /^\/(api|_next|m|w|connect|dev|studio-render|\.well-known)(\/|$)/;

/** What to remember of this visit, or null: not a first visit worth a cookie (no campaign tag and no other website behind it). */
export function sourceOfVisit(i: { path: string; params: URLSearchParams; referer?: string | null }): SignupSource | null {
  if (NOT_A_VISIT.test(i.path)) return null;
  const found = { source: tag(i.params.get("utm_source")), medium: tag(i.params.get("utm_medium")), campaign: tag(i.params.get("utm_campaign")), referrer: otherHost(i.referer) };
  return Object.values(found).some(Boolean) ? compact({ ...found, landing: landingOf(i.path) }) : null;
}

/** The cookie's value back as a record, every field cleaned again (a browser can send anything); null when nothing is left. */
export function parseSource(raw: string | null | undefined): SignupSource | null {
  try {
    const v = JSON.parse(raw ?? "") as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return null;
    return compact({
      source: tag(v.source),
      medium: tag(v.medium),
      campaign: tag(v.campaign),
      referrer: typeof v.referrer === "string" ? otherHost(`https://${v.referrer}`) : undefined,
      landing: landingOf(v.landing),
    });
  } catch {
    return null;
  }
}

/** The cookie's campaign tags as a query ("utm_source=fb_ad&utm_campaign=mcp-ar"), for a page that is opened again in another browser; "" for none. */
export function campaignQuery(raw: string | null | undefined): string {
  const s = parseSource(raw);
  const q = new URLSearchParams();
  if (s?.source) q.set("utm_source", s.source);
  if (s?.medium) q.set("utm_medium", s.medium);
  if (s?.campaign) q.set("utm_campaign", s.campaign);
  return q.toString();
}

function compact(s: SignupSource): SignupSource | null {
  const kept = Object.entries(s).filter(([, v]) => v);
  return kept.length ? (Object.fromEntries(kept) as SignupSource) : null;
}
