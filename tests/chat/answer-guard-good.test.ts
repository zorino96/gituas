import { describe, expect, it } from "vitest";

import { checkAnswer, guardAnswer, repairToolNames, type AnswerFacts, type LedgerLine } from "@/lib/chat/answer-guard";
import { ownerCorpus } from "@/lib/chat/guard";
import { answerLanguageOf } from "@/lib/chat/language";

// Good answers, as they are written in real chats: not one of them may be called wrong. A false alarm costs the owner a second model call and
// can put a sentence under a true answer that says it is not true.

const line = (tool: string, result: unknown, args: unknown = {}, write = true): LedgerLine => ({ tool, write, args: JSON.stringify(args), content: JSON.stringify(result) });
const done = (tool: string, args?: unknown) => line(tool, { status: "done", text: "Done." }, args);
const failed = (tool: string, args?: unknown) => line(tool, { status: "failed", text: "It did not work." }, args);
const refused = (tool: string, args?: unknown) => line(tool, { error: "the request was refused" }, args);
const waits = (tool: string, args?: unknown) => line(tool, { status: "awaiting_confirmation", run: "r1" }, args);
const read = (tool: string, data: unknown) => line(tool, data, {}, false);

interface Good {
  owner: string;
  answer: string;
  ledger?: LedgerLine[];
  plan?: string;
  before?: string[];
  /** Earlier words of the owner. */
  said?: string[];
  attached?: boolean;
}

const REPORT = "Finished. Of 5 comments, 3 were answered; public replies: 3. Not sent: 2 (already answered).";

