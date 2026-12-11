import http from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  checkUrl,
  cutText,
  decodeBody,
  extractHtml,
  guardedLookup,
  isBlockedAddress,
  nodeTransport,
  parseIPv6,
  readWebPage,
  WebReadError,
  WEB_LIMITS,
  type RawResponse,
  type Transport,
} from "@/lib/web/read-page";

const codeOf = async (p: Promise<unknown> | (() => unknown)): Promise<string> => {
  try {
    await (typeof p === "function" ? p() : p);
    return "ok";
  } catch (e) {
    return e instanceof WebReadError ? e.code : `other:${String(e)}`;
  }
};

describe("isBlockedAddress", () => {
  it("blocks every private, loopback, link-local, shared, reserved and mapped form", () => {
    const blocked = [
      "127.0.0.1", "127.1.2.3", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "169.254.0.1",
      "100.64.0.1", "100.127.255.254", "0.0.0.0", "0.1.2.3", "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.9", "224.0.0.1", "239.1.1.1", "240.0.0.1", "255.255.255.255",
      "::", "::1", "[::1]", "::ffff:10.0.0.1", "::ffff:127.0.0.1", "::ffff:a00:1", "::ffff:169.254.169.254", "::10.0.0.1", "64:ff9b::a00:1", "64:ff9b::7f00:1", "64:ff9b:1::1",
      "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1", "2001:db8::1", "2001::1", "2002:a00:1::1", "2002:7f00:1::", "0100::1",
    ];
    for (const a of blocked) expect(isBlockedAddress(a), a).toBe(true);
  });

  it("lets public addresses through, including a mapped or translated public IPv4", () => {
    const open = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "169.253.0.1", "2606:4700:4700::1111", "2a00:1450:4001::200e", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"];
    for (const a of open) expect(isBlockedAddress(a), a).toBe(false);
  });

  it("refuses what it cannot read (fail closed)", () => {
    for (const a of ["", "garbage", "1.2.3", "::g", "1:2:3:4:5:6:7:8:9", "1::2::3"]) expect(isBlockedAddress(a), a).toBe(true);
  });

  it("reads IPv6 forms", () => {
    expect(parseIPv6("::1")).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6("::ffff:10.0.0.1")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0a00, 1]);
    expect(parseIPv6("2001:db8::ff00:42:8329")).toEqual([0x2001, 0xdb8, 0, 0, 0, 0xff00, 0x42, 0x8329]);
    expect(parseIPv6("1.2.3.4")).toBeNull();
  });
});

describe("checkUrl", () => {
  it("accepts a public http or https address, and gives a bare name https", () => {
    expect(checkUrl("https://example.com/a?b=1").hostname).toBe("example.com");
    expect(checkUrl("http://example.com:80/").port).toBe("");
    expect(checkUrl("example.com/news/1").toString()).toBe("https://example.com/news/1");
    expect(checkUrl("https://sputnikarabic.ae/20261211/x.html").hostname).toBe("sputnikarabic.ae");
    expect(checkUrl("https://مثال.com/x").hostname).toMatch(/xn--/);
  });

  it("refuses every private way of writing an address (IPv4 in decimal, hex and octal, IPv6, mapped, metadata, names)", async () => {
    const bad = [
      "http://127.0.0.1/", "http://127.0.0.1:80/", "http://10.0.0.5/admin", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "http://[::ffff:a00:1]/",
      "http://2130706433/", "http://0x7f000001/", "http://0x7f.0.0.1/", "http://0177.0.0.1/", "http://127.1/", "http://localhost/", "http://LOCALHOST./", "http://app.localhost/",
      "http://intranet/", "http://metadata/", "http://printer.local/", "http://db.internal/", "http://[fd00::1]/", "http://192.168.0.1/", "http://0.0.0.0/", "http://[fe80::1]/",
      "http://100.100.100.200/latest/meta-data", "http://[64:ff9b::a9fe:a9fe]/",
    ];
    for (const u of bad) expect(await codeOf(() => checkUrl(u)), u).toBe("blocked");
  });

  it("refuses other schemes, ports and credentials", async () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com/a", "gopher://example.com/", "javascript:alert(1)", "https://example.com:8080/", "https://example.com:22/", "https://user:pass@example.com/", "https://user@example.com/"]) {
      expect(["blocked", "bad_url"], u).toContain(await codeOf(() => checkUrl(u)));
    }
    expect(await codeOf(() => checkUrl(""))).toBe("bad_url");
    expect(await codeOf(() => checkUrl("http://"))).toBe("bad_url");
  });

  it("checks a redirect target against the same rules (relative and absolute)", async () => {
    const base = new URL("https://example.com/a/b");
    expect(checkUrl("/c", base).toString()).toBe("https://example.com/c");
    expect(await codeOf(() => checkUrl("http://169.254.169.254/", base))).toBe("blocked");
    expect(await codeOf(() => checkUrl("//127.0.0.1/x", base))).toBe("blocked");
  });
});

