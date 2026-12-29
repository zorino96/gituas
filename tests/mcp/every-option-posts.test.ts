import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Every option of the MCP tools that post, as an AI app sends it. The REAL chat tools run; only the database, the account list, storage, the
// app's own publishing and the platform fetch are replaced. An option arrives at our last step, or the call is refused with its reason, or it
// stands in EXCEPT below. A new tool, option or enum value without a row fails the last test.
type Args = Record<string, unknown>;
const h = vi.hoisted(() => ({ args: {} as Record<string, unknown>, twoPages: false, sent: [] as unknown[], audit: [] as { data: { metadata: Record<string, unknown> } }[] }));

const lists = () => {
  // A call that names an account has two to choose from, so the choice shows in what goes out.
  const two = (arg: string, ...ids: string[]) => ids.slice(0, h.args[arg] || (h.twoPages && arg === "facebook_account") ? 2 : 1).map((id) => ({ id, name: `name-${id}` }));
  return { META_FACEBOOK: two("facebook_account", "100", "200"), META_INSTAGRAM: two("instagram_account", "ig1", "ig2"), YOUTUBE: two("youtube_account", "yt1", "yt2"), TIKTOK: two("", "tt1") };
};

vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => {
  const FILES: Record<string, [string, string]> = { m1: ["a.jpg", "image"], m2: ["b.mp4", "video"], m3: ["c.jpg", "image"], p1: ["d.png", "image"] };
  const FIRST: Record<string, string> = { META_FACEBOOK: "100", META_INSTAGRAM: "ig1", YOUTUBE: "yt1", TIKTOK: "tt1" };
  return {
    db: {
      usage: { upsert: async () => ({ count: 1 }), updateMany: async () => ({ count: 1 }), findMany: async () => [] },
      mcpMedia: { findFirst: async ({ where }: { where: { id: string } }) => (FILES[where.id] ? { url: `https://media.gituas.com/merchant/t1/${FILES[where.id][0]}`, pathname: `merchant/t1/${FILES[where.id][0]}`, kind: FILES[where.id][1] } : null) },
      mcpLink: { count: async () => 0, create: async ({ data }: { data: { payload: unknown } }) => (h.sent.push({ to: "tiktok link", body: data.payload }), { id: "l1" }) },
      auditLog: {
        create: async (a: (typeof h.audit)[number]) => void h.audit.push(a),
        findFirst: async ({ where }: { where: { AND?: { metadata: { equals: unknown } }[] } }) => {
          const row = h.audit.find((x) => where.AND && x.data.metadata.rid === where.AND[0].metadata.equals && x.data.metadata.ok === true);
          return row ? { metadata: row.data.metadata } : null;
        },
      },
      tenant: { findUnique: async () => ({ kind: "MERCHANT", whatsappNumber: null }) },
      store: { findMany: async () => [{ id: "s1", name: "My Shop", igUsername: "myshop", fbPageId: "100", igUserId: "ig1" }] },
      mcpGrant: { findUnique: async () => ({ clientId: "c1" }) },
      mcpClient: { findUnique: async () => ({ name: "Claude" }) },
      chatThread: { count: async () => 0 },
      oAuthCredential: {
        findMany: async () => [],
        findFirst: async ({ where }: { where: { provider: string; providerAccountId?: string } }) => {
          const id = where.providerAccountId ?? FIRST[where.provider];
          return { id: "cred", providerAccountId: id, tokenEncrypted: `token-${id}`, expiresAt: new Date(Date.now() + 3_600_000), scopes: [] };
        },
      },
    },
  };
});
vi.mock("@/lib/vault", () => ({ vaultDecrypt: (s: string) => s, vaultEncrypt: (s: string) => s }));
vi.mock("@/lib/mcp/limits", async (orig) => ({ ...(await orig<object>()), takeSlots: async () => ({ ok: true, taken: [] }), giveBackSlots: async () => undefined, leftToday: async () => null }));
vi.mock("@/lib/oauth/account-limit", () => ({ accountUsage: async () => ({ cap: 5, have: { TIKTOK: 1 } }) }));
vi.mock("@/lib/storage", () => ({ head: async (p: string) => ({ size: 1000, contentType: p.endsWith(".mp4") ? "video/mp4" : "image/jpeg" }), isStorageHost: (host: string) => host === "media.gituas.com" }));
vi.mock("@/lib/upload-rules", () => ({ uploadRuleFor: async () => ({ types: ["image/jpeg", "video/mp4"], max: 1_000_000 }) }));
vi.mock("@/app/app/data", async () => {
  const { scopedAccount } = await import("@/lib/oauth/account-scope");
  return {
    loadAccountLists: async () => lists(),
    loadConnections: async () => Object.fromEntries(Object.entries(lists()).map(([p, l]) => [p, { connected: true, name: "shop", accountId: scopedAccount(p as "YOUTUBE") ?? l[0].id }])),
    loadPosts: vi.fn(), loadConversations: vi.fn(), loadInsights: vi.fn(), loadYouTube: vi.fn(),
  };
});
vi.mock("@/app/app/actions", () => ({
  publishAction: async ({ igDeadlineMs: _wait, ...body }: { igDeadlineMs?: number; targets: string[] }) => {
    h.sent.push({ to: "publish", body });
    return { ok: true, results: body.targets.map((target) => ({ target, ok: true, url: "https://example.com/p", externalId: "900" })) };
  },
  deleteCommentAction: vi.fn(),
}));
vi.mock("@/app/app/publish/schedule-actions", async (orig) => ({
  ...(await orig<object>()),
  schedulePublishAction: async (body: unknown, when: string) => (h.sent.push({ to: "schedule", when, body }), { ok: true, id: "sch1", runAt: new Date(Date.now() + 86_400_000).toISOString() }),
}));
vi.mock("@/lib/merchant/publish-core", () => ({ publishForWorkspace: async (_ws: unknown, body: unknown) => (h.sent.push({ to: "youtube upload", body }), [{ target: "YT", ok: true, externalId: "v1" }]) }));