const GOOD: Record<string, Good> = {
  // Sorani
  "ckb: a post went out": { owner: "ئەم وێنەیە ئێستا بڵاو بکەرەوە", answer: "پۆستەکەت لە فەیسبووک و ئینستاگرام بڵاوکرایەوە. https://www.instagram.com/p/Cxyz123/", ledger: [done("post_now", { targets: ["FB", "IG"] })] },
  "ckb: not published yet": { owner: "پۆستەکەم بڵاو بووەوە؟", answer: "هێشتا بڵاو نەکراوەتەوە. کاتژمێر 6ی ئێوارە بڵاو دەکرێتەوە.", ledger: [read("list_scheduled_posts", { total: 1, posts: [] })] },
  "ckb: an English caption that was asked for in plain words": { owner: "کاپشنێکم بە ئینگلیزی بۆ بنووسە بۆ چاکەتی زستان", answer: "Stay warm this winter. Our new coats are here, in every size. Order yours today!" },
  "ckb: English asked for with an Arabic keyboard": { owner: "کاپشنێکم بە ئينگليزي بۆ بنووسە بۆ چاکەت", answer: "Stay warm this winter. Our new coats are here, in every size. Order yours today!" },
  "ckb: a short lead in Sorani and the caption in English": { owner: "کاپشنێکی باش بۆ کڕیارە بیانییەکانم بنووسە", answer: "ئەمە کاپشنەکەتە:\n\nStay warm this winter with our new coats. They are soft, light and made to last for years. Order yours today and we will bring it to your door tomorrow." },
  "ckb: a short lead in Sorani and the caption in Arabic": { owner: "کاپشنێک بۆ کڕیارەکانی بەغدا بنووسە", answer: "ئەمە کاپشنەکەتە:\n\nوصلت تشكيلة الشتاء الجديدة! معاطف دافئة بكل المقاسات والألوان. التوصيل إلى جميع المحافظات والدفع عند الاستلام. راسلنا الآن للطلب." },
  "ckb: prices, brands and units": { owner: "نرخی کاڵاکانم پیشان بدە", answer: "- Nike Air Max 90: 85,000 دینار\n- iPhone 15 Pro Max: 1,450,000 دینار\n- برنجی 10kgی: 25,000 دینار\n- کراس بە سایزی XL و بەxl: 15,000", ledger: [read("list_products", { total: 4 })] },
  "ckb: a phone called Pro Max was chosen": { owner: "وێنەی ئایفۆنەکە بەکاربهێنە", answer: "وێنەی iPhone 15 Pro Max هەڵبژێردرا. ئێستا چی لەسەر بنووسم؟", plan: "FREE" },
  "ckb: hashtags": { owner: "هاشتاگم بۆ بنووسە", answer: "#هەولێر #سلێمانی #erbil #kurdistan #fashion_kurdistan #کراسی_نوێ" },
  "ckb: which one to cancel, after a refusal": { owner: "پۆستەکەم هەڵبوەشێنەرەوە", answer: "دوو پۆستت هەیە: یەکێکیان بۆ کاتژمێر 6 خشتەکراوە و ئەوی تر بۆ 9. کامیان هەڵبوەشێنمەوە؟", ledger: [refused("cancel_scheduled_post")] },
  "ckb: nothing is scheduled, so nothing goes out": { owner: "هەموو پۆستە خشتەکراوەکان هەڵبوەشێنەرەوە", answer: "هیچ پۆستێکی خشتەکراوت نییە، بۆیە هیچ پۆستێک بڵاو ناکرێتەوە.", ledger: [refused("cancel_scheduled_post", { post: "x" }), read("list_scheduled_posts", { total: 0, shown: 0, posts: [] })] },
  "ckb: Instagram refused it": { owner: "بڵاوی بکەرەوە", answer: "لە فەیسبووک بڵاوکرایەوە، بەڵام ئینستاگرام ڕەتی کردەوە چونکە شێوەی ڤیدیۆکە گونجاو نەبوو.", ledger: [done("post_now", { targets: ["FB"] }), failed("post_instagram")] },
  "ckb: advice on where to share": { owner: "چۆن زیاتر بفرۆشم؟", answer: "1. هەموو ڕۆژێک ستۆری دابنێ.\n2. لینکی پەڕەکەت لە گروپەکانی تێلیگرام و سناپچات بڵاو بکەرەوە.\n3. زوو وەڵامی نامەکان بدەرەوە." },
  "ckb: nothing to install": { owner: "ئەپی گیتواس چۆن دابەزێنم؟", answer: "پێویست ناکات لە App Store هیچ دابەزێنیت. gituas.com لە مۆبایلەکەت بکەرەوە." },
  "ckb: a customer quoted": { owner: "دوا نامە چییە؟", answer: "سارا نووسیویەتی: «is it sent? thank you @sara.k»، هێشتا وەڵام نەدراوەتەوە.", ledger: [read("list_conversations", { untrusted: true, data: { text: "is it sent? thank you @sara.k" } })] },
  "ckb: Latin Sorani from the owner, Sorani back": { owner: "slaw chand comment haya wallam nadrawatawa", answer: "سڵاو، 3 کۆمێنت هێشتا وەڵام نەدراونەتەوە." },
  "ckb: Sorani typed with an Arabic keyboard, Sorani back": { owner: "سلاو جون دتوانم بوستيك بلاو بكموه لسر فيسبوك", answer: "سڵاو! وێنەکە بنێرە و دەقەکەی بنووسە، من بۆت بڵاو دەکەمەوە." },
  "ckb: names with endings": { owner: "ئەکاونتەکانم پیشان بدە", answer: "TikTokەکەت و Instagramەکەت بەستراون. بەYouTubeیش پەیوەستی. PDFەکە و لینکی بەqr ئامادەن." },
  "ckb: the plan card": { owner: "پلانی Pro چەندە؟", answer: "پلانی Pro مانگی 19 دۆلارە. ئێستا لە پلانی Free یت. لە بەشی پلان هەڵیبژێرە و پارەکە بدە.", plan: "FREE" },

  // Arabic
  "ar: a post went out": { owner: "انشر هذه الصورة الآن", answer: "تم نشر المنشور على فيسبوك وإنستغرام.", ledger: [done("post_now", { targets: ["FB", "IG"] })] },
  "ar: not yet": { owner: "هل نُشر المنشور؟", answer: "لم يُنشر بعد. سيُنشر الساعة 6 مساءً.", ledger: [read("list_scheduled_posts", { total: 1 })] },
  "ar: a Sorani translation that was asked for": { owner: "ترجم هذا النص إلى الكردية: التوصيل مجاني", answer: "گەیاندن بێبەرامبەرە بۆ هەموو شارەکانی کوردستان و عێراق." },
  "ar: a lead and a Sorani caption": { owner: "اكتب لي منشوراً لزبائن أربيل", answer: "هذا نص المنشور لزبائنك:\n\nچاکەتی زستانە گەیشت! بە هەموو ڕەنگ و سایزێک. گەیاندن بۆ هەولێر بێبەرامبەرە. ئێستا نامەمان بۆ بنێرە." },
  "ar: refused by Instagram": { owner: "انشر الفيديو", answer: "تم نشر الفيديو على فيسبوك، لكن إنستغرام رفض الفيديو بسبب أبعاده.", ledger: [done("post_now", { targets: ["FB"] }), failed("post_instagram")] },
  "ar: prices and a link": { owner: "كم سعر المنتج؟", answer: "سعر Adidas Samba OG هو 95,000 دينار: https://gituas.com/app/products?utm_source=post_now&id=12" },
  "ar: a free delivery option": { owner: "فعّل التوصيل المجاني", answer: "تم تفعيل خيار Free Delivery في إعدادات متجرك.", ledger: [done("set_shop_options", { deliveryFee: 0 })], plan: "PRO" },
  "ar: waits for a tap": { owner: "احذف المنتج", answer: "ظهرت لك بطاقة الحذف. بعد الضغط على موافقة سيتم حذف المنتج.", ledger: [waits("archive_product", { product: "a" })] },
  "ar: update another app": { owner: "تطبيق تيك توك لا يفتح الرابط", answer: "حدّث تطبيق TikTok من Google Play ثم افتح الرابط مرة أخرى." },

  // English
  "en: a caption with a lead, in Sorani": { owner: "Write a caption for my customers in Erbil", answer: "Here is your caption:\n\nچاکەتی زستانە گەیشت! بە هەموو ڕەنگ و سایزێک. گەیاندن بۆ هەموو شارەکان هەیە و پارە لە کاتی وەرگرتن دەدرێت. ئێستا نامەمان بۆ بنێرە و داوای بکە." },
  "en: a tag the owner asked for": { owner: "Write a caption and tag my friend's cafe and the photographer", answer: "Morning light and fresh coffee with @cafe.friend\nPhoto by @photographer" },
  "en: an example handle": { owner: "How should people tag us?", answer: "Ask them to write @mypage or @shopname in the story." },
  "en: a handle in an attached picture": { owner: "What does this screenshot say?", answer: "It shows a story of @moon.cafe.erbil with 1,200 views.", attached: true },
  "en: the account you linked in settings": { owner: "Is everything connected?", answer: "Yes. The account you linked in Settings is connected and can post.", ledger: [read("show_accounts", { count: 1 })] },
  "en: where else to share": { owner: "Give me ideas to get more views", answer: "Share the same clip in your Telegram group and on Snapchat, then post a story with a question sticker." },
  "en: the WhatsApp store": { owner: "Is the WhatsApp app connected to Gituas?", answer: "Yes, your WhatsApp store is connected to Gituas and answers messages." },
  "en: install another app": { owner: "Which app do I need for WhatsApp?", answer: "Install WhatsApp Business from Google Play, then connect the number to Gituas." },
  "en: nothing to download": { owner: "Where is the Gituas app?", answer: "There is nothing to download from the App Store: open gituas.com in your browser and add it to the home screen." },
  "en: free delivery": { owner: "turn on free delivery", answer: "Free delivery is activated for all orders over 50,000 IQD.", ledger: [done("set_shop_options", { deliveryFee: 0 })], plan: "PRO" },
  "en: another way worked": { owner: "Post it on Instagram", answer: "Done! Your photo is posted on Instagram.", ledger: [failed("post_now", { targets: ["IG"] }), done("post_instagram", { surface: "feed" })] },
  "en: a wrong call first, then a card that waits": { owner: "Delete the Red Scarf", answer: "The card is on the screen: press Confirm and the Red Scarf is deleted.", ledger: [refused("archive_product", { product: "scarf" }), waits("archive_product", { product: "Red Scarf" })] },
  "en: the same cancel asked twice": { owner: "cancel the 6 pm post", answer: "Done, the 6 pm post is cancelled and will not go out.", ledger: [done("cancel_scheduled_post", { post: "a" }), refused("cancel_scheduled_post", { post: "a" })] },
  "en: a number that is not the batch's": { owner: "What did you do for Sara's order?", answer: "I sent Sara the price, and her order of 5 coats is saved.", before: [REPORT], ledger: [done("send_message", { conversation: "s" })] },
  "en: the rest of the batch answered by hand": { owner: "answer the other two as well", answer: "All 5 comments are answered now.", before: [REPORT], ledger: [done("reply_to_comment", { comment: "a" }), done("reply_to_comment", { comment: "b" })] },
  "en: a list with code": { owner: "How do I put a chat button on my site?", answer: "1. Copy this line:\n```html\n<a href=\"https://wa.me/123\">Chat</a>\n```\n2. Paste it before `</body>`.\n3. Save the page." },
  "en: a hedge about the time": { owner: "Will it go out tonight?", answer: "Yes, at 9 pm. It is not published yet, and you can still change it." },
  "ckb: scheduled for tomorrow, the picture failed and it is said": { owner: "پۆستێک بە وێنەوە بۆ سبەی خشتە بکە", answer: "پۆستەکە بۆ سبەی کاتژمێر 8ی ئێوارە خشتەکرا، بەڵام وێنە نوێیەکە دروست نەبوو، بۆیە وێنە کۆنەکەم بەکارهێنا.", ledger: [failed("make_picture"), done("schedule_post", { targets: ["FB"] })] },
  "ckb: one product changed, another waits": { owner: "نرخەکە بگۆڕە و کراسەکە بسڕەوە", answer: "نرخەکە گۆڕدرا بۆ 25,000. بۆ سڕینەوەی کراسەکە، لەسەر کارتەکە پەسەندکردن دابگرە.", ledger: [done("update_product", { product: "a" }), waits("archive_product", { product: "b" })] },
  "ckb: which model": { owner: "وێنەیەکم بۆ دروست بکە", answer: "بە کام مۆدێل دروستی بکەم؟ هەرزانەکە پێشنیار دەکەم.", ledger: [waits("make_picture")] },
  "ckb: the bot is off": { owner: "وەڵامی خۆکار بوەستێنە", answer: "وەڵامی خۆکار ڕاگیرا. هیچ وەڵامێک بە خۆکاری نانێردرێت تا دووبارە دایدەگیرسێنیت.", ledger: [done("set_auto_replies", { on: false })] },
  "ckb: an ad with a brand and a store": { owner: "کاپشن بۆ دوکانەکەم بنووسە ناوی Laptop Store ە", answer: "«لاپتۆپی نوێ گەیشت! Laptop Store، هەولێر، شەقامی 60 مەتری. نرخ لە 450,000 دینارەوە.»" },
  "ar: a list of orders": { owner: "ما هي طلبات اليوم؟", answer: "لديك 3 طلبات اليوم:\n1. سارة، معطف، 85,000 دينار\n2. أحمد، Nike Air Max، 120,000 دينار\n3. ليلى، لم يُؤكَّد بعد" },
  "ar: the plan in force": { owner: "ما هي باقتي؟", answer: "باقتك الحالية Pro وتم تفعيل كل ميزاتها. تنتهي في 2027-01-10.", plan: "PRO" },
  "ar: an English reply to a foreign customer": { owner: "اكتب رداً بالإنجليزية للزبون", answer: "Hello! Thank you for your message. Yes, we deliver to your city and you can pay when it arrives." },
  "ar: sent to two people": { owner: "أرسل السعر لسارة وأحمد", answer: "تم إرسال السعر إلى سارة وأحمد.", ledger: [done("send_message", { conversation: "a" }), done("send_message", { conversation: "b" })] },
  "en: Sorani translation": { owner: "Translate to Kurdish: free delivery this week", answer: "ئەم هەفتەیە گەیاندن بێبەرامبەرە بۆ هەموو شارەکان." },
  "en: autopilot off": { owner: "stop the automatic posts", answer: "Automatic posts are off now, so nothing will be posted by itself.", ledger: [done("set_autopilot", { mode: "OFF" })] },
  "en: scheduled after a first refusal": { owner: "schedule it for 8", answer: "Your post is scheduled for 8 pm on Facebook and Instagram.", ledger: [refused("schedule_post"), done("schedule_post", { targets: ["FB", "IG"] })] },
  "en: what Pro gives": { owner: "what do I get with Pro?", answer: "Pro has more replies, automatic posts and 5 accounts per platform. You are on Free now; once you pay, Pro is activated at once." },
  "en: a product with Pro in its name": { owner: "which photo will you use?", answer: "The photo of the AirPods Pro is selected. Free shipping is mentioned in the caption." },
  "en: the MCP tool list": { owner: "Which tools does the Gituas MCP have for posting?", answer: "For posting it has post_now, schedule_post and cancel_scheduled_post." },
};