describe("guardedLookup (the check at connect time)", () => {
  const resolver = (addresses: Array<{ address: string; family: number }>) =>
    ((_h: string, _o: unknown, cb: (e: null, a: unknown) => void) => cb(null, addresses)) as never;
  const run = (addresses: Array<{ address: string; family: number }>, all: boolean) =>
    new Promise<{ err: NodeJS.ErrnoException | null; address: unknown; family?: number }>((resolve) =>
      guardedLookup("news.example", { all }, (err, address, family) => resolve({ err, address, family }), resolver(addresses)),
    );

  it("rejects a name that resolves to a private address (DNS rebinding), even when one of its answers is public", async () => {
    expect((await run([{ address: "10.0.0.7", family: 4 }], false)).err?.code).toBe("EBLOCKED");
    expect((await run([{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }], true)).err?.code).toBe("EBLOCKED");
    expect((await run([{ address: "::ffff:169.254.169.254", family: 6 }], false)).err?.code).toBe("EBLOCKED");
    expect((await run([], false)).err?.code).toBe("EBLOCKED");
  });

  it("gives public answers in the form the caller asked for", async () => {
    const one = await run([{ address: "93.184.216.34", family: 4 }], false);
    expect(one.err).toBeNull();
    expect(one.address).toBe("93.184.216.34");
    expect(one.family).toBe(4);
    const all = await run([{ address: "93.184.216.34", family: 4 }, { address: "2606:2800::1", family: 6 }], true);
    expect(all.address).toEqual([{ address: "93.184.216.34", family: 4 }, { address: "2606:2800::1", family: 6 }]);
  });
});

describe("decodeBody", () => {
  it("reads UTF-8, a declared windows-1256 page and a charset declared in the page", () => {
    expect(decodeBody(Buffer.from("خەبەر ڕێکخراو", "utf8"), "text/html; charset=utf-8")).toBe("خەبەر ڕێکخراو");
    const arabic1256 = Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]); // مرحبا
    expect(decodeBody(arabic1256, "text/html; charset=windows-1256")).toBe("مرحبا");
    const meta = Buffer.concat([Buffer.from('<html><head><meta charset="windows-1256"></head><body>'), arabic1256]);
    expect(decodeBody(meta, "text/html")).toContain("مرحبا");
  });

  it("reads UTF-8 that a site wrongly labels latin1, and a BOM", () => {
    expect(decodeBody(Buffer.from("خبر", "utf8"), "text/html; charset=iso-8859-1")).toBe("خبر");
    expect(decodeBody(Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69]), "text/plain")).toContain("hi");
  });

  it("falls back to UTF-8 for a charset it does not know", () => {
    expect(decodeBody(Buffer.from("ok"), "text/html; charset=nonsense-9")).toBe("ok");
  });
});

