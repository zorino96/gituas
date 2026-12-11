// Reads a public web page for the chat (read_web_page): a news article, a product page, any http or https link the owner pastes.
//
// It is a server-side fetch of an address a person typed, so it is built to be safe first:
//  - only http and https, only ports 80 and 443, no user name or password in the address;
//  - the address is checked before every request (each redirect hop included) AND again when the socket is opened: the connection's own DNS
//    lookup rejects loopback, private, link-local (cloud metadata 169.254.x), shared (CGNAT), unique-local, multicast and mapped addresses, so a
//    name that resolves to a private address, or that changes its answer between a check and a connect (DNS rebinding), never connects;
//  - redirects are followed by hand (at most 4) and every hop goes through the same checks;
//  - a time limit for the whole read and a size limit counted on the DECODED bytes while streaming (a compressed bomb stops at the cap).
// Nothing here has a dependency: node:http(s), node:dns, node:zlib and a small tag stripper.

import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import zlib from "node:zlib";
import type { Readable } from "node:stream";

export const WEB_LIMITS = {
  /** The whole read, redirects included. */
  totalMs: 10_000,
  /** The decoded bytes kept from one response. */
  maxBytes: 1_500_000,
  redirects: 4,
  /** The text returned to the model. */
  textChars: 12_000,
} as const;

export type WebErrorCode = "bad_url" | "blocked" | "http" | "type" | "timeout" | "network" | "redirects" | "empty";