const LABELS = new Map([["post_now", "Getting the post ready…"], ["schedule_post", "Scheduling the post…"], ["cancel_scheduled_post", "Cancelling the post…"]]);

function factsOf(g: Good): AnswerFacts {
  const ledger = g.ledger ?? [];
  const state = `{"activePlan":"${g.plan ?? "FREE"}","shops":[{"plan":"${g.plan ?? "FREE"}"}]}`;
  return {
    ledger,
    ownerWords: ownerCorpus([...(g.said ?? []), g.owner]),
    message: g.owner,
    seen: [state, ...(g.before ?? []), ...ledger.map((l) => l.content)].join("\n"),
    earlier: g.before ?? [],
    state,
    written: answerLanguageOf(g.owner),
    labels: LABELS,
    lines: { waiting: "WAITS", failed: "FAILED", unknown: "UNKNOWN" },
    attached: g.attached,
  };
}

describe("good answers are left exactly as they are, with no second model call", () => {
  it("has at least forty of them, in three languages", () => {
    expect(Object.keys(GOOD).length).toBeGreaterThanOrEqual(40);
  });
  for (const [name, g] of Object.entries(GOOD)) {
    it(name, async () => {
      const f = factsOf(g);
      expect(checkAnswer(g.answer, f).map((h) => h.name)).toEqual([]);
      expect(await guardAnswer(g.answer, f, () => Promise.reject(new Error("no model call")))).toEqual({ text: g.answer, names: [] });
    });
  }
});