const ARTICLE = `<!doctype html><html><head><title>Sputnik &amp; the news</title>
<meta property="og:site_name" content="Sputnik"><meta name="description" content="A short description"><meta property="article:published_time" content="2026-12-11T10:00:00Z">
<script>var junk = "SCRIPT-JUNK";</script><style>.x{color:red}</style></head>
<body><nav>Menu NAV-JUNK</nav><header>Top bar</header>
<article><h1>The headline</h1><p>${"First paragraph with real facts about the case. ".repeat(8)}</p><p>Second paragraph &quot;quoted&quot; &#1582;&#1576;&#1585; &#x41;.</p>
<p>Line one<br>Line two</p><form><input> FORM-JUNK</form><aside>related ASIDE-JUNK</aside></article>
<footer>Footer FOOTER-JUNK</footer></body></html>`;

describe("extractHtml", () => {
  it("returns the title, description, site, date and the article text without scripts, menus, forms and footers", () => {
    const x = extractHtml(ARTICLE);
    expect(x.title).toBe("Sputnik & the news");
    expect(x.description).toBe("A short description");
    expect(x.site).toBe("Sputnik");
    expect(x.published).toBe("2026-12-11T10:00:00Z");
    expect(x.text).toContain("The headline");
    expect(x.text).toContain("First paragraph with real facts");
    expect(x.text).toContain('Second paragraph "quoted" خبر A.');
    expect(x.text).toContain("Line one\nLine two");
    for (const junk of ["SCRIPT-JUNK", "NAV-JUNK", "FORM-JUNK", "ASIDE-JUNK", "FOOTER-JUNK", "color:red", "<p>"]) expect(x.text, junk).not.toContain(junk);
  });

  it("falls back to the body when there is no article, and keeps Sorani letters and the zero-width joiner", () => {
    const body = `<html><body><div>${"ڕووداوەکە لە هەولێر ڕوویدا. ".repeat(3)}</div><p>گۆڕانکاری‌یەکان</p></body></html>`;
    const x = extractHtml(body);
    expect(x.text).toContain("ڕووداوەکە لە هەولێر");
    expect(x.text).toContain("گۆڕانکاری‌یەکان");
  });

  it("uses the page's structured article when the visible body is thin", () => {
    const ld = { "@type": "NewsArticle", headline: "From JSON-LD", articleBody: "Full body from structured data. ".repeat(40) };
    const html = `<html><head><title>T</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><div id="app"></div></body></html>`;
    const x = extractHtml(html);
    expect(x.text).toContain("Full body from structured data.");
    expect(x.text.length).toBeGreaterThan(600);
  });

  it("gives an empty text for a page with nothing readable", () => {
    expect(extractHtml("<html><head><title>x</title></head><body><script>1</script></body></html>").text).toBe("");
  });
});

describe("cutText", () => {
  it("cuts near the limit at a line end and never in the middle of a character", () => {
    const text = `${"line of words ".repeat(20)}\n`.repeat(30);
    const c = cutText(text, 1000);
    expect(c.truncated).toBe(true);
    expect(c.text.length).toBeLessThanOrEqual(1000);
    const emoji = cutText("a".repeat(9) + "😀".repeat(5), 10);
    expect(emoji.text.charCodeAt(emoji.text.length - 1)).not.toBeGreaterThanOrEqual(0xd800);
    expect(cutText("short", 100)).toEqual({ text: "short", truncated: false });
  });
});

const page = (body: string | Buffer, type = "text/html; charset=utf-8", status = 200, extra: Record<string, string> = {}): RawResponse => ({
  status,
  headers: { "content-type": type, ...extra },
  body: Buffer.isBuffer(body) ? body : Buffer.from(body),
  cut: false,
});

