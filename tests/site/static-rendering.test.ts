import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// The public website is built once and served from the cache (SSG with revalidate). One request-time read anywhere in its
// tree (cookies(), headers(), auth()) turns every page into a server render on each visit with no cache headers. This was
// the case until 2026-12-09: src/app/not-found.tsx read the language cookie, and the root layout's not-found slot is part
// of every page's tree. Keep these files free of request reads.
const root = process.cwd();
const REQUEST_READS = /from ["']next\/headers["']|\bcookies\(\)|\bheaders\(\)|\bauth\(\)|\bconnection\(\)|unstable_noStore|export const dynamic = ["']force-dynamic["']/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|jsx?)$/.test(p) ? [p] : [];
  });
}

describe("the public website stays statically rendered", () => {
  const shared = ["src/app/layout.tsx", "src/app/providers.tsx", "src/app/not-found.tsx", "src/app/not-found-screen.tsx", "src/app/global-error.tsx", "src/app/error.tsx"];
  const site = files(path.join(root, "src/app/(site)")).map((f) => path.relative(root, f));

  it.each([...shared, ...site])("%s reads nothing from the request", (file) => {
    const text = readFileSync(path.join(root, file), "utf8");
    expect(text).not.toMatch(REQUEST_READS);
  });

  it("every page of the website sets a one-hour revalidation and knows its languages at build time", () => {
    for (const f of site.filter((x) => /page\.tsx$/.test(x))) {
      const text = readFileSync(path.join(root, f), "utf8");
      expect(text, f).toMatch(/export const revalidate = 3600/);
      expect(text, f).toMatch(/generateStaticParams/);
    }
  });
});
