import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import PrivacyEn from "@/app/(legal)/privacy/page";
import TermsEn from "@/app/(legal)/terms/page";
import DataDeletionEn from "@/app/(legal)/data-deletion/page";
import { routeFor } from "@/lib/hosts";
import { legalMetadata, LEGAL_KEYS, LEGAL_LANGS, type LegalKey, type LegalLang } from "@/lib/site/legal-i18n";

const bodies: Record<LegalKey, Record<LegalLang, () => Promise<{ default: () => React.ReactElement }>>> = {
  privacy: { ku: () => import("@/app/(legal)/i18n/privacy.ku"), ar: () => import("@/app/(legal)/i18n/privacy.ar") },
  terms: { ku: () => import("@/app/(legal)/i18n/terms.ku"), ar: () => import("@/app/(legal)/i18n/terms.ar") },
  "data-deletion": { ku: () => import("@/app/(legal)/i18n/data-deletion.ku"), ar: () => import("@/app/(legal)/i18n/data-deletion.ar") },
};

const h2Count = (html: string) => (html.match(/<h2[\s>]/g) ?? []).length;

async function english(key: LegalKey): Promise<string> {
  if (key === "privacy") return renderToStaticMarkup(createElement(PrivacyEn));
  if (key === "terms") return renderToStaticMarkup(createElement(TermsEn));
  return renderToStaticMarkup(await DataDeletionEn({ searchParams: Promise.resolve({}) }));
}

describe("translated legal pages", () => {
  for (const key of LEGAL_KEYS) {
    for (const lang of LEGAL_LANGS) {
      it(`${lang}/${key} renders, links to the English page and has the same sections`, async () => {
        const Body = (await bodies[key][lang]()).default;
        const html = renderToStaticMarkup(createElement(Body));
        expect(html).toContain(`href="/${key}"`);
        expect(html).toContain("<h1");
        const en = await english(key);
        expect(h2Count(html)).toBeGreaterThan(0);
        expect(h2Count(html)).toBe(h2Count(en));
      });

      it(`${lang}/${key} metadata: canonical to itself, English original as en and x-default`, () => {
        const m = legalMetadata(lang, key);
        expect(m.alternates?.canonical).toBe(`https://gituas.com/${lang}/${key}`);
        const langs = m.alternates?.languages as Record<string, string>;
        expect(langs.en).toBe(`https://gituas.com/${key}`);
        expect(langs["x-default"]).toBe(`https://gituas.com/${key}`);
        expect(langs.ku).toBe(`https://gituas.com/ku/${key}`);
        expect(langs.ar).toBe(`https://gituas.com/ar/${key}`);
      });
    }
  }

  it("every language of the privacy page names OpenRouter for the chat's model picker", async () => {
    expect(await english("privacy")).toContain("openrouter.ai");
    for (const lang of LEGAL_LANGS) {
      const Body = (await bodies.privacy[lang]()).default;
      const html = renderToStaticMarkup(createElement(Body));
      expect(html).toContain("openrouter.ai");
      expect(html).toContain("Qwen");
    }
  });

  it("every language of the privacy page names Gemini through OpenRouter for voice-to-text, with Pawan.Krd as the fallback", async () => {
    const en = await english("privacy");
    expect(en).toContain("Gemini");
    for (const lang of LEGAL_LANGS) {
      const Body = (await bodies.privacy[lang]()).default;
      const html = renderToStaticMarkup(createElement(Body));
      expect(html).toContain("Gemini");
      expect(html).toContain("Pawan.Krd");
    }
  });

  it("the voice-over item of every language names the two services that read aloud, ElevenLabs and Google", async () => {
    const item = (html: string) => html.split("<li>").find((li) => li.includes("Voice-over")) ?? "";
    const pages = [await english("privacy")];
    for (const lang of LEGAL_LANGS) {
      const Body = (await bodies.privacy[lang]()).default;
      pages.push(renderToStaticMarkup(createElement(Body)));
    }
    for (const html of pages) {
      const li = item(html);
      expect(li).not.toBe("");
      expect(li).toContain("ElevenLabs");
      expect(li).toContain("Google");
      expect(li).not.toContain("Pawan"); // it reads no video aloud any more (it still stands behind the reading of voice messages)
    }
  });

  it("the proxy leaves /ku/<page> and /ar/<page> alone on the shop domain", () => {
    for (const key of LEGAL_KEYS) for (const lang of LEGAL_LANGS) expect(routeFor("gituas.com", `/${lang}/${key}`, "").kind).toBe("next");
  });
});