describe("readWebPage", () => {
  it("reads a page, reports the final address and marks a long page as cut", async () => {
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(url.toString());
      return page(ARTICLE);
    };
    const r = await readWebPage("example.com/a", { transport });
    expect(calls).toEqual(["https://example.com/a"]);
    expect(r.title).toBe("Sputnik & the news");
    expect(r.truncated).toBe(false);

    const long = `<html><body><article>${"<p>" + "word ".repeat(100) + "</p>".repeat(1)}`.repeat(1) + "<p>" + "more words here. ".repeat(2000) + "</p></article></body></html>";
    const big = await readWebPage("https://example.com/long", { transport: async () => page(long) });
    expect(big.truncated).toBe(true);
    expect(big.text.length).toBeLessThanOrEqual(WEB_LIMITS.textChars);
  });

  it("follows redirects by hand and checks every hop", async () => {
    const hops: string[] = [];
    const transport: Transport = async (url) => {
      hops.push(url.toString());
      if (url.pathname === "/old") return page("", "text/html", 301, { location: "/new" });
      return page(ARTICLE);
    };
    const r = await readWebPage("https://example.com/old", { transport });
    expect(hops).toEqual(["https://example.com/old", "https://example.com/new"]);
    expect(r.finalUrl).toBe("https://example.com/new");

    // A redirect into a private network is refused before it is requested.
    for (const target of ["http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:80/", "http://[::1]/", "http://10.1.1.1/", "file:///etc/passwd", "http://localhost/"]) {
      const seen: string[] = [];
      const evil: Transport = async (url) => {
        seen.push(url.toString());
        return page("", "text/html", 302, { location: target });
      };
      expect(await codeOf(readWebPage("https://example.com/x", { transport: evil })), target).toBe("blocked");
      expect(seen, target).toEqual(["https://example.com/x"]);
    }
  });

  it("stops after four redirects", async () => {
    let n = 0;
    const loop: Transport = async () => page("", "text/html", 302, { location: `/r${++n}` });
    expect(await codeOf(readWebPage("https://example.com/", { transport: loop }))).toBe("redirects");
    expect(n).toBe(WEB_LIMITS.redirects + 1);
  });

  it("refuses an address that is private before any request is made", async () => {
    let called = false;
    const transport: Transport = async () => ((called = true), page(ARTICLE));
    expect(await codeOf(readWebPage("http://2130706433/", { transport }))).toBe("blocked");
    expect(called).toBe(false);
  });

  it("names the failure: status, file type, empty page, no redirect target", async () => {
    expect(await codeOf(readWebPage("https://example.com/", { transport: async () => page("no", "text/html", 403) }))).toBe("http");
    expect(await codeOf(readWebPage("https://example.com/", { transport: async () => page("x", "image/png") }))).toBe("type");
    expect(await codeOf(readWebPage("https://example.com/", { transport: async () => page("%PDF-1.4", "application/pdf") }))).toBe("type");
    expect(await codeOf(readWebPage("https://example.com/", { transport: async () => page("<html><body><script>1</script></body></html>") }))).toBe("empty");
    expect(await codeOf(readWebPage("https://example.com/", { transport: async () => page("", "text/html", 302) }))).toBe("http");
  });

  it("reads plain text, JSON and a page without a content type, and a windows-1256 page", async () => {
    const plain = await readWebPage("https://example.com/a.txt", { transport: async () => page("Line one\n\nLine two", "text/plain") });
    expect(plain.text).toBe("Line one\nLine two");
    const json = await readWebPage("https://example.com/a.json", { transport: async () => page('{"a":1}', "application/json") });
    expect(json.text).toBe('{"a":1}');
    const none = await readWebPage("https://example.com/", { transport: async () => ({ status: 200, headers: {}, body: Buffer.from(ARTICLE), cut: false }) });
    expect(none.title).toBe("Sputnik & the news");
    const ar = Buffer.concat([Buffer.from("<html><body><p>"), Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]), Buffer.from("</p></body></html>")]);
    const decoded = await readWebPage("https://example.com/ar", { transport: async () => page(ar, "text/html; charset=windows-1256") });
    expect(decoded.text).toBe("مرحبا");
  });

  it("gives up when the whole read takes longer than the limit", async () => {
    let t = 0;
    const transport: Transport = async () => {
      t += WEB_LIMITS.totalMs - 100;
      return page("", "text/html", 302, { location: "/b" });
    };
    expect(await codeOf(readWebPage("https://example.com/", { transport, now: () => t }))).toBe("timeout");
  });

  it("marks a read that hit the size limit as cut", async () => {
    const r = await readWebPage("https://example.com/", { transport: async () => ({ ...page(ARTICLE), cut: true }) });
    expect(r.truncated).toBe(true);
  });
});