// The platform itself: reads get an answer, every write is noted with its path, its fields and the account's token.
vi.stubGlobal("fetch", async (input: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const url = new URL(input);
  const path = url.pathname.replace(/^\/v[\d.]+/, "");
  if (url.hostname === "media.gituas.com") return new Response(url.pathname);
  if (path.endsWith("/youtube/v3/videos")) return Response.json({ items: [{ processingDetails: { processingStatus: "succeeded" } }] });
  if (path.endsWith("/thumbnails/set")) {
    h.sent.push({ to: `thumbnail ${url.searchParams.get("videoId")}`, as: init.headers!.Authorization, type: init.headers!["Content-Type"], picture: new TextDecoder().decode(init.body as Uint8Array) });
    return Response.json({ items: [{}] });
  }
  if (!init.method || init.method === "GET") return Response.json({ id: path.slice(1), message: "Old text" });
  const { access_token, ...body } = Object.fromEntries(new URLSearchParams((init.body as string) ?? url.search));
  h.sent.push({ to: `${init.method} ${path}`, as: access_token ?? init.headers?.Authorization, body });
  return Response.json({ id: "900", success: true });
});

import type { McpAuth } from "@/lib/mcp/auth";
import { mcpTools } from "@/lib/mcp/tools";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { localToUtc, utcToLocal } from "@/lib/merchant/schedule";

const auth = { kind: "oauth", id: "g1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read", "post", "reply", "message"], zone: "Asia/Baghdad" } as unknown as McpAuth;
const words = mcpWords("en").refuse;
/** A refusal from one of these means our own wiring failed, never the person's request. */
const NET = [words.storyNotApplied, words.carouselNotApplied, words.internal, "Those arguments do not fit this tool"];

// --- what goes out ---------------------------------------------------------------------------------------------------------------------------

