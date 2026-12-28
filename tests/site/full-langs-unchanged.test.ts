// The English, Kurdish and Arabic pages must stay byte for byte as they are while Spanish and Portuguese are added.
// fixtures/full-langs.json holds a hash of each rendered page (with its head data), taken before that work began.
// A real change to these pages renews it: SITE_SNAPSHOT=write. To see what moved, SITE_SNAPSHOT_DUMP=<folder> writes
// every page out, so a run before and a run after can be compared.
// Publishing a partial language adds its links to these pages (partial-langs.test.ts checks those), so this test
// renders them with none published: it goes on catching every other change.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ path: "/en" }));

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/app/app/data", () => ({}));
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), usePathname: () => route.path }));

import * as about from "@/app/(site)/[lang]/about/page";
import * as connectAi from "@/app/(site)/[lang]/connect-ai/page";
import * as guide from "@/app/(site)/[lang]/guides/[slug]/page";
import * as mcpPlatform from "@/app/(site)/[lang]/mcp/[platform]/page";
import * as mcpHub from "@/app/(site)/[lang]/mcp/page";
import * as home from "@/app/(site)/[lang]/page";
import * as pricing from "@/app/(site)/[lang]/pricing/page";
import { SiteFrame } from "@/app/(site)/_components/site-frame";
import { LIVE_LANGS, PARTIAL_PAGES } from "@/lib/site/coverage";
import { PARTIAL_LANGS, SITE_LANGS, type PublicLang, type SiteLang, type SitePath } from "@/lib/site/langs";

for (const lang of PARTIAL_LANGS) (PARTIAL_PAGES[lang] as Set<SitePath>).clear();
(LIVE_LANGS as PublicLang[]).splice(SITE_LANGS.length);

const FIXTURE = path.join(__dirname, "fixtures", "full-langs.json");

type Route = { default: (p: never) => Promise<unknown>; generateMetadata: (p: never) => Promise<unknown> };

const PAGES: [string, Route, Record<string, string>][] = [
  ["home", home, {}],
  ["pricing", pricing, {}],
  ["mcp", mcpHub, {}],
  ["mcp/instagram", mcpPlatform, { platform: "instagram" }],
  ["guides/reply-to-instagram-comments-with-claude", guide, { slug: "reply-to-instagram-comments-with-claude" }],
  ["connect-ai", connectAi, {}],
  ["about", about, {}],
];

const html = (v: unknown) => renderToStaticMarkup(v as Parameters<typeof renderToStaticMarkup>[0]);

async function render(lang: SiteLang): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, page, extra] of PAGES) {
    const props = { params: Promise.resolve({ lang, ...extra }) } as never;
    out[`${lang} ${name}`] = `${JSON.stringify(await page.generateMetadata(props))}\n${html(await page.default(props))}`;
  }
  // The header and footer every page sits in, with the language switch as it shows on one page.
  route.path = `/${lang}/pricing`;
  out[`${lang} frame`] = html(createElement(SiteFrame, { lang, children: "x" }));
  return out;
}

const hash = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 32);

describe("the pages in the three full languages", () => {
  it("renders them exactly as before the partial languages", async () => {
    const pages: Record<string, string> = {};
    for (const lang of SITE_LANGS) Object.assign(pages, await render(lang));
    const dump = process.env.SITE_SNAPSHOT_DUMP;
    if (dump) {
      mkdirSync(dump, { recursive: true });
      for (const [name, text] of Object.entries(pages)) writeFileSync(path.join(dump, `${name.replace(/[ /]/g, "_")}.html`), text);
    }
    const now = Object.fromEntries(Object.entries(pages).map(([name, text]) => [name, hash(text)]));
    if (process.env.SITE_SNAPSHOT === "write") writeFileSync(FIXTURE, `${JSON.stringify(now, null, 2)}\n`);
    expect(now).toEqual(JSON.parse(readFileSync(FIXTURE, "utf8")));
  });
});
