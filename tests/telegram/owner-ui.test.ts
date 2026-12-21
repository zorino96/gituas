import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Owner alerts, the screens (PLAN-3 TA7): the card on the Telegram page, its server actions, the Settings line and the Today tip.
const h = vi.hoisted(() => ({
  db: {
    store: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
    conversationMessage: { findMany: vi.fn() },
  },
  ws: null as null | { id: string; kind: string; role: string },
  createLink: vi.fn(),
  state: vi.fn(),
  setKinds: vi.fn(),
  unlink: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: h.db }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children?: unknown; className?: string }) => createElement("a", { href, className }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => h.ws }));
vi.mock("@/app/app/telegram/actions", () => ({ disconnectTelegramAction: vi.fn() }));
vi.mock("@/lib/telegram/owner-link", () => ({
  createOwnerLink: h.createLink,
  ownerAlertState: h.state,
  setOwnerKinds: h.setKinds,
  unlinkOwner: h.unlink,
}));

import { createOwnerLinkAction, ownerAlertStateAction, setOwnerAlertKindsAction, unlinkOwnerAction } from "@/app/app/telegram/alerts-actions";
import { AlertsCard } from "@/app/app/telegram/alerts-card";
import { AlertsTip } from "@/app/app/telegram/alerts-tip";
import { TelegramSettingsRow } from "@/app/app/telegram/settings-row";
import { TodayTelegram } from "@/app/app/telegram/today-tile";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";
import { telegramAlertsWords } from "@/lib/i18n/telegram-alerts";