const FILE = { m1: ["a.jpg", "IMAGE"], m2: ["b.mp4", "VIDEO"], m3: ["c.jpg", "IMAGE"], p1: ["d.png", "IMAGE"] } as const;
const at = (id: keyof typeof FILE) => ({ url: `https://media.gituas.com/merchant/t1/${FILE[id][0]}`, pathname: `merchant/t1/${FILE[id][0]}`, type: FILE[id][1] });
const COVER = at("m3").url;
const WHEN = utcToLocal(new Date(Date.now() + 2 * 86_400_000), "Asia/Baghdad");
const WHEN_UTC = localToUtc(WHEN, "Asia/Baghdad").toISOString();

const post = (targets: string[], more: Args = {}) => ({ to: "publish", body: { caption: "Bag", targets, media: at("m1"), ...more } });
const later = (targets: string[], more: Args = {}) => ({ to: "schedule", when: WHEN, body: post(targets, more).body });
const ig = (igOptions: Args = {}, more: Args = {}) => post(["IG"], { igOptions, ...more });
const reel = (igOptions: Args = {}) => ig(igOptions, { media: at("m2") });
const carousel = { media: at("m1"), mediaList: [at("m1"), at("m3")] };
const link = (id: keyof typeof FILE, more: Args = {}) => ({ to: "tiktok link", body: { caption: "Bag", url: at(id).url, pathname: at(id).pathname, kind: at(id).type.toLowerCase(), ...more } });
const photos = { items: (["m1", "m3"] as const).map((id) => ({ url: at(id).url, pathname: at(id).pathname, kind: "image" })) };
const upload = (youtube: Args = {}, more: Args = {}, caption = "Bag") => ({ to: "youtube upload", body: { caption, targets: ["YT"], media: at("m2"), youtube: { title: "Title", description: caption, privacy: "public", madeForKids: false, paidPromotion: false, ...youtube }, ...more } });
const geo = (countries: string[], more: Args = {}, page = "100") => ({ to: `POST /${page}/feed`, as: `token-${page}`, body: { message: "Hello", targeting: JSON.stringify({ geo_locations: { countries } }), ...more } });
const thumb = (file: "m1" | "p1" = "m1", type = "image/jpeg", channel = "yt1") => ({ to: "thumbnail abcdefghij1", as: `Bearer token-${channel}`, type, picture: `/${at(file).pathname}` });
const edited = (page = "100") => ({ to: `POST /${page}_1`, as: `token-${page}`, body: { message: "New text" } });
const deleted = (page = "100") => ({ to: `DELETE /${page}_1`, as: `token-${page}`, body: {} });

/** Options that do not go out, each for an honest reason. */
const EXCEPT = {
  auto: "auto is what happens when nothing is said",
  fbOnly: "the option is described as Facebook's own and Facebook is not asked for",
  ytOnly: "the option is described as YouTube's own and YouTube is not asked for",
  cover: "a cover picture wins over a cover frame, as the argument's description says",
  captionless: "a Story has no caption, and the answer says it was not used",
  notOnStory: "Instagram takes none on a Story, and the answer names what was not sent",
  soon: "public YouTube uploads wait for Google, and the answer says it went up private",
};

interface Row {
  tool: string;
  args: Args;
  /** Exactly what reaches the last step (nothing for a refusal). */
  out?: unknown[];
  refused?: RegExp;
  /** A sentence the answer must hold. */
  says?: RegExp;
  except?: keyof typeof EXCEPT;
  env?: Record<string, string>;
  /** The tool asks first: the call is made again with the confirm_token it gave. */
  yes?: boolean;
  /** The same call again must send nothing again. */
  twice?: boolean;
  /** The workspace has a second Page that the call does not name. */
  twoPages?: boolean;
}

// --- post_now and schedule_post ------------------------------------------------------------------------------------------------------------

