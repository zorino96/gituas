// The Free plan answers comments automatically only on its newest posts (plans.ts, enforced by shop/gate.ts): the pages that show the plan say so.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PricingView } from "@/app/(site)/_components/views";
import { SITE_LANGS } from "@/lib/site/langs";
import { numberIn, pricingFacts } from "@/lib/site/pricing";
import { SHOP_LIMITS } from "@/lib/shop/plans";

vi.mock("next/navigation", () => ({ usePathname: () => "/en/pricing", useRouter: () => ({}) }));

describe("the limit of the free plan on the pricing page", () => {
  const cap = SHOP_LIMITS.FREE.posts!;

  it("reads the number from plans.ts, on Free only", () => {
    expect(cap).toBeGreaterThan(0);
    for (const p of pricingFacts().plans) expect(p.freePosts, p.plan).toBe(p.plan === "FREE" ? cap : 0);
  });

  it("says it in all three languages, with that language's digits", () => {
    const line = { en: `Automatic comment replies cover your ${numberIn("en", cap)} newest posts.`, ku: `تەنها ${numberIn("ku", cap)} نوێترین پۆست`, ar: `أحدث ${numberIn("ar", cap)} منشورات فقط` };
    for (const lang of SITE_LANGS) {
      const html = renderToStaticMarkup(createElement(PricingView, { lang, facts: pricingFacts() }));
      expect(html, lang).toContain(line[lang]);
    }
  });
});
