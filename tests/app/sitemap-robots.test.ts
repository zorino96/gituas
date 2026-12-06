import { beforeEach, describe, expect, it, vi } from "vitest";

let host = "gituas.com";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host }) }));

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

beforeEach(() => {
  host = "gituas.com";
});

describe("sitemap and robots by host", () => {
  it("gituas.com keeps 39 sitemap URLs (33 + 6 translated legal pages) and plain robots", async () => {
    expect((await sitemap()).length).toBe(39);
    const r = await robots();
    expect((r.rules as { allow: unknown }[])[0].allow).toBe("/");
  });
  it("hawalnoos.com lists its public pages", async () => {
    host = "hawalnoos.com";
    const urls = (await sitemap()).map((e) => e.url.replace("https://hawalnoos.com", ""));
    expect(urls).toEqual(["/", "/welcome", "/newsroom/guide", "/privacy", "/terms"]);
  });
  it("hawalnoos.com robots allows the guide but not other /newsroom/", async () => {
    host = "hawalnoos.com";
    const rule = (await robots()).rules as { allow: string[]; disallow: string[] }[];
    expect(rule[0].allow).toContain("/newsroom/guide");
    expect(rule[0].disallow).toContain("/newsroom/");
  });
});