const shared = (tool: "post_now" | "schedule_post"): Row[] => {
  const go = tool === "post_now" ? post : later;
  const t: Args = tool === "post_now" ? {} : { when: WHEN };
  const base = { caption: "Bag", media_id: "m1", ...t };
  const fb: Args = { platforms: ["facebook"], ...base };
  const video = { ...fb, media_id: "m2" };
  const tt = (id: keyof typeof FILE, more: Args = {}) => link(id, { ...(t.when ? { when: WHEN_UTC } : {}), ...more });
  const rows: Omit<Row, "tool">[] = [
    { args: fb, out: [go(["FB"])] },
    { args: { ...fb, platforms: ["instagram"], surface: "post" }, out: [go(["IG"])] },
    { args: { ...fb, platforms: ["facebook", "instagram"] }, out: [go(["FB", "IG"])] },
    { args: { ...fb, platforms: ["tiktok"] }, out: [tt("m1", { mediaId: "m1" })] },
    { args: { ...fb, platforms: ["facebook", "tiktok"] }, out: [go(["FB"]), tt("m1", { mediaId: "m1" })] },
    { args: { ...fb, media_id: undefined, media_url: at("m1").url }, out: [go(["FB"])] },
    { args: { ...fb, surface: "story" }, out: [go(["FB"], { caption: "", surface: "STORY" })], says: /caption you gave was not used/, except: "captionless" },
    { args: { ...fb, platforms: ["instagram"], caption: undefined, media_id: "m2", surface: "story" }, out: [go(["IG"], { caption: "", media: at("m2"), surface: "STORY" })] },
    { args: { ...fb, platforms: ["tiktok"], surface: "story" }, refused: /TikTok/ },
    { args: { ...video, surface: "story", facebook_video: "reel" }, out: [go(["FB"], { caption: "", media: at("m2"), surface: "STORY" })], says: /(Reel|facebook_video)[^\n]*not (used|sent)/i },
    { args: { ...video, surface: "story", ai_generated: true }, out: [go(["FB"], { caption: "", media: at("m2"), surface: "STORY" })], says: /(AI label|ai_generated)[^\n]*not (used|sent)/i },
    { args: { ...fb, media_id: undefined, media_ids: ["m1", "m3"] }, out: [go(["FB"], carousel)] },
    { args: { ...fb, platforms: ["instagram"], media_id: undefined, media_ids: ["m1", "m2"] }, out: [go(["IG"], { media: at("m1"), mediaList: [at("m1"), at("m2")] })] },
    { args: { ...fb, platforms: ["tiktok"], media_id: undefined, media_ids: ["m1", "m3"] }, out: [tt("m1", photos)] },
    { args: { ...fb, media_id: undefined, media_ids: ["m1", "m2"] }, refused: /Facebook[\s\S]*pictures|pictures[\s\S]*Facebook/i },
    { args: { ...fb, platforms: ["tiktok"], media_id: undefined, media_ids: ["m1", "m2"] }, refused: /TikTok/ },
    { args: { ...video, facebook_video: "reel" }, out: [go(["FB"], { media: at("m2"), fbVideo: "REEL" })] },
    { args: { ...video, facebook_video: "video" }, out: [go(["FB"], { media: at("m2"), fbVideo: "VIDEO" })] },
    { args: { ...video, facebook_video: "auto" }, out: [go(["FB"], { media: at("m2") })], except: "auto" },
    { args: { ...video, platforms: ["instagram"], facebook_video: "reel" }, out: [go(["IG"], { media: at("m2") })], except: "fbOnly" },
    { args: { ...video, ai_generated: true }, out: [go(["FB"], { media: at("m2"), aiGenerated: true })] },
    { args: { ...video, ai_generated: false }, out: [go(["FB"], { media: at("m2") })] },
    { args: { ...video, platforms: ["instagram"], ai_generated: true }, out: [go(["IG"], { media: at("m2") })], except: "fbOnly" },
    { args: { ...fb, facebook_account: "200" }, out: [go(["FB"], { accounts: { FB: ["200"] } })] },
    { args: { ...fb, platforms: ["instagram"], instagram_account: "ig2" }, out: [go(["IG"], { accounts: { IG: ["ig2"] } })] },
    { args: { ...fb, request_id: "r1" }, out: [go(["FB"])], twice: true },
  ];
  return rows.map((r) => ({ tool, ...r }));
};

