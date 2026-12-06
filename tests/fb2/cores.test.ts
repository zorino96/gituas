import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// OC-3-FB cores over a mocked Graph: what is sent (path, method, body) and what is refused before anything is sent.

const h = vi.hoisted(() => ({ cred: { id: "c1", pageId: "100", token: "tok", scopes: [] as string[] } as null | { id: string; pageId: string; token: string; scopes: string[] }, ig: { igUserId: "17", token: "igtok" } as null | { igUserId: string; token: string } }));
vi.mock("@/lib/publishers/facebook", () => ({ FB_V: "https://graph.test/v25.0", loadFbCred: async () => h.cred }));
vi.mock("@/lib/publishers/instagram", () => ({ V: "https://ig.test/v25.0", getIgCred: async () => h.ig }));

import { DAYS, deletePagePost, editPageComment, editPagePost, explainEditError, fetchPageInfo, hoursBody, isOwnPostId, likePageComment, pageInfoFields, publishGeoPost, setPageBlock, updatePageInfo, commentAuthor } from "@/lib/publishers/facebook-manage";
import { loadMessengerProfile, profileBody, saveMessengerProfile } from "@/lib/publishers/messenger-profile";
import { sendSenderAction } from "@/lib/publishers/message-signals";

const real = globalThis.fetch;
let calls: { url: string; init?: RequestInit; body: any }[];
function reply(...answers: { status?: number; body: unknown }[]) {
  let i = 0;
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const a = answers[Math.min(i++, answers.length - 1)] ?? { body: {} };
    const raw = typeof init?.body === "string" ? init.body : "";
    let body: any = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      body = Object.fromEntries(new URLSearchParams(raw));
    }
    calls.push({ url: String(url), init, body });
    const status = a.status ?? 200;
    return { ok: status < 400, status, json: async () => a.body } as Response;
  }) as unknown as typeof fetch;
}
beforeEach(() => {
  calls = [];
  h.cred = { id: "c1", pageId: "100", token: "tok", scopes: [] };
  h.ig = { igUserId: "17", token: "igtok" };
});
afterEach(() => {
  globalThis.fetch = real;
});

