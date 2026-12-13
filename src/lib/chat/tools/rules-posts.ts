// "Only this post": the posts an owner rule names, found among the shop's OWN posts. The model passes a link or an id; what is stored is
// what Meta says: the exact id (the one its comment events carry), the platform, the post's own link and the first words of its caption.
// Nothing a model wrote about a post is kept, and a post that is not the shop's own is refused, never guessed.
//
// Which id a comment event carries (src/lib/shop/webhook-parse.ts): on Instagram the media id; on Facebook "pageid_postid", and for a
// video or a reel sometimes "pageid_videoid". So a Facebook post is stored with both, and both come from Meta's answer about that post.

import { parsePostRef, type PostRef } from "@/lib/publishers/post-comments";
import { FB_V } from "@/lib/publishers/facebook";
import { HOST, V as IG_V } from "@/lib/publishers/instagram";
import { accountFor, type StoreAccount } from "@/lib/shop/meta-client";
import { postGap, type PostGap } from "@/lib/shop/rules/db";
import { parseRuleSpec, type RulePost, type RuleSpecT } from "@/lib/shop/rules/spec";
import type { PostPlatform } from "@/lib/shop/rules/types";
import { refuse } from "./writes-common";

/** The whole lookup of one tool call, whatever the number of posts (a card has 10 seconds in all). */
const LOOKUP_MS = 6_500;
const CALL_MS = 4_000;
/** Pages of 100 of the account's newest posts looked through to find a post by its link. */
const FIND_PAGES = 4;

interface RuleShop {
  fbPageId: string | null;
  igUserId: string | null;
}
type Found = { state: "found"; post: RulePost } | { state: "not_found" | "failed" };

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** One Graph read: its JSON, "none" when Meta says there is no such thing (or not for this account), null when it could not be asked. */
async function read(url: string, left: () => number): Promise<Obj | "none" | null> {
  const ms = Math.min(CALL_MS, left());
  if (ms < 300) return null;
  try {
    const u = new URL(url);
    if (u.origin !== HOST && u.origin !== new URL(FB_V).origin) return null;
    const r = await fetch(u, { signal: AbortSignal.timeout(ms) });
    const j = (await r.json().catch(() => null)) as Obj | null;
    if (r.ok && j && !j.error) return j;
    // 100 / 803: no such thing (or no such field on it); 10 / 200: not this account's to read. Anything else (a limit, a dead token) is no answer.
    return r.status === 404 || [10, 100, 200, 803].includes(Number((j?.error as Obj | undefined)?.code)) ? "none" : null;
  } catch {
    return null;
  }
}

/** The account's own posts, newest first, until one fits. */
async function search(first: string, fits: (p: Obj) => boolean, left: () => number): Promise<Obj | "none" | null> {
  let url: string | null = first;
  for (let n = 0; url && n < FIND_PAGES; n++) {
    const page: Obj | "none" | null = await read(url, left);
    if (!page || page === "none") return null;
    const hit = (Array.isArray(page.data) ? (page.data as Obj[]) : []).find(fits);
    if (hit) return hit;
    url = str((page.paging as Obj | undefined)?.next);
  }
  return "none";
}

/** The first words of a caption on one line, without characters that cannot be seen (the joiners Kurdish and Arabic need stay). */
function captionOf(v: unknown): string | undefined {
  const line = [...(str(v) ?? "").replace(/\s+/g, " ")].filter((ch) => !/[\p{Cc}\p{Cf}]/u.test(ch) || ch.codePointAt(0) === 0x200c || ch.codePointAt(0) === 0x200d);
  return line.slice(0, 80).join("").trim() || undefined;
}
const dateOf = (v: unknown): string | undefined => {
  const d = new Date(str(v) ?? NaN);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};
const shape = (platform: PostPlatform, p: { id: string; link: string | null; caption: unknown; at: unknown; also?: string[] }, given: string): RulePost => {
  const also = [...new Set(p.also ?? [])].filter((x) => x !== p.id).slice(0, 8);
  const caption = captionOf(p.caption);
  const at = dateOf(p.at);
  return { post: p.link && p.link.length <= 600 ? p.link : given, platform, id: p.id, ...(also.length ? { also } : {}), ...(caption ? { caption } : {}), ...(at ? { at } : {}) };
};

