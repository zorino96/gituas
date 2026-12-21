import type React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The owner's Partners link in Settings: shown only when the page says so (the platform owner, flag on); absent otherwise.

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children?: unknown; className?: string }) => createElement("a", { href, className }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));

import { SettingsClient } from "@/app/app/settings/settings-client";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { PARTNER_WORDS } from "@/lib/i18n/partner-words";

const base = { slug: "s", whatsappNumber: null, waNumber: null, connections: [], account: { email: null, hasPassword: false } };
const render = (lang: Lang, props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(LangProvider as unknown as (p: { lang: Lang }) => React.ReactElement, { lang }, createElement(SettingsClient as never, { ...base, ...props })));

describe("Settings: Partners link", () => {
  it("is absent when the prop is false or not passed (everyone else, and the flag off)", () => {
    expect(render("en", {})).not.toContain("/app/partners");
    expect(render("en", { partners: false })).not.toContain("/app/partners");
  });

  it("is shown for the owner, in every language", () => {
    for (const l of ["ckb", "ar", "en"] as const) {
      const html = render(l, { partners: true });
      expect(html).toContain('href="/app/partners"');
      expect(html).toContain(PARTNER_WORDS[l].owner.open);
    }
  });
});
