import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { guidesFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { numberIn, pricingFacts } from "@/lib/site/pricing";

const dir = join(process.cwd(), "src/lib/site/content/guides");
const raw = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ f, text: readFileSync(join(dir, f), "utf8") }));

describe("guides follow the AI/MCP pricing", () => {
  it("fills every {token} and leaves none behind", () => {
    for (const lang of SITE_LANGS) {
      const text = JSON.stringify(guidesFor(lang));
      expect(text, lang).not.toMatch(/\{[A-Za-z]+(:[A-Z]+)?\}/);
    }
  });

  it("never names the old store plans or their prices and limits", () => {
    for (const { f, text } of raw) {
      expect(text, f).not.toMatch(/Merchant|خطة التاجر|پلانی بازرگان|بازرگان ١|بازرگان تا/);
      expect(text, f).not.toMatch(/per shop per month|newest 25 posts/i);
    }
  });

  it("quotes only dollar amounts that are in the current price tables", () => {
    const f = pricingFacts();
    const allowed = new Set<number>([
      0,
      ...f.plans.flatMap((p) => [p.price, p.aiUsd]),
      ...f.mcp.map((m) => m.price),
      ...f.topups.map((t) => t.usd),
    ]);
    for (const lang of SITE_LANGS) {
      const allowedText = new Set([...allowed].map((n) => numberIn(lang, n)));
      for (const g of guidesFor(lang)) {
        const text = JSON.stringify(g);
        // English: "$16"; Sorani/Arabic: "١٦ دۆلار" / "١٦ دولاراً" / "٣٩ دولار".
        const found = [
          ...[...text.matchAll(/\$\s?(\d+(?:\.\d+)?)/g)].map((m) => numberIn("en", Number(m[1]))),
          ...[...text.matchAll(/([٠-٩٬٫]+)\s?(?:دۆلار|دولار|دولاراً|دولارات)/g)].map((m) => m[1]),
        ];
        for (const n of found) {
          const ok = lang === "en" ? [...allowed].map((x) => numberIn("en", x)).includes(n) : allowedText.has(n);
          expect(ok, `${lang}/${g.slug}: ${n}`).toBe(true);
        }
      }
    }
  });

  it("states the Free trial, plan prices and account caps from the tables", () => {
    const f = pricingFacts();
    const sell = guidesFor("en").find((g) => g.slug.startsWith("sell-on-social-media"))!;
    const text = JSON.stringify(sell);
    for (const p of f.plans.filter((x) => x.price > 0)) expect(text).toContain(`$${numberIn("en", p.price)}`);
    expect(text).toContain(`first ${numberIn("en", f.plans[0].trialOrders)} orders or ${numberIn("en", f.plans[0].trialReplies)} AI replies`);
    expect(text).toContain(`up to ${f.plans[0].accounts} accounts per platform`);
  });
});
