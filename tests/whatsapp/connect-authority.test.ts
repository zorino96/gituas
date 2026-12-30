import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Connecting a WhatsApp number asks for the same "I own it or may manage it" tick as the other platforms, and keeps the same audit
// line as the OAuth start route. A number already connected is not touched by any of this.

const h = vi.hoisted(() => ({ audit: [] as Record<string, any>[] }));
const db = vi.hoisted(() => ({
  auditLog: { create: vi.fn(), findFirst: vi.fn() },
  store: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  oAuthCredential: { upsert: vi.fn() },
}));
const cloud = vi.hoisted(() => ({ exchangeCode: vi.fn(), phoneInfo: vi.fn(), registerNumber: vi.fn(), subscribeApp: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", name: "Shop", kind: "MERCHANT", role: "OWNER" }) }));
vi.mock("@/lib/i18n", async () => {
  const { en: words } = await import("@/lib/i18n/en");
  return { getLang: async () => "en", dict: () => words };
});
vi.mock("@/lib/whatsapp/cloud", async (original) => ({ ...(await original<typeof import("@/lib/whatsapp/cloud")>()), ...cloud }));
vi.mock("@/lib/billing/promo", () => ({ claimLaunchPromo: vi.fn() }));
vi.mock("@/lib/billing/free-trial", () => ({ claimTrial: vi.fn() }));
vi.mock("@/lib/vault", () => ({ vaultEncrypt: (s: string) => `enc:${s}` }));

import { connectWhatsAppAction, connectWhatsAppTokenAction } from "@/app/app/whatsapp/actions";
import { PageConnect } from "@/app/app/whatsapp/whatsapp-client";
import { LangProvider } from "@/lib/i18n/client";
import { en } from "@/lib/i18n/en";

const signup = { code: "c", wabaId: "111111", phoneNumberId: "222222", coexist: false };
const manual = { phoneNumberId: "222222", wabaId: "111111", token: "t".repeat(40) };
const confirmed = () => h.audit.filter((d) => d.action === "integrations.authority_confirmed");

beforeEach(() => {
  vi.resetAllMocks();
  h.audit.length = 0;
  process.env.WHATSAPP_APP_SECRET = "secret";
  db.auditLog.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => void h.audit.push(data));
  db.store.findFirst.mockResolvedValue({ id: "s1" });
  db.store.findMany.mockResolvedValue([]);
  db.store.updateMany.mockResolvedValue({ count: 0 });
  db.store.update.mockResolvedValue({});
  db.oAuthCredential.upsert.mockResolvedValue({});
  cloud.exchangeCode.mockResolvedValue({ ok: true, token: "tok" });
  cloud.phoneInfo.mockResolvedValue({ display: "+1 555", name: "Shop" });
  cloud.registerNumber.mockResolvedValue({ ok: true });
  cloud.subscribeApp.mockResolvedValue({ ok: true });
});

describe("the ownership confirmation on a WhatsApp connect", () => {
  it("is written for the sign-up and for the token form, like the OAuth start route writes it", async () => {
    for (const connect of [() => connectWhatsAppAction({ ...signup, ack: true }), () => connectWhatsAppTokenAction({ ...manual, ack: true })]) {
      h.audit.length = 0;
      expect(await connect()).toEqual({ ok: true });
      expect(confirmed()).toEqual([
        {
          tenantId: "t1",
          actor: "USER",
          action: "integrations.authority_confirmed",
          reasoning: "Confirmed ownership of, or authorization to manage, the META_WHATSAPP account being connected.",
          metadata: { provider: "META_WHATSAPP", userId: "u1" },
        },
      ]);
    }
  });

  it("is not invented for a call that does not carry it, which still connects", async () => {
    expect(await connectWhatsAppAction(signup)).toEqual({ ok: true });
    expect(confirmed()).toEqual([]);
  });

  it("has its box on the WhatsApp page, empty at first", () => {
    const html = renderToStaticMarkup(createElement(LangProvider, { lang: "en", children: createElement(PageConnect, { sdk: { appId: "a", configId: "c", version: "v25.0" } }) }));
    expect(html).toContain(en.settings.authorityAck.replace(/'/g, "&#x27;"));
    expect(html.indexOf('type="checkbox"')).toBeLessThan(html.indexOf(`>${en.wa.connect}<`));
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
  });
});

describe("a number that another workspace held", () => {
  it("is told to that workspace", async () => {
    db.store.findMany.mockResolvedValue([{ tenantId: "old" }]);
    expect(await connectWhatsAppAction({ ...signup, ack: true })).toEqual({ ok: true });
    expect(h.audit.filter((d) => d.action === "integrations.account_moved_away")).toEqual([expect.objectContaining({ tenantId: "old", metadata: { provider: "META_WHATSAPP", accountId: "222222" } })]);
  });
});