async function findInstagram(acc: StoreAccount, ref: PostRef, given: string, left: () => number): Promise<Found> {
  const tok = `access_token=${encodeURIComponent(acc.token)}`;
  const fits = (m: Obj) => (ref.shortcode ? m.shortcode === ref.shortcode || (str(m.permalink) ?? "").split("/").includes(ref.shortcode) : ref.ids.includes(String(m.id)));
  const m = await search(`${IG_V}/${acc.accountId}/media?fields=id,shortcode,permalink,caption,timestamp&limit=100&${tok}`, fits, left);
  if (!m || m === "none") return { state: m ? "not_found" : "failed" };
  return { state: "found", post: shape("META_INSTAGRAM", { id: String(m.id), link: str(m.permalink), caption: m.caption, at: m.timestamp }, given) };
}

const FB_FIELDS = "id,message,permalink_url,created_time,from{id}";

async function findFacebook(acc: StoreAccount, ref: PostRef, given: string, left: () => number): Promise<Found> {
  const page = acc.accountId;
  const tok = `access_token=${encodeURIComponent(acc.token)}`;
  const node = (id: string, fields: string) => read(`${FB_V}/${encodeURIComponent(id)}?fields=${fields}&${tok}`, left);
  const fromPage = (p: Obj) => {
    const from = str((p.from as Obj | undefined)?.id);
    return !from || from === page;
  };
  /** The Page's own post: its id begins with the Page's id, and no visitor wrote it. */
  const own = (p: Obj | "none" | null): p is Obj => !!p && p !== "none" && (str(p.id) ?? "").startsWith(`${page}_`) && fromPage(p);
  const full = (id: string) => (id.includes("_") ? id : `${page}_${id}`);
  /** The ids a post's own link names: for a video or a reel that is the video's id, not the post's. */
  const idsIn = (p: Obj) => parsePostRef(str(p.permalink_url) ?? "")?.ids ?? [];

  let asked = true; // every question got an answer: only then is "not found" true
  let post: Obj | null = null;
  const note = <T>(r: T | null): T | null => {
    if (r === null) asked = false;
    return r;
  };
  for (const id of ref.ids.map(full).filter((x, i, all) => x.startsWith(`${page}_`) && all.indexOf(x) === i)) {
    const p = note(await node(id, FB_FIELDS));
    if (own(p)) {
      post = p;
      break;
    }
  }
  const bare = ref.ids.filter((id) => !id.includes("_"));
  if (!post) {
    const fits = (p: Obj) => own(p) && (ref.tokens.some((t) => (str(p.permalink_url) ?? "").includes(t)) || ref.ids.some((id) => p.id === full(id) || idsIn(p).includes(id)));
    const p = note(await search(`${FB_V}/${page}/feed?fields=${FB_FIELDS}&limit=100&${tok}`, fits, left));
    if (p && p !== "none") post = p;
  }
  // A photo names the post it belongs to.
  for (const id of post ? [] : bare) {
    const photo = await node(id, "page_story_id,from{id}");
    const story = photo && photo !== "none" && fromPage(photo) ? str(photo.page_story_id) : null;
    const p = story?.startsWith(`${page}_`) ? await node(story, FB_FIELDS) : null;
    if (own(p)) {
      post = p;
      break;
    }
  }
  // A video or a reel that is not in the Page's feed: the Page must be its author by Meta's own word.
  for (const id of post ? [] : bare) {
    const v = await node(id, "id,description,permalink_url,created_time,from{id}");
    if (v && v !== "none" && v.id === id && str((v.from as Obj | undefined)?.id) === page) {
      const link = str(v.permalink_url);
      post = { id: `${page}_${id}`, message: v.description, created_time: v.created_time, permalink_url: link?.startsWith("/") ? `https://www.facebook.com${link}` : link };
      break;
    }
  }
  if (!post) return { state: asked ? "not_found" : "failed" };

  const id = str(post.id)!;
  const link = str(post.permalink_url);
  const also = new Set(idsIn(post).filter((x) => x !== page).flatMap((x) => (x.includes("_") ? (x.startsWith(`${page}_`) ? [x] : []) : [x, `${page}_${x}`])));
  // A video's own record may name its post: the id an event carries when the link only gave the video's. Best effort.
  const video = /\/(?:videos?|reels?|watch)\b/i.test(link ?? "") ? [...also].find((x) => !x.includes("_")) : undefined;
  if (video) {
    const v = await node(video, "post_id,from{id}");
    const story = v && v !== "none" && str((v.from as Obj | undefined)?.id) === page ? str(v.post_id) : null;
    if (story && /^\d+(_\d+)?$/.test(story) && full(story).startsWith(`${page}_`)) also.add(full(story));
  }
  return { state: "found", post: shape("META_FACEBOOK", { id, link, caption: post.message, at: post.created_time, also: [...also] }, given) };
}

/**
 * The rule with its posts found: every post of the spec is looked up again from its link (or id), whatever ids came with it, and the
 * finished spec is checked once more, because its platforms are now known. A rule that names no post is returned as it is.
 */