describe("edit and delete a post (G-48)", () => {
  it("only touches this Page's own posts and sends nothing otherwise", async () => {
    reply({ body: { success: true } });
    expect(isOwnPostId({ pageId: "100" }, "100_55")).toBe(true);
    expect(isOwnPostId({ pageId: "100" }, "200_55")).toBe(false);
    expect((await editPagePost("t", "200_55", "x")).ok).toBe(false);
    expect((await deletePagePost("t", "../me")).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("edits with POST message and deletes with DELETE", async () => {
    reply({ body: { success: true } });
    expect((await editPagePost("t", "100_55", "New price 5000")).ok).toBe(true);
    expect(calls[0].url).toBe("https://graph.test/v25.0/100_55");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].body).toMatchObject({ message: "New price 5000", access_token: "tok" });
    expect((await deletePagePost("t", "100_55")).ok).toBe(true);
    expect(calls[1].init?.method).toBe("DELETE");
    expect(calls[1].url).toContain("/100_55?access_token=tok");
  });

  it("explains the 'only posts this app created' refusal in plain words", async () => {
    reply({ status: 400, body: { error: { code: 200, message: "(#200) Permissions error" } } });
    const r = await editPagePost("t", "100_55", "x");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/only lets Gituas edit posts that Gituas itself published/);
    expect(explainEditError("something else")).toBe("something else");
  });

  it("reports a missing connection and a timeout without a stack", async () => {
    h.cred = null;
    expect((await editPagePost("t", "100_55", "x")).error).toMatch(/not connected/);
    h.cred = { id: "c1", pageId: "100", token: "tok", scopes: [] };
    globalThis.fetch = vi.fn(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect((await deletePagePost("t", "100_55")).error).toMatch(/may still have gone through/);
  });
});

describe("the Page's info (G-50)", () => {
  it("builds the hours dictionary Graph expects and refuses bad times", () => {
    const h1 = hoursBody([{ day: "mon", open: "9:00", close: "18:00" }, { day: "mon", open: "20:00", close: "22:00" }, { day: "fri", open: "10:00", close: "14:00" }]);
    expect(h1).toEqual({ ok: true, value: { mon_1_open: "09:00", mon_1_close: "18:00", mon_2_open: "20:00", mon_2_close: "22:00", fri_1_open: "10:00", fri_1_close: "14:00" } });
    expect(hoursBody([{ day: "mon", open: "25:00", close: "18:00" }]).ok).toBe(false);
    expect(hoursBody([1, 2, 3].map(() => ({ day: "sat" as const, open: "01:00", close: "02:00" }))).ok).toBe(false);
    expect(DAYS).toHaveLength(7);
  });

  it("sends only the fields given, as form fields, and refuses nothing-to-change, bad emails and bad websites", async () => {
    expect(pageInfoFields({}).ok).toBe(false);
    expect(pageInfoFields({ website: "example.com" }).ok).toBe(false);
    expect(pageInfoFields({ emails: ["nope"] }).ok).toBe(false);
    reply({ body: { success: true } });
    const r = await updatePageInfo("t", { about: "Fresh bread", emails: ["a@b.co"], hours: [{ day: "sun", open: "08:00", close: "12:00" }] });
    expect(r).toEqual({ ok: true, data: { changed: ["about", "emails", "hours"] } });
    expect(calls[0].url).toBe("https://graph.test/v25.0/100");
    expect(calls[0].body.about).toBe("Fresh bread");
    expect(JSON.parse(calls[0].body.emails)).toEqual(["a@b.co"]);
    expect(JSON.parse(calls[0].body.hours)).toEqual({ sun_1_open: "08:00", sun_1_close: "12:00" });
    expect(calls[0].body.phone).toBeUndefined();
  });

  it("reads the info back", async () => {
    reply({ body: { name: "Shop", about: "Hi", phone: "0770", emails: ["x@y.zz"], hours: { mon_1_open: "09:00" } } });
    const r = await fetchPageInfo("t");
    expect(r.ok && r.data).toMatchObject({ name: "Shop", about: "Hi", phone: "0770", emails: ["x@y.zz"] });
    expect(calls[0].url).toContain("fields=name,about,description,phone,website,emails,single_line_address,hours");
  });
});

describe("block, like, edit a comment, geo post (G-52)", () => {
  it("blocks with POST user and unblocks with DELETE", async () => {
    reply({ body: { "12345": true } }, { body: { success: true } });
    expect((await setPageBlock("t", "12345", true)).ok).toBe(true);
    expect(calls[0].url).toBe("https://graph.test/v25.0/100/blocked");
    expect(calls[0].body.user).toBe("12345");
    expect((await setPageBlock("t", "12345", false)).ok).toBe(true);
    expect(calls[1].init?.method).toBe("DELETE");
    expect(calls[1].url).toContain("/100/blocked?user=12345");
    expect((await setPageBlock("t", "abc", true)).ok).toBe(false);
  });

  it("finds a comment's author", async () => {
    reply({ body: { from: { id: "999", name: "Spammer" } } });
    expect(await commentAuthor("t", "1_2")).toEqual({ ok: true, data: { id: "999", name: "Spammer" } });
    reply({ body: { id: "1_2" } });
    expect((await commentAuthor("t", "1_2")).ok).toBe(false);
  });

  it("likes and edits a comment; a refusal to edit someone else's comment is explained", async () => {
    reply({ body: { success: true } });
    expect((await likePageComment("t", "1_2")).ok).toBe(true);
    expect(calls[0].url).toBe("https://graph.test/v25.0/1_2/likes");
    expect((await editPageComment("t", "1_2", "Fixed")).ok).toBe(true);
    expect(calls[1].body.message).toBe("Fixed");
    reply({ status: 400, body: { error: { code: 200, message: "(#200) no" } } });
    expect((await editPageComment("t", "1_2", "x")).error).toMatch(/only lets the Page edit a comment that the Page itself wrote/);
  });

  it("posts with a geo restriction (targeting, not feed_targeting) and validates the countries", async () => {
    expect((await publishGeoPost("t", { message: "hi", countries: [] })).ok).toBe(false);
    expect((await publishGeoPost("t", { message: "hi", countries: ["IRQ"] })).ok).toBe(false);
    expect((await publishGeoPost("t", { message: "hi", countries: ["IQ"], link: "http://x.co" })).ok).toBe(false);
    expect(calls).toHaveLength(0);
    reply({ body: { id: "100_77" } });
    const r = await publishGeoPost("t", { message: "Only Iraq", countries: ["iq", "IQ", "tr"], link: "https://shop.example/p" });
    expect(r).toEqual({ ok: true, data: { id: "100_77" } });
    expect(calls[0].url).toBe("https://graph.test/v25.0/100/feed");
    expect(JSON.parse(calls[0].body.targeting)).toEqual({ geo_locations: { countries: ["IQ", "TR"] } });
    expect(calls[0].body.feed_targeting).toBeUndefined();
    expect(calls[0].body.link).toBe("https://shop.example/p");
  });
});

describe("Messenger profile (G-49)", () => {
  it("builds each part in Messenger's shape", () => {
    const b = profileBody({ getStarted: "gt:order:ckb", greeting: "Welcome", iceBreakers: [{ question: "Price?" }], persistentMenu: [{ type: "web_url", title: "Shop", url: "https://s.example" }, { type: "postback", title: "Order" }] });
    expect(b.ok && b.set).toEqual({
      get_started: { payload: "gt:order:ckb" },
      greeting: [{ locale: "default", text: "Welcome" }],
      ice_breakers: [{ call_to_actions: [{ question: "Price?", payload: "Price?" }], locale: "default" }],
      persistent_menu: [{ locale: "default", composer_input_disabled: false, call_to_actions: [{ type: "web_url", title: "Shop", url: "https://s.example" }, { type: "postback", title: "Order", payload: "Order" }] }],
    });
  });

  it("refuses too long greetings, too many questions, nothing to change", () => {
    expect(profileBody({ greeting: "x".repeat(161) }).ok).toBe(false);
    expect(profileBody({ iceBreakers: [1, 2, 3, 4, 5].map((n) => ({ question: `q${n}` })) }).ok).toBe(false);
    expect(profileBody({}).ok).toBe(false);
  });

  it("saves with POST and removes an emptied part with DELETE fields, to the Page's own messenger_profile", async () => {
    reply({ body: { result: "success" } });
    const r = await saveMessengerProfile("t", { greeting: "Hello", getStarted: "", persistentMenu: [] });
    expect(r.ok).toBe(true);
    expect(calls[0].url).toContain("https://graph.test/v25.0/100/messenger_profile?");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].body).toEqual({ greeting: [{ locale: "default", text: "Hello" }] });
    expect(calls[1].init?.method).toBe("DELETE");
    expect(calls[1].body).toEqual({ fields: ["get_started", "persistent_menu"] });
  });

  it("reads the profile back", async () => {
    reply({ body: { data: [{ get_started: { payload: "GO" }, greeting: [{ locale: "default", text: "Hi" }], ice_breakers: [{ call_to_actions: [{ question: "Q", payload: "P" }], locale: "default" }], persistent_menu: [{ locale: "default", call_to_actions: [{ type: "postback", title: "T", payload: "p" }] }] }] } });
    const r = await loadMessengerProfile("t");
    expect(r.ok && r.data).toEqual({ getStarted: "GO", greeting: "Hi", iceBreakers: [{ question: "Q", payload: "P" }], persistentMenu: [{ type: "postback", title: "T", payload: "p" }] });
  });
});