const yt: Args = { platforms: ["youtube"], caption: "Bag", media_id: "m2", youtube_title: "Title", youtube_privacy: "public", youtube_made_for_kids: false };
const youtubeRows: Row[] = (
  [
    { args: yt, out: [upload()] },
    { args: { ...yt, youtube_privacy: "unlisted", youtube_made_for_kids: true }, out: [upload({ privacy: "unlisted", madeForKids: true })] },
    { args: { ...yt, youtube_privacy: "private" }, out: [upload({ privacy: "private" })] },
    { args: yt, env: { YOUTUBE_PUBLIC: "" }, out: [upload({ privacy: "private" })], says: /uploaded as private|stays private/i, except: "soon" },
    { args: { ...yt, youtube_account: "yt2" }, out: [upload({}, { accounts: { YT: ["yt2"] } })] },
    { args: { ...yt, platforms: ["youtube", "facebook"] }, out: [post(["FB"], { media: at("m2") }), upload()] },
    { args: { ...yt, surface: "story" }, refused: /YouTube/ },
    { args: { ...yt, media_id: undefined, media_ids: ["m1", "m3"] }, refused: /YouTube/ },
    { args: { ...yt, platforms: ["facebook"] }, out: [post(["FB"], { media: at("m2") })], except: "ytOnly" },
  ] as Omit<Row, "tool">[]
).map((r) => ({ tool: "post_now", ...r }));

// --- the other tools -------------------------------------------------------------------------------------------------------------------------

const rowsOf = (tool: string, rows: Omit<Row, "tool">[]): Row[] => rows.map((r) => ({ tool, ...r }));
const photo: Args = { caption: "Bag", media_id: "m1" };
const clip: Args = { caption: "Bag", media_id: "m2" };
const story: Args = { ...clip, surface: "story" };
const storyOut = (options: Args = {}) => ig(options, { caption: "", media: at("m2"), surface: "STORY" });

const instagramRows = rowsOf("post_instagram", [
  { args: { ...photo, surface: "post" }, out: [ig()] },
  { args: clip, out: [reel()] },
  { args: story, out: [storyOut()], says: /caption you gave was not used/, except: "captionless" },
  { args: { media_url: at("m1").url, caption: "Bag" }, out: [ig()] },
  { args: { ...clip, cover_url: COVER }, out: [reel({ coverUrl: COVER })] },
  { args: { ...clip, cover_media_id: "m3" }, out: [reel({ coverUrl: COVER })] },
  { args: { ...clip, cover_url: "https://example.com/c.jpg" }, refused: /cover_url/ },
  { args: { ...clip, cover_frame_ms: 1500 }, out: [reel({ thumbOffsetMs: 1500 })] },
  { args: { ...clip, cover_frame_ms: 1500, cover_url: COVER }, out: [reel({ coverUrl: COVER })], except: "cover" },
  { args: { ...photo, collaborators: ["@friend"] }, out: [ig({ collaborators: ["friend"] })] },
  { args: { ...photo, user_tags: [{ username: "friend", x: 0.2, y: 0.8 }] }, out: [ig({ userTags: [{ username: "friend", x: 0.2, y: 0.8 }] })] },
  { args: { ...photo, user_tags: [{ username: "friend" }] }, refused: /position/ },
  { args: { ...photo, alt_text: "A bag" }, out: [ig({ altText: "A bag" })] },
  { args: { ...photo, ai_generated: true }, out: [ig({ aiGenerated: true })] },
  { args: { ...photo, ai_generated: false }, out: [ig()] },
  { args: { ...photo, location_id: "12345" }, out: [ig({ locationId: "12345" })] },
  { args: { ...photo, location_id: "Erbil" }, refused: /location/i },
  { args: { ...clip, trial: "manual" }, out: [reel({ trial: "MANUAL" })] },
  { args: { ...clip, trial: "auto" }, out: [reel({ trial: "SS_PERFORMANCE" })] },
  { args: { ...clip, audio_name: "Song" }, out: [reel({ audioName: "Song" })] },
  { args: { ...photo, first_comment: "Order now" }, out: [ig(), { to: "POST /900/comments", as: "token-ig1", body: { message: "Order now" } }] },
  { args: { ...story, first_comment: "Order now" }, out: [storyOut()], says: /Not sent[^\n]*first comment|first comment[^\n]*Story/i, except: "notOnStory" },
  { args: { ...story, ai_generated: true }, out: [storyOut({ aiGenerated: true })], says: /AI label/, except: "notOnStory" },
  { args: { ...photo, instagram_account: "ig2" }, out: [ig({}, { accounts: { IG: ["ig2"] } })] },
  { args: { ...photo, request_id: "r1" }, out: [ig()], twice: true },
]);

