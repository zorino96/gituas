import { beforeEach, describe, expect, it, vi } from "vitest";

let host = "gituas.com";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host }) }));

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { guideSlugs } from "@/lib/site/content";
import { SITE_PAGES } from "@/lib/site/pages";

beforeEach(() => {
  host = "gituas.com";
});

describe("sitemap and robots by host", () => {
  it("gituas.com lists every registered page and guide in three languages plus 9 legal pages, and a general robots rule first", async () => {
    expect((await sitemap()).length).toBe((SITE_PAGES.length + guideSlugs().length) * 3 + 9);
    const r = await robots();
    expect((r.rules as { allow: unknown }[])[0].allow).toBe("/");
  });
});