export async function withPosts(tenantId: string, shop: RuleShop, spec: RuleSpecT, deadline: number): Promise<RuleSpecT> {
  const wanted = spec.trigger.posts;
  if (!wanted) return spec;
  const until = Math.min(deadline, Date.now() + LOOKUP_MS);
  const left = () => until - Date.now();
  const accounts = new Map<PostPlatform, Promise<StoreAccount | null>>();
  const account = (p: PostPlatform) => {
    if (!accounts.has(p)) accounts.set(p, accountFor({ tenantId, fbPageId: shop.fbPageId, igUserId: shop.igUserId }, p));
    return accounts.get(p)!;
  };

  const posts = await Promise.all(
    wanted.map(async (w): Promise<RulePost> => {
      const given = w.post.slice(0, 120);
      const ref = parsePostRef(w.post) ?? (w.id ? parsePostRef(w.id) : null);
      if (!ref) {
        return refuse(`"${given}" is not a link to one Facebook or Instagram post that can be read. For a Facebook post, look for it with list_facebook_posts (tool group facebook_page) and pass its id; otherwise ask the owner to open the post, copy its link and paste it here.`);
      }
      // A bare id does not say where it is from: Instagram's are 17 digits that begin with 17 or 18, Facebook's often carry the Page's id.
      const guess: PostPlatform[] = /^1[78]\d{15}$/.test(ref.ids[0] ?? "") ? ["META_INSTAGRAM", "META_FACEBOOK"] : ["META_FACEBOOK", "META_INSTAGRAM"];
      const where: PostPlatform[] = ref.platform ? [ref.platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK"] : w.platform ? [w.platform] : guess;
      let failed = false;
      let connected = false;
      for (const p of where) {
        const acc = await account(p);
        if (!acc) continue;
        connected = true;
        const r = p === "META_INSTAGRAM" ? await findInstagram(acc, ref, w.post, left) : await findFacebook(acc, ref, w.post, left);
        if (r.state === "found") return r.post;
        if (r.state === "failed") failed = true;
      }
      if (!connected) return refuse(`That post (${given}) cannot be looked up: this shop has no working ${where[0] === "META_INSTAGRAM" ? "Instagram account" : "Facebook Page"} connected. Call show_accounts.`);
      if (failed) return refuse(`The post ${given} could not be looked up just now (Meta did not answer). Nothing was saved. Try once more; never make the rule for all posts instead.`);
      return refuse(`The post ${given} was not found among this shop's own posts. The rule cannot be made for it. ${ref.platform === "FB" ? "Facebook gives one post several links: look for it with list_facebook_posts (tool group facebook_page) and pass its id. " : ""}Check the link, and that the right account (and, with several shops, the right shop) is meant. Never make the rule for all posts instead without asking the owner.`);
    }),
  );
  const parsed = parseRuleSpec({ ...spec, trigger: { ...spec.trigger, posts } });
  if (!parsed.ok) return refuse(`The rule is not valid: ${parsed.issues.join("; ")}`);
  return parsed.spec;
}

/** Every named post was really found (the form a rule is stored in). True for a rule that names none. */
export const postsFound = (spec: RuleSpecT): boolean => (spec.trigger.posts ?? []).every((p) => !!p.id && !!p.platform);

/** The named posts that automatic replies leave alone, and why: the rule would never act on them. A check that fails says nothing. */
export async function postGaps(storeId: string, spec: RuleSpecT): Promise<{ post: RulePost; gap: PostGap }[]> {
  const all = await Promise.all((spec.trigger.posts ?? []).map(async (post) => ({ post, gap: await postGap(storeId, post).catch(() => null) })));
  return all.filter((x): x is { post: RulePost; gap: PostGap } => x.gap !== null);
}

/** The same fact for the model, with what would put it right. */
export const GAP_FOR_MODEL: Record<PostGap, string> = {
  post_off: "automatic replies are switched off for this post, so the rule will send nothing on it. The owner switches them on for the post on the Auto replies page (/app/automation).",
  post_expired: "the post is older than the days automatic replies run for, so the rule will send nothing on it. For a post nobody has commented on yet, a higher expiryDays (set_shop_options, only with the owner's yes) covers it; otherwise it works on a newer post.",
  post_before_stop: "the post is older than the date before which the owner wants no automatic replies (Auto replies page, /app/automation), so the rule will send nothing on it until that date is changed.",
  post_slots: "the plan answers comments on a limited number of the newest posts and this post is not one of them, so the rule will send nothing on it. A higher plan (get_plan_usage) covers more posts.",
};
