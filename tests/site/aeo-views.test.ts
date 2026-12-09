import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AeoSection, DataTable, Definition } from "@/app/(site)/_components/aeo-views";
import type { AeoPageCopy } from "@/lib/site/aeo-types";
import { ANSWER_LINKS, FEATURE_GUIDE, FEATURE_PAGE, GUIDE_FEATURES } from "@/lib/site/feature-guides";
import { answerSlugs, featureSlugs, guideSlugs } from "@/lib/site/content";

const html = (el: unknown) => renderToStaticMarkup(el as Parameters<typeof renderToStaticMarkup>[0]);

const copy: AeoPageCopy = {
  definition: { id: "definition", term: "Gituas", text: "Gituas is an AI assistant for shops." },
  blocks: [
    {
      id: "what-it-costs",
      q: "What does it cost?",
      a: "The Free plan costs nothing.",
      speakable: true,
      list: { ordered: false, items: ["one", "two", "three"] },
      table: { caption: "Plans", columns: ["", "Price"], rows: [{ head: "Free", cells: ["$0"] }, { head: "Basic", cells: ["$9"] }] },
      link: { path: "/pricing", label: "See plans" },
    },
    { id: "steps", q: "How do I start?", a: "Sign up.", list: { ordered: true, items: ["a", "b", "c"] } },
  ],
  howTo: { name: "How to start", description: "Three steps.", steps: [{ name: "Sign up", text: "Create an account." }, { name: "Connect", text: "Connect a page." }, { name: "Reply", text: "Switch on replies." }] },
};

describe("answer-engine views", () => {
  it("renders a definition with the term once, in a <dfn>", () => {
    const out = html(createElement(Definition, { def: copy.definition! }));
    expect(out).toBe('<p class="site-definition" id="definition"><dfn>Gituas</dfn> is an AI assistant for shops.</p>');
    const plain = html(createElement(Definition, { def: { ...copy.definition!, term: "Other", text: "Gituas is here." } }));
    expect(plain).toBe('<p class="site-definition" id="definition">Gituas is here.</p>');
    const ku = html(createElement(Definition, { def: { id: "definition", term: "گیتواس", text: "گیتواس یاریدەدەرێکی AI ـە." } }));
    expect(ku.match(/<dfn>گیتواس<\/dfn>/g)).toHaveLength(1);
    expect(ku.match(/گیتواس/g)).toHaveLength(1);
  });

  it("renders each block as a labelled section: H2 question with an id, the answer first, then list, table and link", () => {
    const out = html(createElement(AeoSection, { lang: "en", aeo: copy }));
    expect(out).toContain('<section class="site-aeo" aria-labelledby="what-it-costs"><h2 id="what-it-costs">What does it cost?</h2><p class="site-aeo-answer site-aeo-speak">The Free plan costs nothing.</p>');
    expect(out.indexOf("<ul>")).toBeGreaterThan(out.indexOf("site-aeo-answer"));
    expect(out.indexOf("<table")).toBeGreaterThan(out.indexOf("<ul>"));
    expect(out).toContain('<p class="site-aeo-answer">Sign up.</p><ol class="site-ol">');
    expect(out).toContain('<p class="site-more"><a href="/en/pricing">See plans →</a></p>');
    expect(out.indexOf('id="definition"')).toBeLessThan(out.indexOf("what-it-costs"));
    expect(out.indexOf('id="howto"')).toBeGreaterThan(out.indexOf('id="steps"'));
    expect(out).toContain("<li><strong>Sign up</strong> Create an account.</li>");
  });

  it("can leave the definition and the how-to out", () => {
    const out = html(createElement(AeoSection, { lang: "en", aeo: copy, definition: false, howTo: false }));
    expect(out).not.toContain('id="definition"');
    expect(out).not.toContain('id="howto"');
  });

  it("renders a real table: caption, column headers and row headers", () => {
    const out = html(createElement(DataTable, { table: copy.blocks[0].table! }));
    expect(out).toContain('<table class="site-table"><caption>Plans</caption><thead><tr><th scope="col"></th><th scope="col">Price</th></tr></thead>');
    expect(out).toContain('<tr><th scope="row">Free</th><td>$0</td></tr>');
  });

  it("renders nothing for a page without answer-engine copy", () => {
    expect(html(createElement(AeoSection, { lang: "en", aeo: { blocks: [] } }))).toBe("");
  });
});

describe("links between feature, guide and answer pages", () => {
  it("points every landing feature at a feature page that exists, and the new pages are reachable both ways", () => {
    for (const p of FEATURE_PAGE) if (p) expect(featureSlugs()).toContain(p);
    expect(FEATURE_PAGE[7]).toBe("schedule-posts");
    expect(FEATURE_PAGE[11]).toBe("kurdish-arabic-replies");
    for (const g of FEATURE_GUIDE) if (g) expect(guideSlugs()).toContain(g);
    for (const [guide, slugs] of Object.entries(GUIDE_FEATURES)) {
      expect(guideSlugs()).toContain(guide);
      for (const s of slugs) expect(featureSlugs()).toContain(s);
    }
    expect(GUIDE_FEATURES["kurdish-voice-notes-and-orders"]).toEqual(["kurdish-arabic-replies"]);
    expect(GUIDE_FEATURES["kurdish-ai-video-ads"]).toEqual(["schedule-posts"]);
    expect(GUIDE_FEATURES["sell-on-social-media-iraq-kurdistan"]).toContain("kurdish-arabic-replies");
  });

  it("links every answer page from at least one page, and only to answer pages that exist", () => {
    const linked = new Set(Object.values(ANSWER_LINKS).flat());
    for (const slug of answerSlugs()) expect(linked.has(slug), slug).toBe(true);
    for (const s of linked) expect(answerSlugs()).toContain(s);
  });
});
