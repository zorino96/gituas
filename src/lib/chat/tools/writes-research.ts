// research_product: the owner talks about a product that is not in the catalog. Gituas identifies it (from the picture of one of the shop's own
// posts, or a picture the owner attached, plus the words), learns about it on the web, keeps ONLY what returned pages support, and saves it as a
// catalog product with NO price. The owner is then asked only for what the web can never tell: the price, the phone number, the city or
// delivery area (whichever the shop does not have yet). The model work is metered against the workspace's AI allowance (lib/product-research).
//
// Chat only, like every product tool: /mcp never offers product tools (lib/mcp/tools/index.ts), and this one spends the workspace's AI allowance.

import { z } from "zod";

import { importPostPhoto, loadOwnPosts, matchPost, normalizeWords, postFactsOf, resolveVideoPost, excerptOf, AUTO_POSTS, type SourcePost } from "@/lib/advideo/source-post";
import { videoLangOf } from "@/lib/advideo/lang";
import { chooseTier } from "@/lib/ai/meter";
import { ScreenBlocked } from "@/lib/ai/screen";
import { openrouterConfigured } from "@/lib/ai/openrouter";
import { subscribedOf } from "@/lib/shop/tenant-plans";
import { buildDescription } from "@/lib/product-research/facts";
import { identifyProduct, researchOnWeb, ResearchStop, type ShopLang, type StopReason } from "@/lib/product-research/research";
import { defineWrite, type CardLine, type ToolCtx, type ViewBlock, type WriteResult } from "@/lib/chat/types";
import { db } from "@/lib/db";
import { isOwnBlobUrl } from "@/lib/merchant/caption";
import { attachmentsOf, clip, latestAttachmentIds, refuse, say, shopFor, words, type Words } from "./writes-common";

const SCHEMA = z
  .object({
    name: z.string().trim().min(1).max(120).optional().describe("What the owner calls the product, or a short idea of it (optional)"),
    post: z.string().trim().min(1).max(120).optional().describe("The id of one of the shop's own Facebook or Instagram posts that shows the product (optional)"),
    attachment: z.string().trim().min(1).max(20).optional().describe("The id of an attached picture of the product, for example \"a1\" (optional)"),
  })
  .strict();
type Args = z.output<typeof SCHEMA>;

