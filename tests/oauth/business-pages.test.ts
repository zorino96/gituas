import { describe, expect, it } from "vitest";
import { fetchBusinessPages, fetchTickedPages } from "@/lib/oauth/flow";

const res = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe("Pages reached through a business portfolio", () => {
  it("lists owned and client Pages of each business, with tokens only", async () => {
    const f = (async (url: string) => {
      if (url.includes("/me/businesses")) return res({ data: [{ id: "b1" }] });
      if (url.includes("/b1/owned_pages")) return res({ data: [{ id: "p1", name: "Shop", access_token: "t1" }, { id: "p2", name: "No token" }] });
      if (url.includes("/b1/client_pages")) return res({ data: [{ id: "p3", name: "", access_token: "t3" }] });
      return res({}, false);
    }) as unknown as typeof fetch;
    expect(await fetchBusinessPages("u", f)).toEqual([
      { id: "p1", name: "Shop", access_token: "t1" },
      { id: "p3", name: "p3", access_token: "t3" },
    ]);
  });

  it("gives nothing when business_management is not granted", async () => {
    const f = (async () => res({ error: { message: "(#200) Requires business_management" } }, false)) as unknown as typeof fetch;
    expect(await fetchBusinessPages("u", f)).toEqual([]);
  });
});

describe("Pages the person ticked that /me/accounts leaves out", () => {
  const scopes = (ids?: unknown) => [{ scope: "pages_messaging", target_ids: ["99"] }, { scope: "pages_show_list", ...(ids ? { target_ids: ids } : {}) }];

  it("reads each ticked Page by its id and keeps only the ones that answer with a Page token", async () => {
    const f = (async (url: string) => {
      if (url.includes("/11?")) return res({ id: "11", name: "Shop", access_token: "t11" });
      if (url.includes("/12?")) return res({ id: "12", name: "No token" });
      return res({ error: {} }, false);
    }) as unknown as typeof fetch;
    expect(await fetchTickedPages("u", scopes(["11", "12", "13"]), f)).toEqual([{ id: "11", name: "Shop", access_token: "t11" }]);
  });

  it("calls nothing when Facebook names no Page, and never puts a strange id in an address", async () => {
    let calls = 0;
    const f = (async () => (calls++, res({}))) as unknown as typeof fetch;
    expect(await fetchTickedPages("u", scopes(), f)).toEqual([]);
    expect(await fetchTickedPages("u", null, f)).toEqual([]);
    expect(await fetchTickedPages("u", scopes(["me/accounts"]), f)).toEqual([]);
    expect(calls).toBe(0);
  });
});
