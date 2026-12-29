import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "Whoever comments on this post": the post is found among the shop's own posts before a rule is tried or made. Meta is a table of
// answers here. What is tested: the exact id is stored, a post that is not the shop's is refused (and never becomes a rule for every
// post), the owner's text arrives whole, and what Confirm stores is what the card showed.

const db = vi.hoisted(() => ({
  shopRule: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), count: vi.fn() },
  conversationMessage: { findMany: vi.fn() },
  store: { findUnique: vi.fn(), findMany: vi.fn() },
  postAutomation: { findFirst: vi.fn(), count: vi.fn() },
  tenant: { findUnique: vi.fn() },
}));
const accounts = vi.hoisted(() => ({ accountFor: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/shop/meta-client", () => accounts);
vi.mock("@/app/app/assistant/run-shop-tool", () => ({
  cleanAttachments: () => [],
  runShopToolNamed: vi.fn(),
  postProblem: vi.fn(),
  resolveShop: vi.fn(async () => ({ ok: true, store: { id: "s1", name: "Shop A", igUsername: null, fbPageId: "111", igUserId: "ig1" }, productId: null, productName: null, shopName: "Shop A", shopCount: 1 })),
}));
vi.mock("@/app/app/data", () => ({ loadConnections: vi.fn(async () => ({ META_FACEBOOK: { connected: true, accountId: "111" }, META_INSTAGRAM: { connected: true, accountId: "ig1" }, TIKTOK: {}, YOUTUBE: {} })) }));

import { foreignContact } from "@/lib/chat/guard";
import { withPosts } from "@/lib/chat/tools/rules-posts";
import { RULE_READ_TOOLS } from "@/lib/chat/tools/reads-rules";
import { RULE_WRITE_TOOLS } from "@/lib/chat/tools/writes-rules";
import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";
import { parseRuleSpec, type RuleSpecT } from "@/lib/shop/rules/spec";

const IG_LINK = "https://www.instagram.com/reel/DAbCdEfGh12/?igsh=abc";
const TEXT = "سڵاو گیان 🌹\nئەدرەس: هەولێر، شەقامی گوڵان\n\nسوپاس بۆ پرسیارەکەت";
const spec = (post: string, over: Record<string, unknown> = {}) => ({
  v: 1,
  name: "Address to commenters",
  trigger: { channel: "comment", platforms: ["META_FACEBOOK", "META_INSTAGRAM"], posts: [{ post }], productCard: "replace" },
  actions: [{ do: "reply", texts: { default: TEXT } }],
  limits: { perDay: 200 },
  examples: [{ text: "جوانە", match: true }],
  ...over,
});
const ctx = (): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 50_000 });
const create = RULE_WRITE_TOOLS.find((t) => t.name === "create_rule")!;
const preview = RULE_READ_TOOLS.find((t) => t.name === "preview_rule")!;
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ToolRefusal);
  return (e as ToolRefusal).message;
};
const find = async (post: string, over: Record<string, unknown> = {}) => {
  const p = parseRuleSpec(spec(post, over));
  if (!p.ok) throw new Error(p.issues.join("; "));
  return withPosts("t1", { fbPageId: "111", igUserId: "ig1" }, p.spec, Date.now() + 20_000);
};

/** Meta's answers: the first key that is in the address wins; anything else does not exist. */
let meta: Record<string, unknown> = {};
const asked: string[] = [];
const GONE = { status: 400, body: { error: { code: 100 } } };
beforeEach(() => {
  vi.resetAllMocks();
  asked.length = 0;
  accounts.accountFor.mockImplementation(async (s: { tenantId: string }, platform: string) => ({ platform, accountId: platform === "META_FACEBOOK" ? "111" : "ig1", token: `TOK-${s.tenantId}` }));
  vi.stubGlobal("fetch", vi.fn(async (u: URL) => {
    const address = decodeURIComponent(String(u));
    asked.push(address);
    const key = Object.keys(meta).find((k) => address.includes(k));
    const a = (key ? meta[key] : GONE) as { status?: number; body?: unknown };
    const { status, body } = a.status ? { status: a.status, body: a.body } : { status: 200, body: a };
    return { ok: status === 200, status, json: async () => body } as Response;
  }));
  meta = {
    "/ig1/media": { data: [{ id: "17800000000000001", shortcode: "OTHER000000" }, { id: "17895695668004550", shortcode: "DAbCdEfGh12", permalink: "https://www.instagram.com/reel/DAbCdEfGh12/", caption: "کۆتی زستانە\nنوێ", timestamp: "2026-12-10T08:00:00+0000" }] },
  };
  process.env.SHOP_RULES_ENABLED = "1";
  db.shopRule.findMany.mockResolvedValue([]);
  db.shopRule.count.mockResolvedValue(0);
  db.shopRule.create.mockResolvedValue({ id: "new1" });
  db.conversationMessage.findMany.mockResolvedValue([]);
  db.store.findUnique.mockResolvedValue({ automationEnabled: true, pausedReason: null, tenantId: "t1", plan: "PRO", expiryDays: 30, stopBefore: null });
  db.postAutomation.findFirst.mockResolvedValue(null);
  db.postAutomation.count.mockResolvedValue(0);
  db.tenant.findUnique.mockResolvedValue(null);
});
afterEach(() => {
  delete process.env.SHOP_RULES_ENABLED;
  delete process.env.RULES_DRY_RUN;
  vi.unstubAllGlobals();
});