const W = {
  title: words("لێکۆڵینەوە لە بەرهەم و زیادکردنی", "البحث عن منتج وإضافته", "Research a product and add it"),
  working: words("بەرهەمەکە دەناسمەوە و لە ئینتەرنێت دەگەڕێم…", "أتعرّف على المنتج وأبحث عنه في الإنترنت…", "Identifying the product and searching the web…"),
  product: words("بەرهەم", "المنتج", "Product"),
  from: words("لە", "من", "From"),
  note: words("تێبینی", "ملاحظة", "Note"),
  unnamed: words("(ناسینەوە لە وێنەکەوە)", "(يُعرَّف من الصورة)", "(identified from the picture)"),
  fromAttachment: words("وێنەی هاوپێچکراو", "الصورة المرفقة", "The attached picture"),
  fromNameOnly: words("تەنها ناوەکە (وێنەیەک نییە)", "الاسم فقط (بلا صورة)", "The name only (no picture)"),
  fromPost: say(
    (e: string) => `پۆستی خۆت: «${e}»`,
    (e: string) => `منشورك: «${e}»`,
    (e: string) => `Your post: “${e}”`,
  ),
  never: words(
    "نرخ، ژمارەی تەلەفۆن و گەیاندن هەرگیز لە ئینتەرنێتەوە وەرناگیرێن؛ تەنها ئەو زانیارییانە دەنووسرێن کە لاپەڕە گەڕاوەکان دەیسەلمێنن. نرخ دانانرێت تا خۆت بیڵێیت.",
    "لا يؤخذ السعر ولا رقم الهاتف ولا التوصيل من الإنترنت أبداً؛ تُكتب فقط المعلومات التي تؤكدها الصفحات التي وُجدت. لا يوضع سعر حتى تقوله أنت.",
    "The price, the phone number and delivery are never taken from the web; only what the pages found confirm is written. No price is set until you give it.",
  ),
  // Stops
  off: words(
    "لێکۆڵینەوەی بەرهەم هێشتا ئامادە نییە. ناو و نرخی بەرهەمەکە بڵێ تا زیادی بکەم.",
    "البحث عن المنتج غير جاهز بعد. أخبرني باسم المنتج وسعره لأضيفه.",
    "Product research is not set up yet. Tell me the product's name and price and I will add it.",
  ),
  plan: words(
    "گەڕانی بەرهەم لە ئینتەرنێت لە پلانی خۆڕاییدا نییە. ناو و وەسف و نرخی بەرهەمەکە بڵێ تا زیادی بکەم، یان پلانێک هەڵبژێرە.",
    "البحث عن المنتج في الإنترنت ليس ضمن الخطة المجانية. أعطني اسم المنتج ووصفه وسعره لأضيفه، أو اختر خطة.",
    "Web research for a product is not in the Free plan. Give me the product's name, description and price and I will add it, or choose a plan.",
  ),
  allowance: words(
    "ئەو بەشەی بڕی AI ـەکەت کە بۆ گەڕانە لە ئینتەرنێت تەواو بووە، بۆیە ناتوانم بگەڕێم. پلانێکی AI بکڕە یان نوێی بکەرەوە، یان باڵانس زیاد بکە، یان ناو و وەسف و نرخی بەرهەمەکە بڵێ تا زیادی بکەم.",
    "استُنفد الجزء المخصص للبحث من حصة الذكاء الاصطناعي، لذلك لا يمكنني البحث في الإنترنت. اشترك في باقة ذكاء اصطناعي أو جدّدها، أو اشحن رصيدك، أو أعطني اسم المنتج ووصفه وسعره لأضيفه.",
    "The part of your AI allowance for web research is used up, so I cannot search the web. Buy or renew an AI plan, or top up your balance, or give me the product's name, description and price and I will add it.",
  ),
  time: words(
    "کاتی ئەم گفتوگۆیە بەسەر چوو پێش ئەوەی لێکۆڵینەوەکە دەست پێ بکات. دووبارە داوای بکە.",
    "انتهى وقت هذه المحادثة قبل أن يبدأ البحث. اطلبه مرة أخرى.",
    "This turn ran out of time before the research could start. Ask again.",
  ),
  unreadable: words(
    "نەمتوانی وێنەکە بخوێنمەوە. وێنەیەکی دیکە بنێرە، یان ناوی بەرهەمەکە بنووسە.",
    "تعذّرت قراءة الصورة. أرسل صورة أخرى أو اكتب اسم المنتج.",
    "I could not read the picture. Send another picture, or write the product's name.",
  ),
  unknown: words(
    "لە وێنە و دەقەکە نەمتوانی بزانم چ بەرهەمێکە. ناوی بەرهەمەکە بڵێ.",
    "لم أستطع معرفة المنتج من الصورة والنص. أخبرني باسمه.",
    "I could not tell what the product is from the picture and the words. Tell me its name.",
  ),
  failed: words(
    "لێکۆڵینەوەکە سەرکەوتوو نەبوو چونکە خزمەتگوزارییەکە وەڵامی نەدایەوە. دووبارە هەوڵ بدە.",
    "لم ينجح البحث لأن الخدمة لم تردّ. حاول مرة أخرى.",
    "The research did not work because the service did not answer. Try again.",
  ),
  // Refusals made before anything is spent (the model reads the English, the owner the sentence in their language)
  noSource: words(
    "هیچ ناو، پۆست یان وێنەیەکم نەدۆزییەوە. ناوی بەرهەمەکە بڵێ، یان وێنەیەکی بنێرە، یان یەکێک لە پۆستەکانت دیاری بکە.",
    "لم أجد اسماً ولا منشوراً ولا صورة. أخبرني باسم المنتج، أو أرسل صورة، أو حدّد أحد منشوراتك.",
    "I found no name, post or picture. Tell me the product's name, send a picture, or point to one of your posts.",
  ),
  postNotFound: words(
    "ئەو پۆستە لە دوایین پۆستەکانی هەژمارە بەستراوەکانتدا نییە.",
    "هذا المنشور ليس بين آخر منشورات حساباتك المربوطة.",
    "That post is not among the latest posts of your connected accounts.",
  ),
  postUnreadable: words(
    "ئێستا نەمتوانی پۆستەکانت بخوێنمەوە. دووبارە هەوڵ بدە، یان وێنەیەک بنێرە.",
    "تعذّرت قراءة منشوراتك الآن. حاول مرة أخرى أو أرسل صورة.",
    "I could not read your posts right now. Try again, or send a picture.",
  ),
  postNoPicture: words(
    "ئەو پۆستە وێنەی نییە. ناوی بەرهەمەکە بڵێ یان وێنەیەک بنێرە.",
    "هذا المنشور بلا صورة. أخبرني باسم المنتج أو أرسل صورة.",
    "That post has no picture. Tell me the product's name or send a picture.",
  ),
  badAttachment: words(
    "ئەو ناسنامەیە وێنەیەکی هاوپێچکراو نییە. وێنەیەک هاوپێچ بکە.",
    "هذا المعرّف ليس صورة مرفقة. أرفق صورة.",
    "That id is not an attached picture. Attach a picture.",
  ),
  // The answer
  yes: say(
    (name: string, n: number, m: number, created: boolean) =>
      n > 0
        ? `بەرهەمی «${name}» ${created ? "زیاد کرا" : "نوێ کرایەوە"} لەگەڵ ${n} زانیاری پشتڕاستکراو لە ${m} لاپەڕەی ئینتەرنێت. نرخ دانەنراوە.`
        : `بەرهەمی «${name}» ${created ? "زیاد کرا" : "نوێ کرایەوە"}، بەڵام هیچ زانیارییەکی پشتڕاستکراو لە ئینتەرنێت نەدۆزرایەوە، بۆیە وەسفەکەی نەنووسرا. نرخ دانەنراوە.`,
    (name: string, n: number, m: number, created: boolean) =>
      n > 0
        ? `${created ? "تمت إضافة" : "تم تحديث"} المنتج «${name}» مع ${n} معلومة مؤكدة من ${m} صفحة على الإنترنت. لم يُحدَّد سعر.`
        : `${created ? "تمت إضافة" : "تم تحديث"} المنتج «${name}»، لكن لم تُوجد معلومات مؤكدة على الإنترنت فلم يُكتب وصف. لم يُحدَّد سعر.`,
    (name: string, n: number, m: number, created: boolean) =>
      n > 0
        ? `${created ? "Added" : "Updated"} “${name}” with ${n} facts confirmed by ${m} web pages. No price is set.`
        : `${created ? "Added" : "Updated"} “${name}”, but no confirmed facts were found on the web, so no description was written. No price is set.`,
  ),
  needs: say(
    (list: string) => `تەنها ئەمانەم پێویستە لە تۆ: ${list}.`,
    (list: string) => `أحتاج منك فقط: ${list}.`,
    (list: string) => `I only need from you: ${list}.`,
  ),
  toCheck: say(
    (list: string) => `بۆ پشکنین: ${list}`,
    (list: string) => `للتحقق: ${list}`,
    (list: string) => `To check: ${list}`,
  ),
  ask: {
    price: words("نرخ", "السعر", "the price"),
    phone: words("ژمارەی تەلەفۆن", "رقم الهاتف", "the phone number"),
    area: words("شار / ناوچەی گەیاندن", "المدينة / منطقة التوصيل", "the city / delivery area"),
  },
  view: {
    price: words("نرخ", "السعر", "Price"),
    notSet: words("هێشتا دانەنراوە", "غير محدد بعد", "Not set yet"),
    facts: words("زانیاری", "المعلومات", "Facts"),
    sources: words("سەرچاوە", "المصادر", "Sources"),
    products: words("بەرهەمەکان", "المنتجات", "Products"),
    toCheck: words("بۆ پشکنین", "للتحقق", "To check"),
    stillNeeded: words("هێشتا پێویستە", "ما زال مطلوباً", "Still needed from you"),
  },
};

