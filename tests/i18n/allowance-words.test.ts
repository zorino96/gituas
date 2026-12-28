import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { errorText } from "@/lib/chat/text";
import { dict } from "@/lib/i18n";
import { chatAr } from "@/lib/i18n/chat.ar";
import { chatCkb } from "@/lib/i18n/chat.ckb";
import { chatEn } from "@/lib/i18n/chat.en";
import { landingFor, factsFor, guideFor } from "@/lib/site/content";
import { CHROME } from "@/lib/site/chrome";
import { pricingFacts } from "@/lib/site/pricing";

// A bought AI allowance comes back when the plan is paid for again, not on the first of the month: no sentence may promise the latter.

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

/** "Next month" in every language of the site, and the allowance named as this month's. */
const STALE = [/pr[óo]ximo mes\b|mes que viene|mes siguiente/i, /pr[óo]ximo m[êe]s|m[êe]s que vem|m[êe]s seguinte/i, /(cr[ée]dito|saldo|cupo)( de IA)? de este mes/i, /(cr[ée]dito|saldo|cota)( de IA)? deste m[êe]s/i, /next month/i, /مانگی داهاتوو/, /الشهر (القادم|التالي|المقبل)/, /this month's (AI )?(allowance|credit)/i, /(بڕی|بەشی|پشکی|باڵانسی) AI ?ی ئەم مانگ/, /(حصة|رصيد) الذكاء الاصطناعي لهذا الشهر/];

describe("words about the AI allowance", () => {
  it("never promises it for next month, on any screen or public page", () => {
    const all = [...files("src/lib/i18n"), ...files("src/lib/site"), path.join("src/lib/chat/text.ts"), path.join("src/lib/assistant/knowledge.ts")];
    const found = all.flatMap((f) => {
      const s = readFileSync(f, "utf8");
      return STALE.filter((re) => re.test(s)).map((re) => `${f}: ${re.source}`);
    });
    expect(found).toEqual([]);
  });

  it("never calls it this month's in the chat's tools, the video editor or the shop's forms either", () => {
    const own = [/this month's AI (allowance|credit)/i, /(بڕی|بەشی|پشکی) (ژیری دەستکردی|AI ?ی) ?ئەم مانگ/, /(رصيد|حصة) الذكاء الاصطناعي لهذا الشهر/];
    const all = [...files("src/lib/chat"), ...files("src/lib/videoedit"), ...files("src/lib/ai"), path.join("src/lib/shop/forms.ts")];
    const found = all.flatMap((f) => {
      const s = readFileSync(f, "utf8");
      return own.filter((re) => re.test(s)).map((re) => `${f}: ${re.source}`);
    });
    expect(found).toEqual([]);
  });

  it("tells the chat's owner how to go on at once", () => {
    expect(errorText("allowance", "en")).toBe("Your AI allowance is used up. Buy or renew an AI plan, or top up your balance, to go on now.");
    expect(errorText("allowance", "ckb")).toContain("پلانێکی AI بکڕە یان نوێی بکەرەوە، یان باڵانس زیاد بکە");
    expect(errorText("allowance", "ar")).toContain("اشترك في باقة ذكاء اصطناعي أو جدّدها، أو اشحن رصيدك");
  });
});

describe("words about the top-up balance", () => {
  // The balance pays from the optional part of the allowance on (70 percent), for videos, smart replies and the other extras too.
  const top: Record<"en" | "ckb" | "ar", string> = { en: "top up your balance", ckb: "باڵانس زیاد بکە", ar: "اشحن رصيدك" };

  it("offers a top-up wherever a video or a picture stops at that part, in three languages", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const d = dict(lang);
      const said = [d.video.autoHold.ai, d.video.errors.ai, d.video.aiAllowanceDone, d.video.noneLeftCredit, d.publish.ai.errors.limitCredit];
      for (const s of said) expect(s, `${lang}: ${s}`).toContain(top[lang]);
    }
  });

  it("says in the top-up hint and on the pricing page that the balance pays before the whole allowance is used", () => {
    expect(dict("en").aiPlan.topUpHint).toContain("(70%)");
    expect(dict("ckb").aiPlan.topUpHint).toContain("(٧٠٪)");
    expect(dict("ar").aiPlan.topUpHint).toContain("(٧٠٪)");
    const site = ["chrome.ts", "llms.ts"].map((f) => readFileSync(path.join("src/lib/site", f), "utf8")).join("\n");
    expect(site).not.toMatch(/only after the plan's monthly credit|used after the monthly credit|تەنها دوای تەواوبوونی باڵانسی مانگانە|بعد نفاد الرصيد الشهري للخطة فقط/);
  });

  it("never says a paid plan has a monthly number of videos in the public video guide", () => {
    const s = ["content/guides/kurdish-ai-video-ads.json", "content/landing.json"].map((f) => readFileSync(path.join("src/lib/site", f), "utf8")).join("\n");
    expect(s).not.toMatch(/monthly number of|ژمارەی مانگانەی (ڤیدیۆ|پلانەکە)|العدد الشهري للفيديوهات|عدد شهري/);
  });
});

describe("what the rest of the allowance is kept for, and what lifts a count", () => {
  const LANGS = ["en", "ckb", "ar"] as const;

  it("says the reserved rest is for reading buyers' messages and orders, never for replies to them", () => {
    const kept = { en: "kept for reading buyers' messages and orders", ckb: "بۆ خوێندنەوەی نامە و داواکاری کڕیاران هەڵگیراوە", ar: "محجوز لقراءة رسائل الزبائن وطلباتهم" };
    const chat = { en: chatEn, ckb: chatCkb, ar: chatAr };
    for (const lang of LANGS) {
      const d = dict(lang);
      for (const s of [d.video.autoHold.ai, d.video.errors.ai, chat[lang].errors.allowance]) expect(s, lang).toContain(kept[lang]);
    }
  });

  it("says on an older plan that topping up lets smart replies go on, and on a paid AI plan that only the credit limits them", () => {
    // Not "have a balance": a Free shop's gift is shown as a balance too, and that alone does not lift its count.
    const topUp = { en: "unless you top up your balance", ckb: "مەگەر باڵانس زیاد بکەیت", ar: "إلا إذا شحنت رصيدك" };
    const only = { en: "only your AI credit limits them", ckb: "تەنها باڵانسی AI سنووریان بۆ دادەنێت", ar: "لا يحدّها إلا رصيد الذكاء الاصطناعي" };
    for (const lang of LANGS) {
      expect(dict(lang).automation.smartUsage(10, 10), lang).toContain(topUp[lang]);
      expect(dict(lang).automation.smartUsedCredit(5), lang).toContain(only[lang]);
    }
  });

  it("writes the Arabic numbers in sentences that are right for 5 as for 200", () => {
    const d = dict("ar");
    for (const n of [5, 200]) {
      expect(d.video.leftCredit(n)).toBe(`عدد الفيديوهات التي يكفي لها رصيد الذكاء الاصطناعي المتبقي: نحو ${n}`);
      expect(d.publish.ai.videosLeftCredit(n)).toBe(d.video.leftCredit(n));
      expect(d.publish.ai.imagesLeftCredit(n)).toBe(`عدد الصور التي يكفي لها رصيد الذكاء الاصطناعي المتبقي: نحو ${n}`);
    }
    // The published numbers of replies are round hundreds and thousands: the singular follows them.
    expect(d.aiPlan.unitsEither("3000", "25")).toContain("3000 رد بالذكاء");
    // The live numbers (what is left) are not always round: the noun follows the last two digits.
    for (const [n, noun] of [["٣٥٠", "رداً"], ["40", "رداً"], ["٥", "ردود"], ["٣٬٠٠٠", "رد"], ["0", "رد"]]) expect(d.aiPlan.unitsEither(n, "2")).toContain(`${n} ${noun} بالذكاء`);
    const f = pricingFacts();
    const c = CHROME.ar.pricing;
    const said = [c.credit(f.plans[1].units), JSON.stringify(factsFor("ar", 1)), JSON.stringify(landingFor("ar").pricing)].join(" ");
    expect(said).not.toMatch(/[0-9٠-٩][0-9٠-٩٬,]* رداً بالذكاء الاصطناعي أو (حوالي|نحو) [0-9٠-٩]/);
    expect(JSON.stringify(landingFor("ar").pricing)).not.toMatch(/رداً أو (حوالي|نحو)/);
  });

  it("says on the landing page what the plan's credit limits: how many videos you can make", () => {
    const said = { en: "limits how many you can make", ckb: "ژمارەی ڤیدیۆکان تەنها بە باڵانسی AI ـی پلانەکەت سنووردارە", ar: "لا يحدّ عدد الفيديوهات إلا رصيد الذكاء الاصطناعي" };
    for (const lang of LANGS) {
      const site = lang === "ckb" ? "ku" : lang;
      expect(JSON.stringify(landingFor(site).faq), lang).toContain(said[lang]);
    }
  });

  it("names the one-buyer voice-note limit in the guide's FAQ", () => {
    const said = { en: "At most 20 voice notes a day are read from the same buyer.", ckb: "ڕۆژانە زۆرترین ٢٠ نامەی دەنگی لە هەمان کڕیار دەخوێندرێتەوە.", ar: "وتُقرأ من الزبون الواحد ٢٠ رسالة صوتية في اليوم على الأكثر." };
    for (const lang of LANGS) {
      const site = lang === "ckb" ? "ku" : lang;
      expect(JSON.stringify(guideFor(site, "kurdish-voice-notes-and-orders")!.faq), lang).toContain(said[lang]);
    }
  });

  it("claims a measurement for the number of replies only, not for the number of videos", () => {
    const said = { en: "The number of replies was measured in real shops", ckb: "ژمارەی وەڵامەکان لە دوکانی ڕاستەقینەدا پێوراوە", ar: "قيس عدد الردود في متاجر حقيقية" };
    const old = /numbers[^.]*are estimates, measured|خەمڵاندنن، لە دوکانی ڕاستەقینەدا|تقديرية، قيست/;
    const f = pricingFacts();
    for (const lang of LANGS) {
      const site = lang === "ckb" ? "ku" : lang;
      for (const s of [CHROME[site].pricing.notes(f).join(" "), JSON.stringify(factsFor(site, 1))]) {
        expect(s, lang).toContain(said[lang]);
        expect(s, lang).not.toMatch(old);
      }
    }
  });
});
