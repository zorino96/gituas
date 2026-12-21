import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ws: null as null | { id: string; kind: string; role: string },
  storeFind: vi.fn(),
  productFind: vi.fn(),
  startGroup: vi.fn(),
  auditCreate: vi.fn(),
  readProfile: vi.fn(),
  saveProfile: vi.fn(),
  saveWelcome: vi.fn(),
  readWelcome: vi.fn(),
  setPhoto: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { create: h.auditCreate },
    store: { findFirst: h.storeFind },
    product: { findMany: h.productFind },
    telegramStart: { groupBy: h.startGroup },
  },
}));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
vi.mock("@/lib/workspace/audit-user", () => ({ auditUserId: async () => "u1" }));
vi.mock("../../src/app/app/data", () => ({ currentWorkspace: async () => h.ws }));
// The library is mocked at its edge; the shop defaults stay real.
vi.mock("@/lib/telegram/profile", async () => {
  const real = await vi.importActual<typeof import("@/lib/telegram/profile")>("@/lib/telegram/profile");
  return {
    ...real,
    readProfile: h.readProfile,
    saveProfile: h.saveProfile,
    saveWelcome: h.saveWelcome,
    readWelcome: h.readWelcome,
    setPhoto: h.setPhoto,
    defaultsFromShop: async () => ({ ok: true, defaults: real.buildDefaults({ name: "Neo Shop", place: "Erbil" }, "ckb") }),
  };
});

import {
  applyDefaultsAction,
  loadProfileAction,
  loadShareAction,
  saveProfileAction,
  saveWelcomeAction,
  setPhotoAction,
} from "@/app/app/telegram/profile-actions";
import { telegramProfileWords } from "@/lib/i18n/telegram-profile";

const en = telegramProfileWords("en");
const field = <T,>(value: T) => ({ ok: true as const, value });
const per = <T,>(value: T) => ({ "": field(value), ar: field(value), en: field(value) });
const profile = {
  name: per("Shop"),
  short: per(""),
  description: per(""),
  commands: per([]),
  menu: field("default"),
};