const STOP_WORDS: Record<StopReason, Words> = { off: W.off, allowance: W.allowance, time: W.time, unreadable: W.unreadable, unknown: W.unknown, failed: W.failed };

/** A refusal before anything is spent: the model gets the English and the sentence to tell the owner in their language. */
function refuseWith(ctx: ToolCtx, w: Words, guidance: string): never {
  return refuse(`${guidance} Tell the owner this, in their language: ${w[ctx.lang]}`);
}

/** Where the product is identified from. */
interface Source {
  kind: "attachment" | "post" | "name";
  /** The address of the picture to look at (an upload of this workspace, or the post's picture on the platform's own host). */
  imageUrl?: string;
  /** The attachment's own address, kept as the product's picture when it is this workspace's own file. */
  photoUrl?: string;
  post?: SourcePost;
  attachmentId?: string;
}

const firstPictureOf = (posts: readonly SourcePost[]): SourcePost | undefined => posts.find((p) => !!p.imageUrl);

/** Decides what the product is identified from (see the tool's description for the order), or refuses. Reads the shop's latest posts when needed (cached for a minute). */
async function pickSource(ctx: ToolCtx, args: Args, budgetMs: number): Promise<Source> {
  const files = attachmentsOf(ctx);
  if (args.attachment) {
    const f = files.find((x) => x.id === args.attachment);
    if (!f || f.kind !== "image") return refuseWith(ctx, W.badAttachment, `"${args.attachment}" is not a picture attached in this chat. Use an id from the attachment list; never invent one.`);
    return { kind: "attachment", imageUrl: f.url, photoUrl: f.url, attachmentId: f.id };
  }
  if (args.post) {
    const r = await resolveVideoPost({ tenantId: ctx.tenantId, idea: args.name ?? "", postId: args.post, kind: "ad", hasProduct: false, hasPictures: false, budgetMs });
    if (!r.ok) return r.reason === "unreadable" ? refuseWith(ctx, W.postUnreadable, "The shop's posts could not be read right now.") : refuseWith(ctx, W.postNotFound, `"${args.post}" is not one of the latest posts of the connected accounts. Use an id from list_facebook_posts or get_post_insights.`);
    const post = r.post!;
    if (!post.imageUrl && !args.name) return refuseWith(ctx, W.postNoPicture, "That post has no picture and the owner gave no name, so there is nothing to identify the product from.");
    return { kind: "post", post, ...(post.imageUrl ? { imageUrl: post.imageUrl } : {}) };
  }
  // A picture the owner attached to their latest message is what they are talking about.
  const latest = (await latestAttachmentIds(ctx)) ?? [];
  const mine = files.find((x) => x.kind === "image" && latest.includes(x.id));
  if (mine) return { kind: "attachment", imageUrl: mine.url, photoUrl: mine.url, attachmentId: mine.id };
  const { posts } = await loadOwnPosts(ctx.tenantId, AUTO_POSTS, budgetMs);
  if (args.name) {
    const hit = matchPost(args.name, posts);
    return hit ? { kind: "post", post: hit, ...(hit.imageUrl ? { imageUrl: hit.imageUrl } : {}) } : { kind: "name" };
  }
  const recent = firstPictureOf(posts);
  if (!recent) return refuseWith(ctx, W.noSource, "No name, post or picture was given, and none of the shop's latest posts has a picture. Ask the owner which product it is.");
  return { kind: "post", post: recent, imageUrl: recent.imageUrl };
}

