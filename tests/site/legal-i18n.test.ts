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

  const all = async (key: LegalKey) => [
    await english(key),
    ...(await Promise.all(LEGAL_LANGS.map(async (lang) => renderToStaticMarkup(createElement((await bodies[key][lang]()).default))))),
  ];

  it("every language of the privacy page covers Telegram, the WhatsApp Business app import and the shop playbook", async () => {
    for (const html of await all("privacy")) {
      expect(html).toContain("4e. Telegram");
      expect(html).toContain("BotFather");
      expect(html).toContain("180 "); // the chat history a number on the WhatsApp Business app brings over
      expect(html).toContain("@"); // the playbook's scrubbing of @names
    }
  });

  // Any member of a shop's workspace can allow an AI app (src/lib/mcp/oauth.ts, canUseAssistant); only owner and admin can disconnect one.
  it("the privacy page no longer says that only an owner or administrator can allow an AI app", async () => {
    const [en, ku, ar] = await all("privacy");
    expect(en).not.toContain("Only a workspace owner or");
    expect(en).toContain("administrator or staff) can allow it");
    expect(ku).toContain("خاوەن، بەڕێوەبەر یان کارمەند");
    expect(ar).toContain("المالك أو المدير أو الموظف");
  });

  it("every language of the terms and the data deletion page names Telegram", async () => {
    for (const html of await all("terms")) expect(html).toContain("Telegram");
    for (const html of await all("data-deletion")) expect(html).toContain('href="https://gituas.com/app/telegram"');
  });

  it("each page carries the day of its last change (December 2026) in every language", async () => {
    // The terms: 29 December, when the promise to show refund terms before a purchase was taken out (none are shown).
    const day = { privacy: 26, terms: 29, "data-deletion": 26 } as const;
    // The Sorani privacy, terms and data deletion bodies print their own date line.
    for (const key of LEGAL_KEYS) {
      const [en, ku, ar] = await all(key);
      expect(en).toContain(`December ${day[key]}, 2026`);
      expect(ku).toContain(`${day[key]}ی کانوونی یەکەمی 2026`);
      expect(ar).toContain(`${day[key]} كانون الأول 2026`);
    }
  });

  it("the proxy leaves /ku/<page> and /ar/<page> alone on the shop domain", () => {
    for (const key of LEGAL_KEYS) for (const lang of LEGAL_LANGS) expect(routeFor("gituas.com", `/${lang}/${key}`, "").kind).toBe("next");
  });
});