describe("nodeTransport (a real local server; the connection layer, not the address rules)", () => {
  const big = `<html><body><article>${"<p>" + "x".repeat(1000) + "</p>".repeat(1)}</article></body></html>`.repeat(1);
  let server: http.Server;
  let base = "";
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const path = req.url ?? "/";
      if (path === "/plain") {
        res.setHeader("content-type", "text/html");
        return void res.end(ARTICLE);
      }
      if (path === "/gzip") {
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
        return void res.end(zlib.gzipSync(ARTICLE));
      }
      if (path === "/br") {
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "br" });
        return void res.end(zlib.brotliCompressSync(ARTICLE));
      }
      if (path === "/bomb") {
        // A few kilobytes that expand to 20 MB.
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
        return void res.end(zlib.gzipSync(Buffer.alloc(20_000_000, 0x61)));
      }
      if (path === "/huge") {
        res.writeHead(200, { "content-type": "text/html" });
        const chunk = Buffer.alloc(100_000, 0x62);
        let n = 0;
        const send = () => {
          while (n++ < 60) if (!res.write(chunk)) return void res.once("drain", send);
          res.end();
        };
        return void send();
      }
      if (path === "/redirect") {
        res.writeHead(302, { location: "/plain" });
        return void res.end();
      }
      if (path === "/slow") return; // never answers
      if (path === "/weird") {
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "zstd" });
        return void res.end("x");
      }
      res.writeHead(404);
      res.end(big);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  const get = (path: string, o: { timeoutMs?: number; maxBytes?: number } = {}) => nodeTransport(new URL(base + path), { timeoutMs: o.timeoutMs ?? 5000, maxBytes: o.maxBytes ?? WEB_LIMITS.maxBytes });

  it("reads plain, gzip and brotli bodies", async () => {
    for (const p of ["/plain", "/gzip", "/br"]) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
      expect(r.body.toString(), p).toBe(ARTICLE);
      expect(r.cut, p).toBe(false);
    }
  });

  it("returns a redirect without a body and a missing page with its status", async () => {
    const r = await get("/redirect");
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe("/plain");
    expect((await get("/nothing")).status).toBe(404);
  });

  it("stops at the size limit, counted on the decoded bytes (a compressed bomb and a huge page)", async () => {
    const bomb = await get("/bomb", { maxBytes: 100_000 });
    expect(bomb.cut).toBe(true);
    expect(bomb.body.length).toBe(100_000);
    const huge = await get("/huge", { maxBytes: 1_500_000 });
    expect(huge.cut).toBe(true);
    expect(huge.body.length).toBe(1_500_000);
  });

  it("times out on a server that never answers, and refuses an encoding it cannot read", async () => {
    expect(await codeOf(get("/slow", { timeoutMs: 300 }))).toBe("timeout");
    expect(await codeOf(get("/weird"))).toBe("type");
  });

  it("never connects to a name that resolves to a private address (localhost resolves to loopback)", async () => {
    const port = new URL(base).port;
    expect(await codeOf(nodeTransport(new URL(`http://localhost:${port}/plain`), { timeoutMs: 3000, maxBytes: 1000 }))).toBe("blocked");
  });
});