const hello: Args = { text: "Hello", countries: ["iq"] };
const geoRows = rowsOf("post_facebook_geo", [
  { args: { ...hello, countries: ["iq", "tr"] }, out: [geo(["IQ", "TR"])] },
  { args: { ...hello, link: "https://gituas.com/x" }, out: [geo(["IQ"], { link: "https://gituas.com/x" })] },
  { args: { ...hello, link: "http://gituas.com/x" }, refused: /https/ },
  { args: { ...hello, facebook_account: "200" }, out: [geo(["IQ"], {}, "200")] },
  { args: hello, twoPages: true, refused: /several Facebook Pages[\s\S]*facebook_account/ },
  { args: { ...hello, request_id: "r1" }, out: [geo(["IQ"])], twice: true },
]);

const tiktokRows = rowsOf("post_tiktok", [
  { args: { media: ["m2"], caption: "Bag" }, out: [link("m2")] },
  { args: { media: ["m1"], caption: "Bag" }, out: [link("m1")] },
  { args: { media: ["m1", "m3"], caption: "Bag" }, out: [link("m1", photos)] },
  { args: { media: ["m1", "m2"], caption: "Bag" }, refused: /pictures/ },
  { args: { media: ["m1"], caption: "Bag", auto_add_music: true }, out: [link("m1", { autoAddMusic: true })] },
  { args: { media: ["m1"], caption: "Bag", auto_add_music: false }, out: [link("m1", { autoAddMusic: false })] },
  { args: { media: ["m1", "m3"], caption: "Bag", auto_add_music: true }, out: [link("m1", { ...photos, autoAddMusic: true })] },
  { args: { media: ["m2"], caption: "Bag", auto_add_music: true }, refused: /auto_add_music/ },
  { args: { media: ["m2"], caption: "Bag", cover_ms: 2000 }, out: [link("m2", { coverMs: 2000 })] },
  { args: { media: ["m1"], caption: "Bag", cover_ms: 2000 }, refused: /cover_ms/ },
  { args: { media: ["m2"], caption: "Bag", request_id: "r1" }, out: [link("m2")], twice: true },
]);

