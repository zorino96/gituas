// Tells Bing, and through it ChatGPT search and Copilot, which pages changed (IndexNow: https://www.indexnow.org).
//
// Run it right after `railway up` has gone live (never from the build: the new version is not live yet then):
//
//   npm run indexnow                    pages whose sitemap lastmod is from the last 2 days
//   npm run indexnow -- --since 2026-12-01
//   npm run indexnow -- --all           every page in the sitemap
//   npm run indexnow -- --dry           print what would be sent, send nothing
//
// The key is public by design: it is the same text the site serves at /<key>.txt (public/44377015890e698134f5b8d178a97bd1.txt),
// which is how IndexNow checks that the site's owner sent the request.

const HOST = "gituas.com";
const KEY = "44377015890e698134f5b8d178a97bd1";
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const SITEMAP = `https://${HOST}/sitemap.xml`;
const ENDPOINT = "https://api.indexnow.org/indexnow";

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes("--all");
  const dry = args.includes("--dry");
  const sinceIdx = args.indexOf("--since");
  const defaultSince = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const since = sinceIdx >= 0 ? args[sinceIdx + 1] : defaultSince;
  if (!all && !/^\d{4}-\d{2}-\d{2}/.test(since ?? "")) {
    console.error("--since needs a date like 2026-12-01");
    process.exitCode = 1;
    return;
  }

  const res = await fetch(SITEMAP, { headers: { "user-agent": "gituas-indexnow/1.0" } });
  if (!res.ok) {
    console.error(`Could not read ${SITEMAP}: HTTP ${res.status}`);
    { process.exitCode = 1; return; }
  }
  const xml = await res.text();
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => ({
    loc: m[1].match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim(),
    lastmod: m[1].match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim(),
  }));
  // Only our own pages; a page without a lastmod is sent (better one extra ping than a missed change).
  const urlList = entries.filter((e) => e.loc?.startsWith(`https://${HOST}/`) && (all || !e.lastmod || e.lastmod.slice(0, 10) >= since)).map((e) => e.loc);

  console.log(`${entries.length} URLs in the sitemap, ${urlList.length} to send${all ? " (all)" : ` (lastmod from ${since})`}.`);
  if (urlList.length === 0) return;
  if (dry) {
    console.log(urlList.join("\n"));
    return;
  }

  const post = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList }),
  });
  // 200 = received, 202 = received and the key will be checked; both are fine. 422 or 403 mean the key file or the host did not match.
  console.log(`IndexNow answered HTTP ${post.status} ${post.statusText}`);
  process.exitCode = post.status === 200 || post.status === 202 ? 0 : 1;

}

await main();