export class WebReadError extends Error {
  constructor(
    readonly code: WebErrorCode,
    readonly detail?: string | number,
  ) {
    super(`${code}${detail !== undefined ? `:${detail}` : ""}`);
    this.name = "WebReadError";
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Which addresses are never opened

function v4Blocked(a: number, b: number, c: number): boolean {
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast, reserved, broadcast
  );
}

/** The eight 16-bit groups of an IPv6 address (the dotted IPv4 tail and "::" understood), or null when it is not one. */
export function parseIPv6(input: string): number[] | null {
  let s = input.trim().toLowerCase().split("%")[0];
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  if (!s.includes(":")) return null;
  let tail: number[] = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const p = dotted[1].split(".").map(Number);
    if (p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    s = `${s.slice(0, s.length - dotted[1].length)}0:0`;
  }
  const dbl = s.indexOf("::");
  if (dbl !== s.lastIndexOf("::")) return null;
  const groups = (x: string): number[] | null => {
    if (!x) return [];
    const out: number[] = [];
    for (const g of x.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  let w: number[];
  if (dbl >= 0) {
    const head = groups(s.slice(0, dbl));
    const rest = groups(s.slice(dbl + 2));
    if (!head || !rest || head.length + rest.length > 7) return null;
    w = [...head, ...Array<number>(8 - head.length - rest.length).fill(0), ...rest];
  } else {
    const all = groups(s);
    if (!all || all.length !== 8) return null;
    w = all;
  }
  if (tail.length) {
    w[6] = tail[0];
    w[7] = tail[1];
  }
  return w;
}

/** True when this IP address must never be connected to. An address that cannot be read is blocked too. */
export function isBlockedAddress(address: string): boolean {
  const raw = address.trim().replace(/^\[|\]$/g, "");
  const kind = isIP(raw);
  if (kind === 4) {
    const [a, b, c] = raw.split(".").map(Number);
    return v4Blocked(a, b, c);
  }
  const w = kind === 6 || raw.includes(":") ? parseIPv6(raw) : null;
  if (!w) return true;
  const [a, b, c, d, e, f, g, h] = w;
  // ::/96 holds the unspecified address, the loopback and the old IPv4-compatible form: all of it is blocked.
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0) return true;
  // ::ffff:a.b.c.d (IPv4-mapped) is the IPv4 address inside it.
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) return v4Blocked(g >> 8, g & 255, h >> 8);
  // 64:ff9b::/96 (NAT64) is the IPv4 address inside it; the local-use 64:ff9b:1::/48 is blocked.
  if (a === 0x64 && b === 0xff9b) return c === 0 && d === 0 && e === 0 && f === 0 ? v4Blocked(g >> 8, g & 255, h >> 8) : true;
  if ((a & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((a & 0xffc0) === 0xfe80) return true; // link-local
  if ((a & 0xffc0) === 0xfec0) return true; // site-local (old)
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && (b === 0 || b === 0x0db8)) return true; // Teredo, documentation
  if (a === 0x2002) return v4Blocked(b >> 8, b & 255, c >> 8); // 6to4: the IPv4 address inside it
  if (a === 0x0100 && b === 0 && c === 0 && d === 0) return true; // discard-only
  return false;
}

/** Names that are never public, whatever they resolve to. */
function privateName(host: string): boolean {
  if (!host.includes(".")) return true; // "localhost", "intranet", "metadata"
  return /\.(localhost|local|internal|intranet|lan|home|corp|private|arpa|onion)$/.test(host);
}

/**
 * The address a person gave, made safe to fetch: a URL object, or a WebReadError. A bare "example.com/page" gets https://. The browser-style URL
 * parser already turns decimal, hex and octal IPv4 forms (2130706433, 0x7f.1, 0177.0.0.1) into dotted form, so they meet the same IP check.
 */
export function checkUrl(raw: string, base?: URL): URL {
  const text = raw.trim();
  if (!text || text.length > 2000) throw new WebReadError("bad_url");
  let url: URL;
  try {
    url = base ? new URL(text, base) : new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text.replace(/^\/\//, "")}`);
  } catch {
    throw new WebReadError("bad_url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new WebReadError("blocked", "scheme");
  if (url.username || url.password) throw new WebReadError("blocked", "credentials");
  if (url.port && url.port !== "80" && url.port !== "443") throw new WebReadError("blocked", "port");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new WebReadError("bad_url");
  if (host.startsWith("[") || isIP(host)) {
    if (isBlockedAddress(host)) throw new WebReadError("blocked", "address");
  } else if (privateName(host)) {
    throw new WebReadError("blocked", "name");
  }
  return url;
}

// ---------------------------------------------------------------------------------------------------------------------
// The connection

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
  /** The size limit stopped the read: `body` is the first part. */
  cut: boolean;
}

export type Transport = (url: URL, o: { timeoutMs: number; maxBytes: number }) => Promise<RawResponse>;

/** The connection's own DNS lookup: every address a name resolves to is checked, and one blocked address refuses the whole name. */
export function guardedLookup(
  hostname: string,
  options: LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  resolve: typeof dnsLookup = dnsLookup,
): void {
  resolve(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => isBlockedAddress(a.address))) {
      return callback(Object.assign(new Error("blocked address"), { code: "EBLOCKED" }) as NodeJS.ErrnoException, "", 0);
    }
    if (options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

const ACCEPT = "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,application/xml;q=0.7,*/*;q=0.1";
const USER_AGENT = "Mozilla/5.0 (compatible; GituasReader/1.0; +https://gituas.com)";

export const nodeTransport: Transport = (url, { timeoutMs, maxBytes }) =>
  new Promise<RawResponse>((resolve, reject) => {
    let finished = false;
    const done = (fn: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      fn();
    };
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      url,
      {
        method: "GET",
        agent: false,
        lookup: guardedLookup as unknown as http.RequestOptions["lookup"],
        headers: { "user-agent": USER_AGENT, accept: ACCEPT, "accept-encoding": "gzip, deflate, br", "accept-language": "en,ar;q=0.8,ku;q=0.7" },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return done(() => resolve({ status, headers: res.headers, body: Buffer.alloc(0), cut: false }));
        }
        const enc = String(res.headers["content-encoding"] ?? "").toLowerCase().trim();
        let stream: Readable = res;
        if (enc === "gzip" || enc === "x-gzip") stream = res.pipe(zlib.createGunzip());
        else if (enc === "deflate") stream = res.pipe(zlib.createInflate());
        else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());
        else if (enc && enc !== "identity") {
          res.destroy();
          return done(() => reject(new WebReadError("type", `encoding ${enc.slice(0, 20)}`)));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = (cut: boolean) =>
          done(() => {
            res.destroy();
            if (stream !== res) stream.destroy();
            resolve({ status, headers: res.headers, body: Buffer.concat(chunks), cut });
          });
        stream.on("data", (chunk: Buffer) => {
          if (finished) return;
          const room = maxBytes - size;
          if (chunk.length >= room) {
            chunks.push(chunk.subarray(0, Math.max(0, room)));
            size = maxBytes;
            return finish(true);
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        stream.on("end", () => finish(false));
        // A broken or truncated stream after some bytes still gives the page so far; before any byte it is a network failure.
        stream.on("error", () => (size > 0 ? finish(true) : done(() => reject(new WebReadError("network")))));
        res.on("error", () => (size > 0 ? finish(true) : done(() => reject(new WebReadError("network")))));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      done(() => reject(new WebReadError("timeout")));
    }, timeoutMs);
    req.on("error", (e: NodeJS.ErrnoException) => done(() => reject(e.code === "EBLOCKED" ? new WebReadError("blocked", "address") : new WebReadError("network", e.code))));
    req.end();
  });

// ---------------------------------------------------------------------------------------------------------------------
// From bytes to text

const header = (h: RawResponse["headers"], name: string): string => {
  const v = h[name];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** Decodes the bytes with the charset the page declares (windows-1256 for Arabic and Kurdish sites), else UTF-8. */
export function decodeBody(buf: Buffer, contentType: string): string {
  let label = "utf-8";
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) label = "utf-8";
  else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) label = "utf-16le";
  else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) label = "utf-16be";
  else {
    const fromHeader = /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1];
    const fromMeta = /<meta[^>]+charset\s*=\s*["']?([\w:.-]+)/i.exec(buf.subarray(0, 4096).toString("latin1"))?.[1];
    label = (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
  }
  const utf8 = (): string => new TextDecoder("utf-8").decode(buf);
  // Many sites say latin1 or ascii and send UTF-8: a body that is valid UTF-8 is read as UTF-8.
  if (/^(iso-8859-1|latin1|us-ascii|ascii|windows-1252)$/.test(label)) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      /* real latin1 below */
    }
  }
  try {
    return new TextDecoder(label).decode(buf);
  } catch {
    return utf8();
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", reg: "®", deg: "°", middot: "·", bull: "•", zwnj: "‌", zwj: "‍",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return " ";
      return String.fromCodePoint(code);
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

const attrsOf = (tag: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
};

function metas(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    const key = (a.property ?? a.name ?? a.itemprop ?? "").toLowerCase();
    if (key && a.content && !(key in out)) out[key] = a.content.trim();
  }
  return out;
}

const clean = (s: string): string => decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function dropBlocks(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|iframe|canvas|object|embed|select|button|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(nav|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi, " ");
}

/** Tags to readable lines: block tags end a line, the rest is dropped, entities decoded, spaces collapsed, repeated lines removed. */
function htmlToText(html: string): string {
  const s = dropBlocks(html)
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|table|section|article|blockquote|figure|figcaption|pre|dd|dt|main)\s*>/gi, "\n")
    .replace(/<(p|div|li|h[1-6]|tr|section|article|blockquote|figure|pre|dd|dt)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return tidy(decodeEntities(s));
}

function tidy(s: string): string {
  const out: string[] = [];
  for (const line of s.split(/\r?\n/)) {
    const t = line.replace(/[ \t 　]+/g, " ").trim();
    if (t && t !== out[out.length - 1]) out.push(t);
  }
  return out.join("\n");
}

/** The article text from the page's own structured data (many news sites carry the full text there), when there is one. */
function ldBody(html: string): { body: string; headline: string } {
  let body = "";
  let headline = "";
  const visit = (v: unknown, depth: number) => {
    if (depth > 6 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return void v.slice(0, 30).forEach((x) => visit(x, depth + 1));
    const o = v as Record<string, unknown>;
    if (typeof o.articleBody === "string" && o.articleBody.length > body.length) body = o.articleBody;
    if (typeof o.headline === "string" && !headline) headline = o.headline;
    for (const k of Object.keys(o).slice(0, 40)) visit(o[k], depth + 1);
  };
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      visit(JSON.parse(m[1]), 0);
    } catch {
      /* not JSON */
    }
  }
  return { body: tidy(decodeEntities(body.replace(/<[^>]+>/g, " ").replace(/\\n/g, "\n"))), headline: decodeEntities(headline).trim() };
}

export interface Extracted {
  title: string;
  description: string;
  site: string;
  published: string;
  text: string;
}

/** The title, description and main text of an HTML page: the longest <article>, else <main>, else the body. */
export function extractHtml(html: string): Extracted {
  const meta = metas(html);
  const ld = ldBody(html);
  const title = clean(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1] ?? "") || meta["og:title"] || meta["twitter:title"] || ld.headline || clean(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(html)?.[1] ?? "");
  const description = meta["og:description"] || meta.description || meta["twitter:description"] || "";
  const site = meta["og:site_name"] || meta["application-name"] || "";
  const published = meta["article:published_time"] || meta.datepublished || meta["og:updated_time"] || "";

  let text = "";
  const articles = [...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/gi)].slice(0, 12).map((m) => htmlToText(m[1]));
  const best = articles.sort((a, b) => b.length - a.length)[0] ?? "";
  if (best.length >= 300) text = best;
  if (!text) {
    const main = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(html)?.[1];
    const fromMain = main ? htmlToText(main) : "";
    if (fromMain.length >= 300) text = fromMain;
  }
  if (!text) {
    const body = /<body\b[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? html;
    text = htmlToText(body.replace(/<\/body\s*>[\s\S]*$/i, ""));
    if (best.length > text.length) text = best;
  }
  // The page's own structured article is better than a thin body.
  if (ld.body.length > Math.max(600, text.length)) text = ld.body;
  return { title: title.slice(0, 300), description: description.slice(0, 600), site: site.slice(0, 100), published: published.slice(0, 40), text };
}

/** Cuts at a line end near the limit, never in the middle of a character. */
export function cutText(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  let cut = text.slice(0, max);
  const nl = cut.lastIndexOf("\n");
  if (nl > max - 600) cut = cut.slice(0, nl);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return { text: cut, truncated: true };
}

const TEXT_TYPE = /^(text\/(html|plain|xml)|application\/(xhtml\+xml|json|ld\+json|xml|rss\+xml|atom\+xml))\b/;

export interface WebPage {
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  site: string;
  published: string;
  text: string;
  truncated: boolean;
}

/** Reads one public page: title, description and its text (up to WEB_LIMITS.textChars). Throws WebReadError. */
export async function readWebPage(input: string, deps: { transport?: Transport; now?: () => number } = {}): Promise<WebPage> {
  const transport = deps.transport ?? nodeTransport;
  const now = deps.now ?? Date.now;
  const started = now();
  let url = checkUrl(input);
  const first = url.toString();
  for (let hop = 0; hop <= WEB_LIMITS.redirects; hop++) {
    const left = WEB_LIMITS.totalMs - (now() - started);
    if (left < 500) throw new WebReadError("timeout");
    const res = await transport(url, { timeoutMs: left, maxBytes: WEB_LIMITS.maxBytes });
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      const loc = header(res.headers, "location");
      if (!loc) throw new WebReadError("http", res.status);
      url = checkUrl(loc, url);
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new WebReadError("http", res.status);

    const type = header(res.headers, "content-type").toLowerCase().trim();
    const sniffed = res.body.subarray(0, 512).toString("latin1").trimStart().startsWith("<");
    if (type ? !TEXT_TYPE.test(type) : !sniffed) throw new WebReadError("type", type.split(";")[0] || "unknown");

    const decoded = decodeBody(res.body, type);
    const html = /html|xml/.test(type) || (!type && sniffed);
    const got: Extracted = html
      ? extractHtml(decoded)
      : { title: "", description: "", site: "", published: "", text: tidy(decoded) };
    // An XML feed or a page with only a description still gives the model something to work from.
    let text = got.text;
    if (!text && got.description) text = got.description;
    if (!text.trim()) throw new WebReadError("empty");
    const cut = cutText(text, WEB_LIMITS.textChars);
    return {
      url: first,
      finalUrl: url.toString(),
      title: got.title,
      description: got.description,
      site: got.site,
      published: got.published,
      text: cut.text,
      truncated: cut.truncated || res.cut,
    };
  }
  throw new WebReadError("redirects");
}