const vid: Args = { video: "m2", title: "Title", privacy: "public", madeForKids: false };
const plain = (more: Args = {}) => upload(more, {}, "");
const CATEGORIES = { film_animation: "1", autos_vehicles: "2", music: "10", pets_animals: "15", sports: "17", travel_events: "19", gaming: "20", people_blogs: "22", comedy: "23", entertainment: "24", news_politics: "25", howto_style: "26", education: "27", science_technology: "28", nonprofits_activism: "29" };
const uploadRows = rowsOf("post_youtube", [
  { args: vid, out: [plain()] },
  { args: { ...vid, description: "About it" }, out: [upload({}, {}, "About it")] },
  { args: { ...vid, privacy: "unlisted", madeForKids: true }, out: [plain({ privacy: "unlisted", madeForKids: true })] },
  { args: { ...vid, privacy: "private" }, out: [plain({ privacy: "private" })] },
  { args: vid, env: { YOUTUBE_PUBLIC: "" }, out: [plain({ privacy: "private" })], says: /uploaded as private|stays private/i, except: "soon" },
  { args: { ...vid, tags: ["bag", "#shoes"] }, out: [plain({ tags: ["bag", "shoes"] })] },
  ...Object.entries(CATEGORIES).map(([category, id]) => ({ args: { ...vid, category }, out: [plain({ categoryId: id })] })),
  { args: { ...vid, language: "ckb" }, out: [plain({ defaultLanguage: "ckb" })] },
  { args: { ...vid, language: "Kurdish" }, refused: /language/ },
  { args: { ...vid, audio_language: "ar" }, out: [plain({ defaultAudioLanguage: "ar" })] },
  { args: { ...vid, paid_promotion: true }, out: [plain({ paidPromotion: true })] },
  { args: { ...vid, paid_promotion: false }, out: [plain()] },
  { args: { ...vid, when: WHEN }, out: [{ to: "schedule", when: WHEN, body: plain().body }] },
  { args: { ...vid, when: `${WHEN}+03:00` }, out: [{ to: "schedule", when: WHEN, body: plain().body }] },
  { args: { ...vid, youtube_account: "yt2" }, out: [upload({}, { accounts: { YT: ["yt2"] } }, "")] },
  { args: { ...vid, request_id: "r1" }, out: [plain()], twice: true },
]);

const pic: Args = { video_id: "abcdefghij1", image: "m1" };
const thumbRows = rowsOf("set_youtube_thumbnail", [
  { args: pic, out: [thumb()] },
  { args: { ...pic, image: "p1" }, out: [thumb("p1", "image/png")] },
  { args: { ...pic, image: "m2" }, refused: /picture/ },
  { args: { ...pic, youtube_account: "yt2" }, out: [thumb("m1", "image/jpeg", "yt2")] },
  { args: { ...pic, request_id: "r1" }, out: [thumb()], twice: true },
]);

const edit: Args = { post: "100_1", text: "New text" };
const del: Args = { post: "100_1" };
const changeRows: Row[] = [
  ...rowsOf("edit_facebook_post", [
    { args: edit, yes: true, out: [edited()] },
    { args: { ...edit, confirm_token: "1.not-a-real-token" }, refused: /confirm_token is not valid/ },
    { args: { ...edit, post: "200_1", facebook_account: "200" }, yes: true, out: [edited("200")] },
    { args: { ...edit, request_id: "r1" }, yes: true, out: [edited()], twice: true },
  ]),
  ...rowsOf("delete_facebook_post", [
    { args: del, yes: true, out: [deleted()] },
    { args: { ...del, confirm_token: "1.not-a-real-token" }, refused: /confirm_token is not valid/ },
    { args: { post: "200_1", facebook_account: "200" }, yes: true, out: [deleted("200")] },
    { args: { ...del, request_id: "r1" }, yes: true, out: [deleted()], twice: true },
  ]),
];

const ROWS: Row[] = [
  ...shared("post_now"),
  ...youtubeRows,
  ...shared("schedule_post"),
  { tool: "schedule_post", args: { platforms: ["facebook"], caption: "Bag", media_id: "m1", when: `${WHEN}:00+03:00` }, out: [later(["FB"])] },
  { tool: "schedule_post", args: { platforms: ["facebook"], caption: "Bag", when: "2020-01-01T10:00" }, refused: /minutes from now/ },
  ...instagramRows,
  ...geoRows,
  ...tiktokRows,
  ...uploadRows,
  ...thumbRows,
  ...changeRows,
];

// --- the loop --------------------------------------------------------------------------------------------------------------------------------

