import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DemoSlot, TestimonialCards, TrustBar } from "@/app/(site)/_components/proof-views";
import { LandingView } from "@/app/(site)/_components/views";
import { landingFor } from "@/lib/site/content";
import { SITE_LANGS } from "@/lib/site/langs";
import { pricingFacts } from "@/lib/site/pricing";
import { CASE_STUDIES, DEMO_VIDEO, TESTIMONIALS, TRUST_METRICS, type Testimonial, type TrustMetric } from "@/lib/site/proof";

const html = (el: unknown) => renderToStaticMarkup(el as Parameters<typeof renderToStaticMarkup>[0]);
const all = (s: string) => ({ en: s, ku: s, ar: s });

// Fixtures only: the real arrays stay empty until the owner sends real data.
const quote: Testimonial = { quote: { en: "Fixture quote", ku: "Fixture ku", ar: "Fixture ar" }, name: "Fixture Name", role: "Owner", permission: true };
const metric: TrustMetric = { id: "m1", value: "123", label: all("Fixture label"), asOf: "2026-12-01" };

describe("proof slots", () => {
  it("the real config is empty", () => {
    expect(DEMO_VIDEO).toEqual({});
    expect(TESTIMONIALS).toEqual([]);
    expect(TRUST_METRICS).toEqual([]);
    expect(CASE_STUDIES).toEqual([]);
  });

  it("the homepage shows no proof markup while the config is empty, in every language", () => {
    for (const lang of SITE_LANGS) {
      const out = html(createElement(LandingView, { lang, landing: landingFor(lang), facts: pricingFacts() }));
      expect(out).not.toContain("site-proof");
      expect(out).not.toContain("<video");
      expect(out).not.toContain("<blockquote");
    }
  });

  it("the homepage does not write Review or AggregateRating data", () => {
    const src = readFileSync("src/lib/site/seo.ts", "utf8");
    expect(src).not.toMatch(/AggregateRating|"Review"/);
  });

  it("components render null for empty or blank data", () => {
    expect(html(createElement(DemoSlot, { lang: "en", demo: {} }))).toBe("");
    expect(html(createElement(DemoSlot, { lang: "en", demo: { src: "  " } }))).toBe("");
    expect(html(createElement(DemoSlot, { lang: "en", demo: { src: "javascript:alert(1)" } }))).toBe("");
    expect(html(createElement(TrustBar, { lang: "en", metrics: [] }))).toBe("");
    expect(html(createElement(TrustBar, { lang: "en", metrics: [{ ...metric, asOf: "" }] }))).toBe("");
    expect(html(createElement(TrustBar, { lang: "en", metrics: [{ ...metric, label: all("") }] }))).toBe("");
    expect(html(createElement(TestimonialCards, { lang: "en", items: [] }))).toBe("");
    expect(html(createElement(TestimonialCards, { lang: "ku", items: [{ ...quote, quote: { ...quote.quote, ku: "" } }] }))).toBe("");
    expect(html(createElement(TestimonialCards, { lang: "en", items: [{ ...quote, name: "" }] }))).toBe("");
  });

  it("fixture records are complete: permission, three languages, asOf, value and label", () => {
    expect(quote.permission).toBe(true);
    for (const lang of SITE_LANGS) {
      expect(quote.quote[lang].trim()).not.toBe("");
      expect(metric.label[lang].trim()).not.toBe("");
    }
    expect(metric.asOf).toBeTruthy();
    expect(metric.value).toBeTruthy();
  });

  it("with data filled in, the components render", () => {
    const demo = html(createElement(DemoSlot, { lang: "ar", demo: { src: "https://example.com/d.mp4", poster: "https://example.com/p.jpg", captions: { ar: "عرض" } } }));
    expect(demo).toContain("<video");
    expect(demo).toContain("controls");
    expect(demo).toContain("عرض");
    expect((demo.match(/<li>/g) ?? []).length).toBe(4);
    expect(html(createElement(DemoSlot, { lang: "en", demo: { src: "https://youtu.be/abc123" } }))).toContain("youtube-nocookie.com/embed/abc123");
    expect(html(createElement(TrustBar, { lang: "en", metrics: [metric] }))).toContain("Fixture label");
    expect(html(createElement(TestimonialCards, { lang: "ku", items: [quote] }))).toContain("Fixture ku");
  });
});
