import type React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("@/app/app/telegram/actions", () => ({ connectTelegramAction: vi.fn(), disconnectTelegramAction: vi.fn() }));

import { Guide } from "@/app/app/telegram/guide";
import { ConnectCard } from "@/app/app/telegram/connect-card";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { TELEGRAM_GUIDE_ORDER, telegramGuideWords } from "@/lib/i18n/telegram-guide";

const LANGS: Lang[] = ["en", "ckb", "ar"];
const render = (lang: Lang, node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(LangProvider as unknown as (p: { lang: Lang }) => React.ReactElement, { lang }, node));

describe("telegram guide component", () => {
  for (const lang of LANGS) {
    it(`renders every part in ${lang}`, () => {
      const html = render(lang, createElement(Guide, { part: "all" }));
      const w = telegramGuideWords(lang);
      for (const id of TELEGRAM_GUIDE_ORDER) expect(html).toContain(w.parts[id].title.replace(/&/g, "&amp;"));
      expect(html).toContain("/newbot");
      expect(html).toContain(`dir="${lang === "en" ? "ltr" : "rtl"}"`);
    });

    it(`BotFather link is safe and the token example is not a real token in ${lang}`, () => {
      const html = render(lang, createElement(Guide, { part: "all" }));
      const link = html.match(/<a[^>]*href="https:\/\/t\.me\/BotFather"[^>]*>/)?.[0] ?? "";
      expect(link).toContain('rel="noopener noreferrer"');
      expect(link).toContain('target="_blank"');
      expect(html).not.toMatch(/\d{8,10}:[A-Za-z0-9_-]{30,}/);
    });
  }

  it("opens the first part only when not connected, and links Auto replies", () => {
    expect(render("en", createElement(Guide, { part: "create" }))).toMatch(/<details open/);
    expect(render("en", createElement(Guide, { part: "test", username: "shop_bot" }))).not.toMatch(/<details open/);
    expect(render("en", createElement(Guide, { part: "test", username: "shop_bot" }))).toContain('href="/app/automation"');
  });

  it("the alerts step shows only with ownerAlerts, at the end of the test part, linking to the card", () => {
    const w = telegramGuideWords("en");
    const on = render("en", createElement(Guide, { part: "test", username: "shop_bot", ownerAlerts: true }));
    const off = render("en", createElement(Guide, { part: "test", username: "shop_bot" }));
    expect(on).toContain(w.ownerAlertsStep.title);
    expect(on).toContain('href="/app/telegram#owner-alerts"');
    expect(off).not.toContain(w.ownerAlertsStep.title);
    expect(off).not.toContain("owner-alerts");
    expect(render("en", createElement(ConnectCard, { connected: { username: "shop_bot" }, ownerAlerts: true }))).toContain(w.ownerAlertsStep.title);
    expect(render("en", createElement(ConnectCard, { connected: { username: "shop_bot" } }))).not.toContain(w.ownerAlertsStep.title);
  });

  it("connect card shows the create guide, the token callout and the consent line when not connected", () => {
    const w = telegramGuideWords("en");
    const html = render("en", createElement(ConnectCard, { connected: null }));
    expect(html).toContain("/newbot");
    expect(html).toContain(w.tokenWarning.title);
    expect(html).toContain(w.consent);
  });

  it("connect card shows the test, channel and help parts collapsed when connected", () => {
    const w = telegramGuideWords("en");
    const html = render("en", createElement(ConnectCard, { connected: { username: "shop_bot" } }));
    for (const id of ["test", "channel", "help"] as const) expect(html).toContain(w.parts[id].title);
    expect(html).not.toMatch(/<details open/);
    expect(html).not.toContain(w.consent);
  });
});