describe("telegram profile actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_ENABLED = "1";
    delete process.env.TELEGRAM_TENANTS;
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue({ id: "s1", tgBotUsername: "neo_bot" });
    h.readProfile.mockResolvedValue({ ok: true, profile });
    h.readWelcome.mockResolvedValue("hello");
    h.saveProfile.mockResolvedValue({ ok: true, fields: { name: { ok: true } } });
    h.saveWelcome.mockResolvedValue({ ok: true });
    h.productFind.mockResolvedValue([]);
    h.startGroup.mockResolvedValue([]);
  });

  it("flag off: every action answers off and touches nothing", async () => {
    process.env.TELEGRAM_ENABLED = "0";
    const off = { ok: false, error: "off" };
    expect(await loadProfileAction()).toEqual(off);
    expect(await saveProfileAction({ name: { "": "x" } })).toEqual(off);
    expect(await saveWelcomeAction("x")).toEqual(off);
    expect(await setPhotoAction("merchant/t1/a.jpg")).toEqual(off);
    expect(await applyDefaultsAction()).toEqual(off);
    expect(await loadShareAction()).toEqual(off);
    expect(h.storeFind).not.toHaveBeenCalled();
    expect(h.readProfile).not.toHaveBeenCalled();
    expect(h.saveProfile).not.toHaveBeenCalled();
    expect(h.auditCreate).not.toHaveBeenCalled();
  });

  it("a staff member cannot change the profile but can open the share links", async () => {
    h.ws = { id: "t1", kind: "MERCHANT", role: "MEMBER" };
    expect(await saveProfileAction({ name: { "": "x" } })).toEqual({ ok: false, error: en.errors.notAllowed });
    expect(await applyDefaultsAction()).toEqual({ ok: false, error: en.errors.notAllowed });
    expect(h.saveProfile).not.toHaveBeenCalled();
    expect((await loadShareAction()).ok).toBe(true);
  });

  it("refuses a workspace that is not a shop, and one without a bot", async () => {
    h.ws = { id: "t1", kind: "NEWSROOM", role: "OWNER" };
    expect(await loadProfileAction()).toEqual({ ok: false, error: en.errors.shopOnly });
    h.ws = { id: "t1", kind: "MERCHANT", role: "OWNER" };
    h.storeFind.mockResolvedValue(null);
    expect(await saveProfileAction({ name: { "": "x" } })).toEqual({ ok: false, error: en.errors.no_bot });
    expect(await loadShareAction()).toEqual({ ok: false, error: en.errors.no_bot });
  });

  it("saveProfile keeps only known keys and shapes, and passes per-field results through", async () => {
    h.saveProfile.mockResolvedValue({
      ok: true,
      fields: { name: { ok: true }, "short:ar": { ok: false, code: "invalid", message: "too long" } },
    });
    const r = await saveProfileAction({
      name: { "": "Neo", fr: "x", ar: 5 },
      commands: { "": [{ command: "/Products", description: " show " }, null, { command: 7 }] },
      menu: "commands",
      evil: "x",
    } as never);
    expect(h.saveProfile).toHaveBeenCalledWith("s1", "t1", {
      name: { "": "Neo" },
      commands: {
        "": [
          { command: "products", description: "show" },
          { command: "", description: "" },
          { command: "", description: "" },
        ],
      },
      menu: "commands",
    });
    expect(r).toEqual({ ok: true, fields: { name: { ok: true }, "short:ar": { ok: false, code: "invalid", message: "too long" } } });
    expect(h.auditCreate).toHaveBeenCalledTimes(1);
  });

  it("the audit text carries field names only, never the texts", async () => {
    await saveProfileAction({ name: { "": "Secret Name 123:TEST" } });
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("Secret Name");
    expect(JSON.stringify(h.auditCreate.mock.calls)).not.toContain("123:TEST");
  });

  it("a library gate answers in words", async () => {
    h.saveProfile.mockResolvedValue({ ok: false, code: "no_bot", message: "no bot connected" });
    expect(await saveProfileAction({ name: { "": "x" } })).toEqual({ ok: false, error: en.errors.no_bot });
  });

  it("loadProfile returns the profile, the shop defaults, the greeting and the shop's own pictures", async () => {
    h.productFind.mockResolvedValue([{ photos: ["https://x/a.jpg", "b"] }, { photos: [] }]);
    const r = await loadProfileAction();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tenantId).toBe("t1");
    expect(r.welcome).toBe("hello");
    expect(r.pictures).toEqual(["https://x/a.jpg"]);
    expect(r.defaults.name[""]).toBe("Neo Shop");
    expect(h.productFind).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "s1", active: true } }));
  });

  it("applyDefaults sends name, texts, commands and the menu button, then the greeting", async () => {
    const r = await applyDefaultsAction();
    expect(r.ok).toBe(true);
    const patch = h.saveProfile.mock.calls[0][2];
    expect(patch.name).toEqual({ "": "Neo Shop", ar: "Neo Shop", en: "Neo Shop" });
    expect(patch.commands.en.map((c: { command: string }) => c.command)).toEqual(["start", "products", "order", "contact", "location"]);
    expect(patch.menu).toBe("commands");
    expect(h.saveWelcome).toHaveBeenCalledWith("s1", expect.stringContaining("Neo Shop"));
    if (r.ok) expect(r.fields.welcome).toEqual({ ok: true });
  });

  it("the greeting action reports a too-long text in words", async () => {
    h.saveWelcome.mockResolvedValue({ ok: false, code: "too_long", message: "too long" });
    expect(await saveWelcomeAction("x")).toEqual({ ok: false, error: en.errors.too_long });
  });

  it("photo: ok, null removes, unsupported points to BotFather, other codes in words", async () => {
    h.setPhoto.mockResolvedValue({ ok: true });
    expect(await setPhotoAction("merchant/t1/a.jpg")).toEqual({ ok: true });
    expect(h.setPhoto).toHaveBeenCalledWith("s1", "merchant/t1/a.jpg");
    await setPhotoAction(null);
    expect(h.setPhoto).toHaveBeenLastCalledWith("s1", null);
    h.setPhoto.mockResolvedValue({ ok: false, code: "unsupported", message: "x", fallbackKey: "photo_botfather" });
    expect(await setPhotoAction("merchant/t1/a.jpg")).toEqual({ ok: false, error: en.photo.botfather, botfather: true });
    h.setPhoto.mockResolvedValue({ ok: false, code: "bad_path", message: "x" });
    expect(await setPhotoAction("merchant/t2/a.jpg")).toEqual({ ok: false, error: en.errors.bad_path });
  });

  it("share: links only for this shop's products, starts per product, a QR path, never a token", async () => {
    h.productFind.mockResolvedValue([
      { id: "cabc123", name: "Shoes" },
      { id: "bad id!", name: "Broken" },
    ]);
    h.startGroup.mockResolvedValue([
      { payload: "p_cabc123", _count: { _all: 4 } },
      { payload: "", _count: { _all: 2 } },
    ]);
    const r = await loadShareAction();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(h.productFind).toHaveBeenCalledWith(expect.objectContaining({ where: { storeId: "s1", active: true } }));
    expect(h.startGroup).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ storeId: "s1" }) }));
    expect(r.link).toBe("https://t.me/neo_bot");
    expect(r.products).toEqual([{ id: "cabc123", name: "Shoes", link: "https://t.me/neo_bot?start=p_cabc123", starts: 4 }]);
    expect(r.starts).toBe(6);
    expect(r.qr.size).toBeGreaterThan(8);
    expect(r.qr.path.startsWith("M")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("123:");
  });

  it("the words have the same keys in all three languages", async () => {
    const shape = (v: unknown): unknown =>
      v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v;
    expect(shape(telegramProfileWords("ckb"))).toEqual(shape(en));
    expect(shape(telegramProfileWords("ar"))).toEqual(shape(en));
  });

  it("the cards render their loading state on the server without calling anything", async () => {
    vi.doMock("@/lib/i18n/client", () => ({ useLang: () => "en" }));
    const { ShareCard } = await import("@/app/app/telegram/share-card");
    const { ProfileCard } = await import("@/app/app/telegram/profile-card");
    expect(renderToStaticMarkup(createElement(ShareCard))).toContain(en.share.loading);
    expect(renderToStaticMarkup(createElement(ProfileCard))).toContain(en.loading);
  });
});