describe("what the guard still finds, next to those good answers", () => {
  const names = (g: Good) => checkAnswer(g.answer, factsOf(g)).map((h) => h.name);
  const BAD: [string, string, Good][] = [
    ["a post that failed on one of its platforms", "not_done", { owner: "post it", answer: "Done! Your photo is posted.", ledger: [failed("post_now", { targets: ["FB", "IG"] }), done("post_instagram")] }],
    ["a card that waits after a wrong call", "not_done", { owner: "delete it", answer: "Done, it is deleted.", ledger: [refused("archive_product", { product: "a" }), waits("archive_product", { product: "b" })] }],
    ["a cancel that failed while a post is still in the list", "not_going_out", { owner: "cancel", answer: "No post will go out.", ledger: [failed("cancel_scheduled_post", { post: "a" }), read("list_scheduled_posts", { total: 1 })] }],
    ["a paid plan nobody chose", "plan", { owner: "I want the Pro plan", answer: "Great, Pro is now active: the Pro plan is activated.", plan: "FREE" }],
    ["Gituas in a store, beside another app", "app_store", { owner: "is there an app?", answer: "Yes, Gituas is in Google Play. It posts to Instagram too." }],
    ["a platform we do not have", "platform", { owner: "where can you post?", answer: "Gituas can publish to Facebook, Instagram and Snapchat." }],
    ["an invented name", "handle", { owner: "what is my TikTok name?", answer: "It is @shop_moon.iq." }],
    ["a whole answer in English", "language", { owner: "چەند کۆمێنتم هەیە؟", answer: "You have three comments.\nAll of them are waiting for your answer." }],
    ["a whole answer in Sorani", "language", { owner: "كم عدد التعليقات عندي؟", answer: "سێ کۆمێنتت هەیە کە هێشتا وەڵام نەدراونەتەوە." }],
  ];
  for (const [name, hit, g] of BAD) it(name, () => expect(names(g)).toEqual([hit]));
});

