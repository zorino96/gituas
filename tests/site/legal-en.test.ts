import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import DataDeletionPage, { metadata as dataDeletion } from "@/app/(legal)/data-deletion/page";
import PrivacyPage, { metadata as privacy } from "@/app/(legal)/privacy/page";
import TermsPage, { metadata as terms } from "@/app/(legal)/terms/page";
import { LEGAL_KEYS } from "@/lib/site/legal-i18n";

const pages = { privacy, terms, "data-deletion": dataDeletion };

describe("the English legal pages' metadata", () => {
  for (const key of LEGAL_KEYS) {
    it(`${key}: a canonical, four hreflang links and a description of 120 to 155 characters`, () => {
      const m = pages[key];
      expect(m.description!.length, m.description!).toBeGreaterThanOrEqual(120);
      expect(m.description!.length, m.description!).toBeLessThanOrEqual(155);
      expect(m.alternates).toEqual({
        canonical: `https://gituas.com/${key}`,
        languages: { en: `https://gituas.com/${key}`, ku: `https://gituas.com/ku/${key}`, ar: `https://gituas.com/ar/${key}`, "x-default": `https://gituas.com/${key}` },
      });
    });
  }
});

describe("the English legal pages' text", () => {
  // The document around them may be in the visitor's app language, so the article says its own.
  it("is marked as English", async () => {
    for (const page of [createElement(PrivacyPage), createElement(TermsPage), await DataDeletionPage({ searchParams: Promise.resolve({}) })]) {
      expect(renderToStaticMarkup(page)).toContain('<article lang="en">');
    }
  });
});