describe("finding the post", () => {
  it("Instagram: the shortcode of a link, or a bare id, gives the media id its comment events carry", async () => {
    const want = { post: "https://www.instagram.com/reel/DAbCdEfGh12/", platform: "META_INSTAGRAM", id: "17895695668004550", caption: "کۆتی زستانە نوێ", at: "2026-12-10T08:00:00.000Z" };
    expect((await find(IG_LINK)).trigger).toMatchObject({ platforms: ["META_INSTAGRAM"], posts: [want] });
    expect((await find("17895695668004550")).trigger.posts).toEqual([want]);
    expect(asked.every((u) => u.startsWith("https://graph.instagram.com/"))).toBe(true);
  });

  const story = (id: string, over: Record<string, unknown> = {}) => ({ id, message: "Coats", permalink_url: `https://www.facebook.com/111/posts/${id.split("_")[1]}`, created_time: "2026-12-10T08:00:00+0000", from: { id: "111" }, ...over });
  const FB = "https://www.facebook.com/myshop";

  it("Facebook: a post link gives pageid_postid, with one question", async () => {
    meta["/111_2222222?"] = story("111_2222222");
    const [p] = (await find(`${FB}/posts/2222222`)).trigger.posts!;
    expect(p).toMatchObject({ platform: "META_FACEBOOK", id: "111_2222222", caption: "Coats", post: "https://www.facebook.com/111/posts/2222222" });
    expect(asked).toHaveLength(1);
  });

  it("Facebook: a pfbid link is looked up in the Page's own posts, page after page", async () => {
    meta["after=2"] = { data: [story("111_2222222", { permalink_url: `${FB}/posts/pfbid02AbCd` })] };
    meta["/111/feed"] = { data: [story("111_9999999")], paging: { next: "https://graph.facebook.com/v25.0/111/feed?after=2" } };
    expect((await find(`${FB}/posts/pfbid02AbCd`)).trigger.posts![0].id).toBe("111_2222222");
  });

  it("Facebook: a reel is stored with its post's id and with its video's, both from Meta", async () => {
    meta["/111/feed"] = { data: [story("111_2222222", { permalink_url: "https://www.facebook.com/reel/7777777/" })] };
    expect((await find("https://www.facebook.com/reel/7777777")).trigger.posts![0]).toMatchObject({ id: "111_2222222", also: ["111_7777777", "7777777"] });
  });

  it("Facebook: a reel that is not in the feed is taken when the Page is its author, with the post its record names", async () => {
    meta["/111/feed"] = { data: [] };
    meta["/7777777?fields=id,description"] = { id: "7777777", description: "Reel", permalink_url: "/reel/7777777/", created_time: "2026-12-10T08:00:00+0000", from: { id: "111" } };
    meta["/7777777?fields=post_id"] = { post_id: "2222222", from: { id: "111" } };
    expect((await find("https://www.facebook.com/reel/7777777")).trigger.posts![0]).toMatchObject({ id: "111_7777777", also: ["111_2222222", "7777777"], post: "https://www.facebook.com/reel/7777777/" });
    meta["/7777777?fields=id,description"] = { id: "7777777", from: { id: "999" } };
    expect(await refusal(find("https://www.facebook.com/reel/7777777"))).toMatch(/not found among this shop's own posts/);
  });

  it("Facebook: a photo link leads to the post the photo belongs to", async () => {
    meta["/5555555?fields=page_story_id"] = { id: "5555555", page_story_id: "111_2222222", from: { id: "111" } };
    meta["/111_2222222?"] = story("111_2222222");
    meta["/111/feed"] = { data: [] };
    expect((await find("https://www.facebook.com/photo/?fbid=5555555")).trigger.posts![0].id).toBe("111_2222222");
  });

  it("refuses what is not the shop's own: another page's post, a visitor's post, an unknown post, something that is no post", async () => {
    meta["/111/feed"] = { data: [] };
    expect(await refusal(find("9999999_2222222"))).toMatch(/not found/);
    expect(asked.some((u) => u.includes("/9999999_2222222"))).toBe(false);
    meta["/111_2222222?"] = story("111_2222222", { from: { id: "555" } });
    expect(await refusal(find(`${FB}/posts/2222222`))).toMatch(/not found.*Never make the rule for all posts/s);
    // One Facebook post has several pfbid links, and the pasted one may not be the one Meta lists: the model is told another way to it.
    expect(await refusal(find(`${FB}/posts/pfbid0Unknown`))).toMatch(/not found.*list_facebook_posts/s);
    expect(await refusal(find("https://www.instagram.com/p/NOTMINE1234/"))).not.toMatch(/Facebook gives one post/);
    expect(await refusal(find("https://www.facebook.com/share/p/1AbCdEfG/"))).toMatch(/not a link to one Facebook or Instagram post/);
  });

  it("says it could not look when Meta did not answer or the account is not connected, never that the post is not theirs", async () => {
    meta["/ig1/media"] = { status: 500, body: { error: { code: 2 } } };
    expect(await refusal(find(IG_LINK))).toMatch(/could not be looked up just now/);
    meta["/ig1/media"] = { status: 400, body: { error: { code: 190 } } };
    expect(await refusal(find(IG_LINK))).toMatch(/could not be looked up just now/);
    accounts.accountFor.mockResolvedValue(null);
    expect(await refusal(find(IG_LINK))).toMatch(/no working Instagram account connected/);
  });

  it("never trusts an id that came with the arguments", async () => {
    const t = { channel: "comment", platforms: ["META_INSTAGRAM"], posts: [{ post: IG_LINK, platform: "META_INSTAGRAM", id: "17999999999999999", also: ["111_1111111"] }] };
    const [p] = (await find(IG_LINK, { trigger: t })).trigger.posts!;
    expect(p.id).toBe("17895695668004550");
    expect(p.also).toBeUndefined();
  });

  it("a general rule asks Meta nothing", async () => {
    const s = await find("x", { trigger: { channel: "comment", platforms: ["META_FACEBOOK"], keywords: { any: ["info"] } }, examples: [{ text: "info", match: true }, { text: "hello", match: false }] });
    expect(s.trigger.posts).toBeUndefined();
    expect(asked).toHaveLength(0);
  });
});

describe("the tools", () => {
  it("preview_rule shows the post it found and that any comment there gets the owner's text", async () => {
    const r = await preview.run(ctx(), preview.schema.parse({ spec: spec(IG_LINK) }));
    expect(r.data).toMatchObject({ valid: true, problems: [], posts: [{ platform: "IG", id: "17895695668004550", link: "https://www.instagram.com/reel/DAbCdEfGh12/" }], examples: [{ result: "acts", ok: true }] });
    expect(JSON.stringify(r.view)).toContain("https://www.instagram.com/reel/DAbCdEfGh12/");
  });

  it("create_rule: the card names the post, and what is stored is the found post with the owner's text whole", async () => {
    const args = create.schema.parse({ spec: spec(IG_LINK) });
    const card = await create.card(ctx(), args);
    expect(card.lines.find((l) => l.label === "Post")?.value).toBe("“کۆتی زستانە نوێ” https://www.instagram.com/reel/DAbCdEfGh12/");
    expect(card.lines.find((l) => l.label === "Main text")?.value).toBe(TEXT);
    const pinned = create.schema.parse({ ...args, ...card.pin });
    // The found post's own link is not a contact the buyer is sent to: it does not hold the rule back after customers' words were read.
    expect(foreignContact(pinned, "")).toBe(false);
    const done = await create.execute(ctx(), pinned);
    expect(done.ok).toBe(true);
    const stored = db.shopRule.create.mock.calls[0][0].data.spec as RuleSpecT;
    expect(stored.trigger).toMatchObject({ platforms: ["META_INSTAGRAM"], posts: [{ id: "17895695668004550" }] });
    expect(stored.trigger.keywords).toBeUndefined();
    expect((stored.actions[0] as { texts: unknown }).texts).toEqual({ default: TEXT });
  });

  it("never stores a rule whose post was not looked up", async () => {
    expect(await create.execute(ctx(), create.schema.parse({ spec: spec(IG_LINK) }))).toMatchObject({ ok: false });
    expect(db.shopRule.create).not.toHaveBeenCalled();
    meta["/ig1/media"] = { data: [] };
    expect(await refusal(create.card(ctx(), create.schema.parse({ spec: spec(IG_LINK) })))).toMatch(/not found/);
  });

  it("an Instagram text over 1000 bytes is refused once the post turns out to be on Instagram, and is never cut", async () => {
    const long = spec("17895695668004550", { actions: [{ do: "reply", texts: { default: "ئ".repeat(600) } }], trigger: { channel: "comment", platforms: ["META_FACEBOOK"], posts: [{ post: "17895695668004550" }] } });
    expect(await refusal(create.card(ctx(), create.schema.parse({ spec: long })))).toMatch(/1000 bytes/);
  });

  it("is not called too broad for acting on every comment of its post, and says so when automatic replies skip the post", async () => {
    db.conversationMessage.findMany.mockResolvedValue(Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, content: `nice ${i}`, platform: "META_INSTAGRAM", externalThreadId: "17895695668004550", commentType: "OTHER", intent: "none", language: "en", confidence: 0.9 })));
    db.postAutomation.findFirst.mockResolvedValue({ enabled: false, activeUntil: new Date(), postCreatedAt: new Date() });
    const r = await preview.run(ctx(), preview.schema.parse({ spec: spec(IG_LINK) }));
    expect(r.data).toMatchObject({ valid: true, backtest: { considered: 20, wouldAct: 20 }, warnings: [expect.stringContaining("switched off for this post"), expect.anything()] });
    const args = create.schema.parse({ spec: spec(IG_LINK) });
    const card = await create.card(ctx(), args);
    expect(card.lines.map((l) => l.value).join("\n")).toContain("Automatic replies are switched off for this post");
    const done = await create.execute(ctx(), create.schema.parse({ ...args, ...card.pin }));
    expect(done.text).toContain("Automatic replies are switched off for this post");
  });

  it("says plainly that the server is in test mode", async () => {
    process.env.RULES_DRY_RUN = "1";
    const args = create.schema.parse({ spec: spec(IG_LINK) });
    const card = await create.card(ctx(), args);
    expect((await create.execute(ctx(), create.schema.parse({ ...args, ...card.pin }))).text).toContain("sends nothing yet");
  });
});