const LANGS: Lang[] = ["en", "ckb", "ar"];
const KINDS = { needs_you: true, order: true, fault: false, plan: true };
const esc = (s: string) => s.replace(/'/g, "&#x27;");
const html = (lang: Lang, node: React.ReactElement) => renderToStaticMarkup(createElement(LangProvider as never, { lang }, node));
const saved = { tg: process.env.TELEGRAM_ENABLED, oa: process.env.TELEGRAM_OWNER_ALERTS, list: process.env.TELEGRAM_TENANTS };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TELEGRAM_ENABLED = "1";
  process.env.TELEGRAM_OWNER_ALERTS = "1";
  delete process.env.TELEGRAM_TENANTS;
  h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
  h.db.store.findFirst.mockResolvedValue({ id: "s1" });
  h.createLink.mockResolvedValue({ ok: true, link: "https://t.me/shop_bot?start=own_CODE", expiresAt: new Date(Date.now() + 900_000), qr: { path: "M1 1h1v1h-1z", size: 33 } });
  h.state.mockResolvedValue({ linked: false, linkedAt: null, kinds: KINDS, botUsername: "shop_bot" });
  h.setKinds.mockResolvedValue(KINDS);
  h.unlink.mockResolvedValue(true);
});
afterEach(() => {
  for (const [k, v] of [["TELEGRAM_ENABLED", saved.tg], ["TELEGRAM_OWNER_ALERTS", saved.oa], ["TELEGRAM_TENANTS", saved.list]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("the alerts card", () => {
  it("not connected: says connect the bot first and shows no button", () => {
    for (const lang of LANGS) {
      const w = telegramAlertsWords(lang);
      const out = html(lang, createElement(AlertsCard, { storeId: null, initial: null }));
      expect(out, lang).toContain('id="owner-alerts"');
      expect(out, lang).toContain(esc(w.connectFirst));
      expect(out, lang).not.toContain("<button");
    }
  });
  it("connected and not linked: the steps and the button, in every language", () => {
    for (const lang of LANGS) {
      const w = telegramAlertsWords(lang);
      const out = html(lang, createElement(AlertsCard, { storeId: "s1", initial: { linked: false, kinds: KINDS } }));
      expect(out, lang).toContain(esc(w.button));
      expect(out, lang).toContain(w.stepsTitle);
      expect(out, lang).toContain(esc(w.limits));
      expect(out, lang).not.toContain(esc(w.unlink));
    }
  });
  it("linked: the four switches reflect the state and the unlink button exists", () => {
    const out = html("en", createElement(AlertsCard, { storeId: "s1", initial: { linked: true, kinds: KINDS } }));
    const boxes = out.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
    expect(boxes).toHaveLength(4);
    expect(boxes.map((b) => b.includes('checked=""'))).toEqual([true, true, false, true]);
    expect(out).toContain(telegramAlertsWords("en").unlink);
    expect(out).not.toContain(esc(telegramAlertsWords("en").button));
  });
});

describe("the words", () => {
  const keys = (o: unknown, path = ""): string[] =>
    typeof o === "function" ? [path] : o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => keys(v, path ? `${path}.${k}` : k)) : [path];
  const texts = (o: unknown): string[] =>
    typeof o === "string" ? [o] : typeof o === "function" ? [(o as (n: number) => string)(15)] : o && typeof o === "object" ? Object.values(o).flatMap(texts) : [];
  it("have the same keys, no empty text and no emoji in en, ckb and ar", () => {
    const base = keys(telegramAlertsWords("en"));
    for (const lang of LANGS) {
      expect(keys(telegramAlertsWords(lang)), lang).toEqual(base);
      for (const t of texts(telegramAlertsWords(lang))) {
        expect(t.trim().length, lang).toBeGreaterThan(0);
        expect(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u.test(t), `${lang}: ${t}`).toBe(false);
      }
    }
  });
});

describe("the Settings line", () => {
  const base = { connected: true, username: "shop_bot", state: "ok" as const };
  it("shows only when `alerts` is given, with the link to the card", () => {
    expect(html("en", createElement(TelegramSettingsRow, base))).not.toContain("owner-alerts");
    const off = html("en", createElement(TelegramSettingsRow, { ...base, alerts: "not_linked" }));
    expect(off).toContain("/app/telegram#owner-alerts");
    expect(off).toContain(telegramAlertsWords("en").settings.notLinked);
    expect(html("ar", createElement(TelegramSettingsRow, { ...base, alerts: "linked" }))).toContain(telegramAlertsWords("ar").settings.linked);
  });
  it("is not shown while the bot is not connected", () => {
    const out = html("en", createElement(TelegramSettingsRow, { connected: false, username: "", state: "off", alerts: "not_linked" }));
    expect(out).not.toContain("owner-alerts");
  });
});

describe("the Today tip", () => {
  const tile = async (n: number, owner: string | null) => {
    h.db.store.findFirst.mockResolvedValue({ id: "s1", tgOwnerChatId: owner });
    h.db.conversationMessage.findMany.mockResolvedValue(Array.from({ length: n }, () => ({ direction: "INBOUND", outcomeReason: "needs_you" })));
    return renderToStaticMarkup(createElement(LangProvider as never, { lang: "en" }, (await TodayTelegram({ tenantId: "t1", lang: "en" })) as React.ReactElement));
  };
  it("is part of the tile only with chats waiting, no linked chat and the flag on", async () => {
    // The tip itself shows after mount (localStorage), so the server render holds the tile and an empty tip.
    expect(await tile(2, null)).toContain("<b>2</b>");
    const src = readFileSync("src/app/app/telegram/today-tile.tsx", "utf8");
    expect(src).toContain("tip = alerts && n > 0 && !store.tgOwnerChatId");
  });
  it("flag off: the owner chat is not even read", async () => {
    delete process.env.TELEGRAM_OWNER_ALERTS;
    await tile(2, null);
    expect(h.db.store.findFirst.mock.calls[0][0].select).toEqual({ id: true });
  });
  it("the tip is hidden on the server and uses its own storage key", () => {
    expect(html("en", createElement(AlertsTip))).toBe("");
    expect(readFileSync("src/app/app/telegram/alerts-tip.tsx", "utf8")).toContain('"gt_tg_alert_tip"');
  });
});

describe("the actions", () => {
  it("flag off: answer off and touch nothing", async () => {
    delete process.env.TELEGRAM_OWNER_ALERTS;
    for (const r of [await createOwnerLinkAction("s1"), await ownerAlertStateAction("s1"), await setOwnerAlertKindsAction("s1", { order: false }), await unlinkOwnerAction("s1")]) {
      expect(r).toEqual({ ok: false, error: "off" });
    }
    expect(h.db.store.findFirst).not.toHaveBeenCalled();
    expect(h.createLink).not.toHaveBeenCalled();
  });
  it("refuses signed out, not a shop, and roles without the configure right", async () => {
    h.ws = null;
    expect((await createOwnerLinkAction("s1")).ok).toBe(false);
    h.ws = { id: "t1", kind: "NEWSROOM", role: "OWNER" };
    expect((await createOwnerLinkAction("s1")).ok).toBe(false);
    for (const role of ["MEMBER", "STAFF"]) {
      h.ws = { id: "t1", kind: "MERCHANT", role };
      expect((await createOwnerLinkAction("s1")).ok, role).toBe(false);
      expect((await unlinkOwnerAction("s1")).ok, role).toBe(false);
    }
    expect(h.createLink).not.toHaveBeenCalled();
    expect(h.unlink).not.toHaveBeenCalled();
  });
  it("refuses a store that is not a bot store of this workspace", async () => {
    h.db.store.findFirst.mockResolvedValue(null);
    expect((await createOwnerLinkAction("other")).ok).toBe(false);
    expect(h.db.store.findFirst.mock.calls[0][0].where).toMatchObject({ id: "other", tenantId: "t1" });
    expect(h.createLink).not.toHaveBeenCalled();
  });
  it("makes the link, returns the qr path, and never writes the code to the audit log", async () => {
    const r = await createOwnerLinkAction("s1");
    expect(r.ok && r.link).toBe("https://t.me/shop_bot?start=own_CODE");
    expect(r.ok && r.qr.path).toBeTruthy();
    expect(h.createLink).toHaveBeenCalledWith("s1", "t1");
    expect(JSON.stringify(h.db.auditLog.create.mock.calls)).not.toContain("CODE");
    expect(h.db.auditLog.create.mock.calls[0][0].data.action).toBe("app.telegram_owner_link");
  });
  it("switches kinds (only known keys), unlinks, and audits both", async () => {
    expect((await setOwnerAlertKindsAction("s1", {})).ok).toBe(false);
    expect((await setOwnerAlertKindsAction("s1", { bogus: true } as never)).ok).toBe(false);
    const r = await setOwnerAlertKindsAction("s1", { fault: false });
    expect(r.ok && r.kinds.fault).toBe(false);
    expect(h.setKinds).toHaveBeenCalledWith("s1", { fault: false });
    await unlinkOwnerAction("s1");
    expect(h.unlink).toHaveBeenCalledWith("s1");
    expect(h.db.auditLog.create.mock.calls.map((c) => c[0].data.action)).toEqual(["app.telegram_owner_alerts_switch", "app.telegram_owner_unlink"]);
  });
});

describe("the page", () => {
  it("places the card right after the health strip and after the connect card, behind the flag", () => {
    const src = readFileSync("src/app/app/telegram/page.tsx", "utf8");
    const strip = src.indexOf("<HealthStrip");
    const card = src.indexOf("<AlertsCard storeId={store.id}");
    const share = src.indexOf("<ShareCard />");
    expect(strip).toBeGreaterThan(0);
    expect(card).toBeGreaterThan(strip);
    expect(share).toBeGreaterThan(card);
    expect(src).toContain("const alertsOn = canConfigure && ownerAlertsEnabledFor(ws.id)");
  });
});
