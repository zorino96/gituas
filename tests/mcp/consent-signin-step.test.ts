import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The sign-in step of the consent page: an unsigned visitor sees Google (primary) and email, and Google returns to this very request.

const h = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("next-auth/react", () => ({ signIn: h.signIn }));
vi.mock("@/app/mcp-oauth/authorize/actions", () => ({ beginConsentAction: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children?: unknown; className?: string }) => createElement("a", { href, className }, children as never) }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/shop/ensure-shop", () => ({ ensureShop: async () => "x" }));

import { SignInStep } from "@/app/mcp-oauth/authorize/sign-in-step";
import { authorizeCallbackUrl, authorizeLoginUrl, authorizeReturnPath, authorizeSignupUrl } from "@/lib/mcp/consent";
import type { McpScope } from "@/lib/mcp/tokens";
import { LangProvider } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import type { Lang } from "@/lib/i18n/lang";

const sp = {
  client_id: "gc_x", redirect_uri: "https://claude.ai/cb", code_challenge: "c".repeat(43), scope: "read post", state: "s t&1",
  resource: "https://gituas.com/mcp", response_type: "code", code_challenge_method: "S256", junk: "ignored",
};

function render(lang: Lang, googleEnabled: boolean, p: Record<string, string> = sp) {
  return renderToStaticMarkup(
    createElement(LangProvider, { lang, children: createElement(SignInStep, {
      fields: { client_id: p.client_id }, clientName: "OpenCode", host: "claude.ai", scopes: ["read", "post"] as McpScope[],
      callbackUrl: authorizeCallbackUrl(p), signupHref: authorizeSignupUrl(p), googleEnabled,
    }) }),
  );
}

describe("callbackUrl for Google", () => {
  it("is the exact authorize request, a path on this site", () => {
    const cb = authorizeCallbackUrl(sp)!;
    expect(cb).toBe(authorizeReturnPath(sp));
    expect(cb.startsWith("/mcp-oauth/authorize?")).toBe(true);
    expect(cb.startsWith("//")).toBe(false);
    const u = new URL(cb, "https://gituas.com");
    expect(u.origin).toBe("https://gituas.com");
    for (const k of ["client_id", "redirect_uri", "code_challenge", "scope", "state", "resource", "response_type", "code_challenge_method"]) {
      expect(u.searchParams.get(k)).toBe((sp as Record<string, string>)[k]);
    }
    expect(u.searchParams.has("junk")).toBe(false);
  });
  it("keeps a value with two dots intact instead of being refused", () => {
    const p = { ...sp, state: "a..b...c" };
    const cb = authorizeCallbackUrl(p)!;
    expect(cb).not.toBeNull();
    expect(new URL(cb, "https://gituas.com").searchParams.get("state")).toBe("a..b...c");
  });
  it("never leaves the site: an external redirect_uri is a parameter, not the callback", () => {
    const cb = authorizeCallbackUrl({ ...sp, redirect_uri: "https://evil.example/x" })!;
    expect(new URL(cb, "https://gituas.com").origin).toBe("https://gituas.com");
    expect(cb.startsWith("/mcp-oauth/authorize?")).toBe(true);
  });
});

describe("the sign-in step for an unsigned visitor", () => {
  for (const lang of ["ckb", "ar", "en"] as const) {
    it(`${lang}: names the app, where they return to, the permissions, and the two allow buttons`, () => {
      const w = mcpWords(lang).consent;
      const html = render(lang, true);
      expect(html).toContain("OpenCode");
      expect(html).toContain("claude.ai");
      expect(html).toContain(w.afterAllow("claude.ai"));
      expect(html).toContain(w.googleAllow("OpenCode"));
      expect(html).toContain(w.emailAllow);
      expect(html).toContain(mcpWords(lang).scopes.read.title);
      expect(html).toContain(mcpWords(lang).scopes.post.title);
      expect(html).not.toContain(mcpWords(lang).scopes.message.title);
      expect(html).toContain(`href="${authorizeSignupUrl(sp).replace(/&/g, "&amp;")}"`);
    });
  }
  it("without Google configured only the email button is offered", () => {
    const w = mcpWords("en").consent;
    const html = render("en", false);
    expect(html).not.toContain(w.googleAllow("OpenCode"));
    expect(html).toContain(w.emailAllow);
  });
  it("the sign-up link carries the authorize request as ?next", () => {
    const next = new URL(authorizeLoginUrl(sp), "https://gituas.com").searchParams.get("next");
    expect(next).toBe(authorizeReturnPath(sp));
    expect(new URL(authorizeSignupUrl(sp), "https://gituas.com").searchParams.get("next")).toBe(next);
  });
});
