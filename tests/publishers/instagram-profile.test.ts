import { afterEach, describe, expect, it, vi } from "vitest";

const cred = vi.hoisted(() => ({ value: { token: "IG_TOKEN", igUserId: "IG_USER" } as { token: string; igUserId: string } | null }));
vi.mock("@/lib/publishers/instagram", () => ({
  V: "https://graph.test/v1",
  getIgCred: vi.fn(async () => cred.value),
}));

import { loadIceBreakers, loadPersistentMenu, saveIceBreakers, savePersistentMenu } from "@/lib/publishers/instagram-profile";

type Call = { url: URL; method: string; body: unknown };

function stubGraph(reply: (c: Call) => Response) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (u: string, init?: RequestInit) => {
    const c: Call = {
      url: new URL(u),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(c);
    return reply(c);
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const ok = () => new Response(JSON.stringify({ success: true }), { status: 200 });

afterEach(() => {
  vi.unstubAllGlobals();
  cred.value = { token: "IG_TOKEN", igUserId: "IG_USER" };
});

describe("saveIceBreakers", () => {
  it("re-subscribes to postbacks, then posts the questions to the account's messenger profile", async () => {
    const calls = stubGraph(ok);
    const r = await saveIceBreakers("T1", [{ question: "Price?", payload: "gt:price:en" }]);
    expect(r).toEqual({ ok: true, data: [{ question: "Price?", payload: "gt:price:en" }] });

    expect(calls.map((c) => [c.method, c.url.pathname])).toEqual([
      ["POST", "/v1/me/subscribed_apps"],
      ["POST", "/v1/IG_USER/messenger_profile"],
    ]);
    expect(calls[0].url.searchParams.get("subscribed_fields")).toBe("comments,messages,messaging_postbacks");
    expect(calls[1].url.searchParams.get("access_token")).toBe("IG_TOKEN");
    expect(calls[1].body).toEqual({ platform: "instagram", ice_breakers: [{ call_to_actions: [{ question: "Price?", payload: "gt:price:en" }] }] });
  });

  it("removes the ice breakers with a DELETE when the list is empty", async () => {
    const calls = stubGraph(ok);
    const r = await saveIceBreakers("T1", []);
    expect(r).toEqual({ ok: true, data: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].url.pathname).toBe("/v1/me/messenger_profile");
    expect(calls[0].body).toEqual({ fields: ["ice_breakers"] });
  });

  it("refuses five questions before any call is made", async () => {
    const calls = stubGraph(ok);
    const rows = ["a", "b", "c", "d", "e"].map((q) => ({ question: q }));
    expect(await saveIceBreakers("T1", rows)).toEqual({ ok: false, error: "ice breakers: too_many" });
    expect(calls).toHaveLength(0);
  });

  it("says the account is not connected when there is no token, and calls nothing", async () => {
    const calls = stubGraph(ok);
    cred.value = null;
    expect(await saveIceBreakers("T1", [{ question: "Price?" }])).toEqual({
      ok: false,
      error: "Instagram not connected (or token expired — reconnect)",
    });
    expect(calls).toHaveLength(0);
  });

  it("returns the Graph error with its status and still saves nothing when Meta refuses", async () => {
    stubGraph((c) =>
      c.url.pathname.endsWith("subscribed_apps")
        ? ok()
        : new Response(JSON.stringify({ error: { code: 100, message: "bad" } }), { status: 400 }),
    );
    const r = await saveIceBreakers("T1", [{ question: "Price?" }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^IG save ice breakers 400: .*bad/);
  });

  it("still saves when the postback subscription fails (best effort)", async () => {
    stubGraph((c) => (c.url.pathname.endsWith("subscribed_apps") ? new Response("{}", { status: 403 }) : ok()));
    expect((await saveIceBreakers("T1", [{ question: "Price?" }])).ok).toBe(true);
  });
});

describe("loadIceBreakers", () => {
  it("reads the questions a GET returns", async () => {
    const calls = stubGraph(
      () => new Response(JSON.stringify({ data: [{ ice_breakers: [{ call_to_actions: [{ question: "Delivery?", payload: "gt:delivery:ckb" }] }] }] }), { status: 200 }),
    );
    expect(await loadIceBreakers("T1")).toEqual({ ok: true, data: [{ question: "Delivery?", payload: "gt:delivery:ckb" }] });
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url.searchParams.get("fields")).toBe("ice_breakers");
  });
});

describe("persistent menu", () => {
  it("posts a menu with postback and web link items", async () => {
    const calls = stubGraph(ok);
    const r = await savePersistentMenu("T1", [
      { type: "postback", title: "Price", payload: "gt:price:en" },
      { type: "web_url", title: "Shop", url: "https://gituas.com" },
    ]);
    expect(r.ok).toBe(true);
    const post = calls.find((c) => c.method === "POST" && c.url.pathname.endsWith("/messenger_profile"));
    expect(post?.url.pathname).toBe("/v1/me/messenger_profile");
    expect(post?.body).toEqual({
      platform: "instagram",
      persistent_menu: [
        {
          locale: "default",
          call_to_actions: [
            { type: "postback", title: "Price", payload: "gt:price:en" },
            { type: "web_url", title: "Shop", url: "https://gituas.com" },
          ],
        },
      ],
    });
  });

  it("removes the menu with a DELETE when the list is empty", async () => {
    const calls = stubGraph(ok);
    expect(await savePersistentMenu("T1", [])).toEqual({ ok: true, data: [] });
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].body).toEqual({ fields: ["persistent_menu"] });
  });

  it("refuses a web link without https before any call", async () => {
    const calls = stubGraph(ok);
    expect(await savePersistentMenu("T1", [{ type: "web_url", title: "Shop", url: "http://gituas.com" }])).toEqual({
      ok: false,
      error: "menu: bad_url",
    });
    expect(calls).toHaveLength(0);
  });

  it("reads the menu back", async () => {
    stubGraph(() => new Response(JSON.stringify({ data: [{ persistent_menu: [{ locale: "default", call_to_actions: [{ type: "postback", title: "Price", payload: "P" }] }] }] }), { status: 200 }));
    expect(await loadPersistentMenu("T1")).toEqual({ ok: true, data: [{ type: "postback", title: "Price", payload: "P" }] });
  });
});