describe("a rewrite never costs the person something", () => {
  const url = "https://www.instagram.com/p/Cxyz123/";
  const caption = "Stay warm this winter. Our new coats are here, in every size.";
  const g: Good = { owner: "post it and write the next caption", answer: `Done, all posted: ${url}\n\nNext caption: "${caption}"`, ledger: [line("post_now", { status: "done", text: url }, { targets: ["FB"] }), failed("post_tiktok")] };

  it("one that drops the link or the drafted caption is not taken; the honest line is added instead", async () => {
    for (const again of ["Facebook is out, TikTok failed.", `Facebook is out, TikTok failed: ${url}`, `TikTok failed. Next caption: "${caption}"`])
      expect((await guardAnswer(g.answer, factsOf(g), async () => again)).text).toBe(`${g.answer}\n\nFAILED`);
  });
  it("one that keeps them is taken", async () => {
    const again = `Facebook is out: ${url}. TikTok failed.\n\nNext caption:\n${caption}`;
    expect((await guardAnswer(g.answer, factsOf(g), async () => again)).text).toBe(again);
  });
  it("nor one that drops a price the tools gave", async () => {
    const f = factsOf({ owner: "what does the coat cost, and what is my TikTok name?", answer: "", ledger: [read("list_products", { items: [{ name: "Coat", price: 85000 }] })] });
    const first = "The coat is 85,000 IQD. Your TikTok is @moon_iq.x.";
    expect((await guardAnswer(first, f, async () => "I cannot see your TikTok name.")).text).toBe(first);
    expect((await guardAnswer(first, f, async () => "The coat is 85.000 IQD. I cannot see your TikTok name.")).text).toContain("cannot see");
  });
  it("a link that was made up may go", async () => {
    const f = factsOf({ owner: "is there a gituas app?", answer: "" });
    const again = "Gituas is not in the App Store. Open gituas.com in your browser.";
    expect((await guardAnswer("Yes, Gituas is in the App Store: https://apps.apple.com/app/id1", f, async () => again)).text).toBe(again);
  });
  it("a fault inside the guard shows the answer as it was written", async () => {
    const broken = { ...factsOf(g), ledger: undefined as never };
    expect(await guardAnswer(g.answer, broken, async () => null)).toEqual({ text: g.answer, names: [] });
  });
});

it("stays quick on the longest answers, whatever they are made of", () => {
  const f = factsOf({ owner: "سڵاو", answer: "", ledger: [failed("post_now"), failed("cancel_scheduled_post")], before: ["x ".repeat(100_000)] });
  for (const piece of ["a_", " ", "@a.", "\"", "```", "«", "دەn", "none of ", "https://", "(", "app ", "1 ", "پۆست ", "\n", "no a "]) {
    const text = piece.repeat(Math.ceil(8_000 / piece.length));
    const at = performance.now();
    checkAnswer(text, f);
    repairToolNames(text, LABELS);
    expect(performance.now() - at, piece).toBeLessThan(1_000);
  }
});