describe("the card says where a comment rule answers", () => {
  const unlimited = () => db.tenant.findUnique.mockResolvedValue({ mcpPlan: "UNLIMITED", mcpPaidUntil: new Date(Date.now() + 86_400_000), gituasPlan: null, gituasPaidUntil: null });
  const resume = RULE_WRITE_TOOLS.find((t) => t.name === "resume_rule")!;
  const notes = async (s: unknown, lang: ToolCtx["lang"] = "en") => {
    const card = await create.card({ ...ctx(), lang }, create.schema.parse({ spec: s }));
    return card.lines.map((l) => l.value).join("\n");
  };
  const two = () => {
    (meta["/ig1/media"] as { data: Record<string, unknown>[] }).data[0].permalink = "https://www.instagram.com/reel/OTHER000000/";
    return spec(IG_LINK, { trigger: { channel: "comment", platforms: ["META_INSTAGRAM"], posts: [{ post: IG_LINK }, { post: "17800000000000001" }], productCard: "replace" } });
  };

  beforeEach(unlimited);

  it("a rule that names one post never says all posts, in the three languages", async () => {
    const en = await notes(spec(IG_LINK));
    expect(en).toContain("only on the post you named");
    expect(en).toContain("within 7 days of the comment");
    expect(en).not.toContain("all your posts");
    const ckb = await notes(spec(IG_LINK), "ckb");
    expect(ckb).toContain("تەنها لەسەر ئەو پۆستە کار دەکات کە دیاریت کردووە");
    expect(ckb).not.toContain("هەموو پۆستەکانت");
    const ar = await notes(spec(IG_LINK), "ar");
    expect(ar).toContain("على المنشور الذي اخترته فقط");
    expect(ar).not.toContain("كل منشوراتك");
  });

  it("a rule that names two posts says posts", async () => {
    expect(await notes(two())).toContain("only on the posts you named");
    expect(await notes(two(), "ckb")).toContain("تەنها لەسەر ئەو پۆستانە کار دەکات کە دیاریت کردوون");
    expect(await notes(two(), "ar")).toContain("على المنشورات التي اخترتها فقط");
  });

  it("switching such a rule back on says the same", async () => {
    const found = await find(IG_LINK);
    db.shopRule.findFirst.mockResolvedValue({ id: "r1", tenantId: "t1", storeId: "s1", name: found.name, sentence: "", status: "PAUSED", version: 1, priority: 100, spec: found, specHash: "x", pausedReason: null, activatedAt: null, createdAt: new Date(), updatedAt: new Date(), store: { name: "Shop A", igUsername: null } });
    const card = await resume.card(ctx(), resume.schema.parse({ rule: "r1" }));
    const text = card.lines.map((l) => l.value).join("\n");
    expect(text).toContain("only on the post you named");
    expect(text).not.toContain("all your posts");
  });

  it("a rule about all posts keeps the line about all posts", async () => {
    const general = spec(IG_LINK, { trigger: { channel: "comment", platforms: ["META_INSTAGRAM"], keywords: { any: ["info"] } }, examples: [{ text: "info please", match: true }, { text: "hello there", match: false }] });
    const en = await notes(general);
    expect(en).toContain("answers on all your posts");
    expect(en).not.toContain("you named");
  });
});