describe("typing, seen and reactions (G-46)", () => {
  it("sends Messenger sender actions alone to the Page's messages edge", async () => {
    reply({ body: { recipient_id: "9" } });
    expect((await sendSenderAction("t", "FB", "9", "mark_seen")).ok).toBe(true);
    expect(calls[0].url).toBe("https://graph.test/v25.0/100/messages");
    expect(calls[0].body).toEqual({ recipient: { id: "9" }, sender_action: "mark_seen", access_token: "tok" });
    await sendSenderAction("t", "FB", "9", "react", { messageId: "m_1", reaction: "😍" });
    expect(calls[1].body).toMatchObject({ sender_action: "react", payload: { message_id: "m_1", reaction: "😍" } });
    await sendSenderAction("t", "FB", "9", "unreact", { messageId: "m_1" });
    expect(calls[2].body).toMatchObject({ sender_action: "unreact", payload: { message_id: "m_1" } });
  });

  it("uses the Instagram-Login route for Instagram and defaults the reaction to a heart", async () => {
    reply({ body: { recipient_id: "9" } });
    await sendSenderAction("t", "IG", "9", "react", { messageId: "m_2" });
    expect(calls[0].url).toBe("https://ig.test/v25.0/17/messages");
    expect(calls[0].body.payload).toEqual({ message_id: "m_2", reaction: "❤️" });
  });

  it("refuses a reaction without a message and hands back Meta's refusal", async () => {
    expect((await sendSenderAction("t", "FB", "9", "react")).ok).toBe(false);
    expect(calls).toHaveLength(0);
    reply({ status: 400, body: { error: { message: "nope", code: 100 } } });
    const r = await sendSenderAction("t", "IG", "9", "typing_on");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/IG typing_on 400/);
    h.ig = null;
    expect((await sendSenderAction("t", "IG", "9", "typing_on")).ok).toBe(false);
  });
});