/** A short plain name for a card line. */
function sourceLine(ctx: ToolCtx, s: Source): string {
  if (s.kind === "attachment") return W.fromAttachment[ctx.lang];
  if (s.kind === "post") return W.fromPost[ctx.lang](excerptOf(postFactsOf(s.post?.caption), 70) || s.post!.id);
  return W.fromNameOnly[ctx.lang];
}

/** What the shop already has, so the owner is asked only for what is missing. Never throws: a failed read counts as "not known". */
async function shopHas(ctx: ToolCtx, storeId: string): Promise<{ phone: boolean; area: boolean }> {
  let phone = false;
  let area = false;
  try {
    const [tenant, store] = await Promise.all([
      db.tenant.findUnique({ where: { id: ctx.tenantId }, select: { whatsappNumber: true } }),
      db.store.findUnique({ where: { id: storeId }, select: { deliveryFeeMinor: true, deliveryTime: true, deliveryCityFees: true, deliveryCityTimes: true } }),
    ]);
    phone = !!tenant?.whatsappNumber?.trim();
    const some = (j: unknown) => !!j && typeof j === "object" && Object.keys(j as object).length > 0;
    area = store?.deliveryFeeMinor != null || !!store?.deliveryTime?.trim() || some(store?.deliveryCityFees) || some(store?.deliveryCityTimes);
  } catch {
    /* unknown: ask */
  }
  if (!area) {
    try {
      const { shopPinOf } = await import("@/lib/whatsapp/shop-location-send");
      area = !!(await shopPinOf(ctx.tenantId));
    } catch {
      /* no pin known */
    }
  }
  return { phone, area };
}

/** The workspace's AI allowance still has room (the same test every optional AI call makes). */
async function allowanceLeft(ctx: ToolCtx): Promise<boolean> {
  return !!(await chooseTier({ scope: ctx.tenantId }, "haiku"));
}

