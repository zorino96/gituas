import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { errorText } from "@/lib/chat/text";

// A bought AI allowance comes back when the plan is paid for again, not on the first of the month: no sentence may promise the latter.

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

/** "Next month" in the three languages, and the allowance named as this month's. */
const STALE = [/next month/i, /مانگی داهاتوو/, /الشهر (القادم|التالي|المقبل)/, /this month's (AI )?(allowance|credit)/i, /(بڕی|بەشی|پشکی|باڵانسی) AI ?ی ئەم مانگ/, /(حصة|رصيد) الذكاء الاصطناعي لهذا الشهر/];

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
