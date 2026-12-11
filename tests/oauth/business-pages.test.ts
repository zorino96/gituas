import { describe, expect, it } from "vitest";
import { fetchBusinessPages } from "@/lib/oauth/flow";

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
