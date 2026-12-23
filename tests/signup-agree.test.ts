import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Audit D9: the sign-up and sign-in screens link to the Terms and the Privacy Policy.

vi.mock("@/app/signup/actions", () => ({ signupAction: vi.fn(), verifySignupAction: vi.fn(), resendSignupCodeAction: vi.fn() }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("@/app/login/in-app", () => ({ useInAppBrowser: () => false }));
vi.mock("@/app/login/open-in-browser", () => ({ OpenInBrowser: () => null }));

import { MerchantLogin } from "@/app/login/merchant-login";
import { SignupForm } from "@/app/signup/signup-form";
import { LangProvider } from "@/lib/i18n/client";
import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";

const page = (lang: "ckb" | "ar" | "en", child: React.ReactElement) => {
  const props = { lang, children: child };
  return renderToStaticMarkup(createElement(LangProvider, props));
};

describe("the terms line", () => {
  it.each([["ckb", ckb], ["ar", ar], ["en", en]] as const)("is on sign-up and sign-in in %s with both links", (lang, t) => {
    for (const child of [createElement(SignupForm, { next: "/app", googleEnabled: true }), createElement(MerchantLogin, { next: "/app", googleEnabled: true, resetEnabled: true })]) {
      const html = page(lang, child);
      expect(html).toContain('href="/terms"');
      expect(html).toContain('href="/privacy"');
      expect(html).toContain(t.auth.common.agreeLead.trim());
    }
  });
});
