import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// "Your AI app" leads the menu on the computer and is on the phone's bar; nothing is taken out, the order changes.

vi.mock("next/navigation", () => ({ usePathname: () => "/app/orders", useRouter: () => ({ push: () => undefined }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));

import { SideNav, Tabs, useSections } from "@/app/app/nav";
import { OwnerTypeProvider } from "@/app/app/owner-type-context";
import { RoleProvider } from "@/app/app/role-context";
import { LangProvider } from "@/lib/i18n/client";
import { AI_APP_WORDS } from "@/lib/i18n/ai-app-words";
import type { OwnerType } from "@/lib/shop/owner-type";

const wrap = (node: React.ReactNode, { lang = "en" as "en" | "ckb" | "ar", owner = "seller" as OwnerType, role = "OWNER" } = {}) =>
  renderToStaticMarkup(
    createElement(LangProvider, {
      lang,
      children: createElement(RoleProvider, { value: role as never, children: createElement(OwnerTypeProvider, { value: owner, children: node }) }),
    } as never),
  );
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
const list = (mcp: boolean, opts?: Parameters<typeof wrap>[1]) => {
  let out: { href: string; primary: boolean }[] = [];
  wrap(createElement(function Probe() {
    out = useSections(false, false, true, false, mcp);
    return null;
  }), opts);
  return out;
};

describe("the menu", () => {
  it("has Your AI app first on the computer, in every language", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const html = wrap(createElement(SideNav, { workspace: "x", chat: true }), { lang });
      expect(hrefs(html)[0]).toBe("/app/mcp");
      expect(html).toContain(AI_APP_WORDS[lang].nav);
    }
  });

  it("removes nothing: it only adds its entry and moves a seller's Today into More on the phone", () => {
    const before = list(false);
    const after = list(true);
    expect(after.map((s) => s.href)).toEqual(["/app/mcp", ...before.map((s) => s.href)]);
    expect(before.filter((s) => s.primary).map((s) => s.href)).toEqual(["/app", "/app/comments", "/app/messages", "/app/orders"]);
    expect(after.filter((s) => s.primary).map((s) => s.href)).toEqual(["/app/mcp", "/app/comments", "/app/messages", "/app/orders"]);
    // a creator has no Orders, so nothing has to move
    expect(list(true, { owner: "creator" }).filter((s) => s.primary).map((s) => s.href)).toEqual(["/app/mcp", "/app", "/app/comments", "/app/messages"]);
  });

  it("puts it on the phone's bar", () => {
    const html = wrap(createElement(Tabs, { chat: true }));
    expect(hrefs(html).slice(0, 4)).toEqual(["/app/mcp", "/app/comments", "/app/messages", "/app/orders"]);
  });

  it("is there for staff too, and gone where the AI-app side is off", () => {
    const staff = list(true, { role: "MEMBER" }).map((s) => s.href);
    expect(staff[0]).toBe("/app/mcp");
    // the role really reaches the menu: staff are not shown the pages they may not set up
    expect(staff).not.toContain("/app/products");
    expect(list(false).map((s) => s.href)).not.toContain("/app/mcp");
  });
});