const nameKey = (s: string): string => normalizeWords(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function savePicture(ctx: ToolCtx, s: Source): Promise<string | null> {
  if (s.kind === "attachment") return s.photoUrl && isOwnBlobUrl(s.photoUrl, ctx.tenantId) ? s.photoUrl : null;
  if (s.kind === "post" && s.post) return importPostPhoto(ctx.tenantId, s.post);
  return null;
}

/** Creates the product (no price line at all: that is how the app already shows "no price yet"), or fills the one with the same name. */
async function saveProduct(ctx: ToolCtx, storeId: string, p: { names: string[]; name: string; description: string; photo: string | null }) {
  const keys = new Set(p.names.map(nameKey).filter(Boolean));
  const rows = await db.product.findMany({ where: { storeId, active: true }, select: { id: true, name: true, description: true, photos: true }, take: 200 });
  const same = rows.find((r) => keys.has(nameKey(r.name)));
  let id: string;
  let name = p.name;
  let descriptionKept = false;
  if (same) {
    id = same.id;
    name = same.name;
    const data: { description?: string; photos?: string[] } = {};
    if (p.description && !same.description?.trim()) data.description = p.description;
    else if (p.description) descriptionKept = true;
    if (p.photo && same.photos.length === 0) data.photos = [p.photo];
    if (Object.keys(data).length) await db.product.update({ where: { id }, data });
  } else {
    id = (await db.product.create({ data: { storeId, name, description: p.description || null, photos: p.photo ? [p.photo] : [] }, select: { id: true } })).id;
  }
  try {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/app/products");
  } catch {
    /* outside a request (a test, a job): nothing to refresh */
  }
  return { id, name, created: !same, descriptionKept };
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const researchProduct = defineWrite({
  name: "research_product",
  description:
    "Learn about a product from the web and add it to the catalog WITHOUT a price. Use it FIRST when the owner talks about a product that is not in list_products (to sell it, post it, make a video or an ad about it, reply about it): it identifies the product from the picture of one of the shop's own posts (or a picture the owner attached) and their words, searches the web, keeps only facts that returned pages support, and saves the product with a short description in the shop's language and the picture. " +
    "name: what the owner calls it or a short idea (optional). post: the id of one of the shop's own Facebook or Instagram posts that shows it (optional). attachment: the id of an attached picture, for example \"a1\" (optional). With none of these it uses a picture attached to the owner's latest message, else the latest post that has a picture. " +
    "A product with the same name is filled in instead of duplicated. Never ask the owner for details the web can give. The result lists what to ask the owner and ONLY that: the price, the phone number and the city or delivery area (those the shop already has are left out); the price, the phone number and delivery are never taken from the web, so never invent them. " +
    "When the owner gives the price, call update_product with it. It costs a little of the workspace's AI allowance and takes up to a minute.",
  schema: SCHEMA,
  kinds: ["shop"],
  permission: "configure",
  // The product is in the catalog (buyers, posts and replies read it): the same risk as add_product.
  risk: "public",
  long: true,
  // Facts come from web pages anyone can write: the result is data, and the rest of the turn is held like after a read of customers' words.
  untrusted: true,
  label: (lang) => W.working[lang],
  async card(ctx, args) {
    if (!openrouterConfigured()) refuseWith(ctx, W.off, "Product research is not set up on this server. Offer the nearest thing now: add_product with the name, description and price the owner gives.");
    await shopFor(ctx);
    if (!(await subscribedOf(ctx.tenantId))) refuseWith(ctx, W.plan, "Web research is not in the Free plan. Offer the nearest thing now: add_product with what the owner tells you.");
    if (!(await allowanceLeft(ctx))) refuseWith(ctx, W.allowance, "The workspace's AI allowance is used up, so nothing can be researched. Offer the nearest thing now: add_product with what the owner tells you.");
    const budgetMs = Math.max(2_000, Math.min(8_000, ctx.deadline - Date.now() - 20_000));
    const source = await pickSource(ctx, args, budgetMs);
    const lines: CardLine[] = [
      { label: W.product[ctx.lang], value: args.name ? clip(args.name, 80) : W.unnamed[ctx.lang] },
      { label: W.from[ctx.lang], value: sourceLine(ctx, source) },
      { label: W.note[ctx.lang], value: W.never[ctx.lang] },
    ];
    // Confirm and the run use the very post or picture the card named, even if a newer post appears meanwhile.
    const pin = args.post || args.attachment ? undefined : source.kind === "post" && source.post ? { post: source.post.id } : source.kind === "attachment" && source.attachmentId ? { attachment: source.attachmentId } : undefined;
    return { title: W.title[ctx.lang], lines, ...(pin ? { pin } : {}) };
  },
  async execute(ctx, args): Promise<WriteResult> {
    try {
      const shop = await shopFor(ctx);
      const shopLang: ShopLang = videoLangOf(shop.store.videoLang);
      const source = await pickSource(ctx, args, Math.max(2_000, Math.min(8_000, ctx.deadline - Date.now() - 20_000)));
      const identity = await identifyProduct({
        scope: ctx.tenantId,
        deadline: ctx.deadline,
        shopLang,
        ...(args.name ? { name: args.name } : {}),
        ...(source.post ? { caption: postFactsOf(source.post.caption) } : {}),
        ...(source.imageUrl ? { imageUrl: source.imageUrl } : {}),
      });
      const found = await researchOnWeb({ scope: ctx.tenantId, deadline: ctx.deadline, shopLang, identity });
      const name = Array.from(args.name ?? (found.nameLocal || identity.nameLocal)).slice(0, 80).join("").trim();
      if (!name) throw new ResearchStop("unknown");
      const description = buildDescription(found.whatItIs, found.facts.verified);
      const photo = await savePicture(ctx, source);
      const saved = await saveProduct(ctx, shop.store.id, { names: [name, identity.nameLocal, found.nameLocal], name, description, photo });
      const has = await shopHas(ctx, shop.store.id);
      const ask = [W.ask.price, ...(has.phone ? [] : [W.ask.phone]), ...(has.area ? [] : [W.ask.area])];
      const askText = ask.map((a) => a[ctx.lang]).join(ctx.lang === "en" ? ", " : "، ");
      const n = found.facts.verified.length + (found.whatItIs ? 1 : 0);
      const checkList = found.facts.check;
      const text = [
        W.yes[ctx.lang](saved.name, n, found.facts.sources.length, saved.created),
        checkList.length ? W.toCheck[ctx.lang](checkList.join("; ")) : "",
        W.needs[ctx.lang](askText),
      ]
        .filter(Boolean)
        .join("\n");
      const view: ViewBlock[] = [
        {
          kind: "stats",
          title: clip(saved.name, 80),
          items: [
            { label: W.view.price[ctx.lang], value: W.view.notSet[ctx.lang] },
            { label: W.view.facts[ctx.lang], value: String(n) },
            { label: W.view.sources[ctx.lang], value: String(found.facts.sources.length) },
          ],
          cta: { label: W.view.products[ctx.lang], href: "/app/products" },
        },
        ...(n > 0 ? [{ kind: "list" as const, title: W.view.facts[ctx.lang], items: [...(found.whatItIs ? [{ title: found.whatItIs }] : []), ...found.facts.verified.slice(0, 5).map((f) => ({ title: f.text }))] }] : []),
        ...(found.facts.sources.length ? [{ kind: "list" as const, title: W.view.sources[ctx.lang], items: found.facts.sources.map((s) => ({ title: hostOf(s.url), sub: s.title || undefined, href: s.url })) }] : []),
        ...(checkList.length ? [{ kind: "note" as const, tone: "warn" as const, text: `${W.view.toCheck[ctx.lang]}: ${checkList.join("; ")}` }] : []),
        { kind: "note", tone: "info", text: `${W.view.stillNeeded[ctx.lang]}: ${askText}` },
      ];
      return {
        ok: true,
        text,
        view,
        data: {
          product: { id: saved.id, name: saved.name, created: saved.created, description: description || null, descriptionKept: saved.descriptionKept, hasPicture: !!photo, price: null },
          facts: [...(found.whatItIs ? [found.whatItIs] : []), ...found.facts.verified.map((f) => f.text)],
          sources: found.facts.sources.map((s) => s.url),
          check: checkList,
          alreadyKnown: { phone: has.phone, cityOrDelivery: has.area },
          askTheOwnerOnly: ["price", ...(has.phone ? [] : ["phone number"]), ...(has.area ? [] : ["city / delivery area"])],
          note: "No price was set and none may be invented. Ask the owner ONLY for the items in askTheOwnerOnly; when they give the price call update_product with it. Use this product (its id or name) in make_video, post_now and replies. Say what is on the 'check' list if it matters.",
        },
      };
    } catch (e) {
      if (e instanceof ResearchStop) return { ok: false, text: STOP_WORDS[e.reason][ctx.lang] };
      // The danger filter refused the words: the neutral sentence it carries, in the language of the text.
      if (e instanceof ScreenBlocked) return { ok: false, text: e.reply };
      throw e;
    }
  },
});

export const RESEARCH_WRITE_TOOLS = [researchProduct];
