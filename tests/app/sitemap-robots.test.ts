import { beforeEach, describe, expect, it, vi } from "vitest";

let host = "gituas.com";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host }) }));

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { guideSlugs } from "@/lib/site/content";
import { pageLangs } from "@/lib/site/coverage";
import type { SitePath } from "@/lib/site/langs";
import { SITE_PAGES } from "@/lib/site/pages";

beforeEach(() => {
  host = "gituas.com";
});

describe("sitemap and robots by host", () => {
  it("gituas.com lists every registered page and guide in each language it has, plus 9 legal pages, and a general robots rule first", async () => {
    const paths = [...SITE_PAGES.map((p) => p.path), ...guideSlugs().map((s): SitePath => `/guides/${s}`)];
    expect((await sitemap()).length).toBe(paths.reduce((n, p) => n + pageLangs(p).length, 0) + 9);
    const r = await robots();
    expect((r.rules as { allow: unknown }[])[0].allow).toBe("/");
  });
});