const toolOf = (name: string) => mcpTools.find((t) => t.name === name)!;
const short = (a: Args) => JSON.stringify(a).replace(/https:\/\/media\.gituas\.com\/merchant\/t1\//g, "").replace(/"/g, "").slice(1, -1).slice(0, 130);

beforeEach(() => {
  h.sent.length = 0;
  h.audit.length = 0;
  vi.unstubAllEnvs();
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("YOUTUBE_PUBLIC", "1");
});

describe("every option of a posting tool", () => {
  it.each(ROWS.map((r) => [r.tool, short(r.args), r] as const))("%s {%s}", async (name, _title, row) => {
    for (const [k, v] of Object.entries(row.env ?? {})) vi.stubEnv(k, v);
    const tool = toolOf(name);
    // As the server hands them over: through the tool's own schema, which must keep every argument of the row.
    const args = z.object(tool.inputSchema).parse(row.args) as Args;
    const given = Object.keys(row.args).filter((k) => row.args[k] !== undefined);
    expect(given.filter((k) => args[k] === undefined)).toEqual([]);
    h.args = args;
    h.twoPages = !!row.twoPages;

    let r = await tool.run(args, { auth });
    if (row.yes) {
      const token = /confirm_token "([^"]+)"/.exec(r.text)?.[1];
      expect(token, r.text).toBeTruthy();
      expect(h.sent).toEqual([]);
      // A yes is for exactly what was shown: the token must not do it with anything changed.
      for (const [k, v] of Object.entries(args).filter(([k]) => k !== "request_id")) {
        await tool.run({ ...args, [k]: `${String(v)}1`, confirm_token: token }, { auth });
        expect(h.sent, `the token also approved another ${k}`).toEqual([]);
      }
      r = await tool.run({ ...args, confirm_token: token }, { auth });
    }
    for (const sentence of NET) expect(r.text).not.toContain(sentence);
    if (row.refused) {
      expect(r.isError, r.text).toBe(true);
      expect(r.text).toMatch(row.refused);
    } else expect(r.isError, r.text).toBeFalsy();
    expect(h.sent).toEqual(row.out ?? []);
    if (row.says) expect(r.text).toMatch(row.says);

    if (row.twice) {
      expect((await tool.run(args, { auth })).text).toContain("already done");
      expect(h.sent).toEqual(row.out);
    }
  });
});

describe("no tool, option or value is left without a row", () => {
  const GROUP = ["post_now", "schedule_post", "post_instagram", "post_facebook_geo", "post_tiktok", "post_youtube", "set_youtube_thumbnail", "edit_facebook_post", "delete_facebook_post"];

  it("every tool that writes with the post permission is in this group", () => {
    const writes = mcpTools.filter((t) => t.scope === "post" && !t.annotations.readOnlyHint).map((t) => t.name);
    // These post nothing: the Page's own facts, and two ways of adding a file.
    const other = ["update_page_info", "get_upload_link", "add_file_from_url"];
    expect(writes.filter((n) => !other.includes(n) && !GROUP.includes(n))).toEqual([]);
  });

  it("every option, enum value and boolean value has a row", () => {
    const missing: string[] = [];
    for (const name of GROUP) {
      const given = ROWS.filter((r) => r.tool === name).map((r) => r.args);
      if (!given.length) missing.push(name);
      const shape = z.toJSONSchema(z.object(toolOf(name).inputSchema), { io: "input", unrepresentable: "any" }) as { properties: Record<string, { type?: string; enum?: string[]; items?: { enum?: string[] } }> };
      for (const [key, s] of Object.entries(shape.properties)) {
        const used = given.map((a) => a[key]).filter((v) => v !== undefined);
        if (!used.length) missing.push(`${name}.${key}`);
        const values: (string | boolean)[] = s.type === "boolean" ? [true, false] : (s.enum ?? s.items?.enum ?? []);
        for (const v of values) if (!used.flat().includes(v)) missing.push(`${name}.${key}=${String(v)}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every exception is still used", () => {
    expect(Object.keys(EXCEPT).filter((k) => !ROWS.some((r) => r.except === k))).toEqual([]);
  });
});
