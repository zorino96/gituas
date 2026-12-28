// The bot's profile on Telegram from one place: read it, save it field by field, suggest it from the
// shop, keep the /start greeting, set the photo. Never throws; the token never leaves this file.
// Flag off = every entry point answers { code: "flag_off" } and touches nothing.
import { db } from "@/lib/db";
import { tgTokenFor } from "./account";
import { tgErrorText, type TgResult } from "./api";
import {
  deleteCommands,
  getCommands,
  getDescription,
  getMenuButton,
  getName,
  getShortDescription,
  isUnsupported,
  removeProfilePhoto,
  setCommands,
  setDescription,
  setMenuButtonCommands,
  setName,
  setProfilePhoto,
  setShortDescription,
  type BotCommand,
} from "./api-profile";
import { telegramEnabledFor } from "./flag";
import { TG_COMMANDS_MAX, TG_DESC_MAX, TG_NAME_MAX, TG_SHORT_MAX } from "./rules";

/** "" is Telegram's default text (shown to everyone without a better match); Kurdish text lives there. */
export type ProfileLang = "" | "ar" | "en";
export const PROFILE_LANGS: ProfileLang[] = ["", "ar", "en"];
export type WordLang = "ckb" | "ar" | "en";

export const TG_WELCOME_MAX = 1000;
const COMMAND = /^[a-z0-9_]{1,32}$/;

/** What the pipeline treats a command message as (the AI answers a plain request). `/start` is answered by the webhook. */
export const COMMAND_TEXT: Record<string, string> = {
  products: "show my products",
  order: "I want to place an order",
  contact: "how can I contact you",
  location: "where is your shop",
};

export type Field<T> = { ok: true; value: T } | { ok: false; code: "invalid" | "unsupported" | "telegram"; message: string };
export type PerLang<T> = Record<ProfileLang, Field<T>>;

export type Profile = {
  name: PerLang<string>;
  short: PerLang<string>;
  description: PerLang<string>;
  commands: PerLang<BotCommand[]>;
  menu: Field<string>;
};

export type ProfileGate = { ok: false; code: "flag_off" | "no_store" | "no_bot"; message: string };

const gate = (code: ProfileGate["code"], message: string): ProfileGate => ({ ok: false, code, message });

async function loadBot(storeId: string, tenantId?: string) {
  const store = await db.store.findFirst({
    where: tenantId ? { id: storeId, tenantId } : { id: storeId },
    select: { id: true, tenantId: true, name: true, videoLang: true, shopPlace: true, tgBotId: true, tgWelcome: true },
  });
  if (!store) return gate("no_store", "store not found");
  if (!telegramEnabledFor(store.tenantId)) return gate("flag_off", "telegram is off");
  if (!store.tgBotId) return gate("no_bot", "no bot connected");
  const token = await tgTokenFor(store);
  if (!token) return gate("no_bot", "bot token unavailable");
  return { store, token };
}

function toField<T>(r: TgResult<T>, token: string): Field<T> {
  if (r.ok) return { ok: true, value: r.result };
  return { ok: false, code: isUnsupported(r) ? "unsupported" : "telegram", message: tgErrorText(r, token) };
}

/* read */

export async function readProfile(storeId: string): Promise<({ ok: true; profile: Profile }) | ProfileGate> {
  const bot = await loadBot(storeId);
  if ("code" in bot) return bot;
  const { token } = bot;
  // One language at a time so one failing field or language never hides the others.
  const per = async <T>(get: (lang: ProfileLang) => Promise<TgResult<T>>): Promise<PerLang<T>> => {
    const out = {} as PerLang<T>;
    for (const l of PROFILE_LANGS) out[l] = toField(await get(l), token);
    return out;
  };
  const menuRes = await getMenuButton(token);
  const menu: Field<string> = menuRes.ok
    ? { ok: true, value: menuRes.result?.type ?? "default" }
    : toField(menuRes, token);
  const profile: Profile = {
    name: await per((l) => getName(token, l)),
    short: await per((l) => getShortDescription(token, l)),
    description: await per((l) => getDescription(token, l)),
    commands: await per((l) => getCommands(token, { lang: l })),
    menu,
  };
  return { ok: true, profile };
}

/* save */

export type ProfilePatch = {
  name?: Partial<Record<ProfileLang, string>>;
  short?: Partial<Record<ProfileLang, string>>;
  description?: Partial<Record<ProfileLang, string>>;
  commands?: Partial<Record<ProfileLang, BotCommand[]>>;
  /** Show the commands list as the chat menu button. */
  menu?: "commands";
};

export type SaveField = { ok: true } | { ok: false; code: "invalid" | "unsupported" | "telegram"; message: string };

const len = (s: string) => [...s].length;
const bad = (message: string): SaveField => ({ ok: false, code: "invalid", message });

export function validateCommands(list: BotCommand[]): string | null {
  if (list.length > TG_COMMANDS_MAX) return `too many commands: ${TG_COMMANDS_MAX} at most`;
  const seen = new Set<string>();
  for (const c of list) {
    if (!COMMAND.test(c.command)) return "bad command: 1 to 32 characters, lowercase letters, digits and _";
    if (seen.has(c.command)) return `command used twice: ${c.command}`;
    seen.add(c.command);
    const n = len(c.description);
    if (n < 1 || n > 256) return "bad command description: 1 to 256 characters";
  }
  return null;
}

function checkText(text: string, max: number, what: string): SaveField | null {
  return len(text) > max ? bad(`too long: ${what} ${max}`) : null;
}

/** Field keys in the result are "name", "name:ar", "short:en", "commands", "menu" ... ("" language has no suffix). */
export async function saveProfile(
  storeId: string,
  tenantId: string,
  patch: ProfilePatch,
): Promise<({ ok: true; fields: Record<string, SaveField> }) | ProfileGate> {
  const bot = await loadBot(storeId, tenantId);
  if ("code" in bot) return bot;
  const { token } = bot;
  const fields: Record<string, SaveField> = {};
  const done = (key: string, lang: ProfileLang, r: TgResult<boolean>) => {
    const k = lang ? `${key}:${lang}` : key;
    fields[k] = r.ok ? { ok: true } : { ok: false, code: isUnsupported(r) ? "unsupported" : "telegram", message: tgErrorText(r, token) };
  };
  const key = (name: string, lang: ProfileLang) => (lang ? `${name}:${lang}` : name);

  for (const lang of PROFILE_LANGS) {
    const name = patch.name?.[lang];
    if (name !== undefined) {
      const v = checkText(name, TG_NAME_MAX, "name");
      if (v) fields[key("name", lang)] = v;
      else done("name", lang, await setName(token, name, lang));
    }
    const short = patch.short?.[lang];
    if (short !== undefined) {
      const v = checkText(short, TG_SHORT_MAX, "short description");
      if (v) fields[key("short", lang)] = v;
      else done("short", lang, await setShortDescription(token, short, lang));
    }
    const description = patch.description?.[lang];
    if (description !== undefined) {
      const v = checkText(description, TG_DESC_MAX, "description");
      if (v) fields[key("description", lang)] = v;
      else done("description", lang, await setDescription(token, description, lang));
    }
    const commands = patch.commands?.[lang];
    if (commands !== undefined) {
      const why = validateCommands(commands);
      if (why) fields[key("commands", lang)] = bad(why);
      else if (commands.length === 0) done("commands", lang, await deleteCommands(token, { lang }));
      else done("commands", lang, await setCommands(token, commands, { lang }));
    }
  }
  if (patch.menu === "commands") done("menu", "", await setMenuButtonCommands(token));
  return { ok: true, fields };
}

/* defaults from the shop (no AI) */

type Words = {
  short: (name: string) => string;
  welcome: (name: string) => string;
  commands: Record<"start" | "products" | "order" | "contact" | "location", string>;
};

const WORDS: Record<WordLang, Words> = {
  ckb: {
    short: (n) => `${n}: داواکاری و پرسیار لێرە بنێرە`,
    welcome: (n) => `بەخێربێیت بۆ ${n}. ناوی کاڵا، نرخ یان داواکارییەکەت لێرە بنووسە.`,
    commands: {
      start: "دەستپێکردن",
      products: "کاڵاکان نیشان بدە",
      order: "داواکاری بکە",
      contact: "پەیوەندیمان پێوە بکە",
      location: "شوێنی دوکان",
    },
  },
  ar: {
    short: (n) => `${n}: أرسل طلبك أو سؤالك هنا`,
    welcome: (n) => `أهلاً بك في ${n}. اكتب اسم المنتج أو سؤالك عن السعر أو طلبك هنا.`,
    commands: {
      start: "ابدأ",
      products: "عرض المنتجات",
      order: "إنشاء طلب",
      contact: "التواصل معنا",
      location: "موقع المحل",
    },
  },
  en: {
    short: (n) => `${n}: send your order or question here`,
    welcome: (n) => `Welcome to ${n}. Write a product name, a price question or your order here.`,
    commands: {
      start: "Start",
      products: "Show products",
      order: "Place an order",
      contact: "Contact us",
      location: "Shop location",
    },
  },
};

const ORDER = ["start", "products", "order", "contact", "location"] as const;
const clip = (s: string, max: number) => [...s].slice(0, max).join("");
const shopName = (name: string) => clip(name.trim() || "Shop", TG_NAME_MAX);

/** The /start greeting in the two languages of buyers abroad. Telegram has no profile slot for them, so only the greeting exists. */
export const ABROAD_WELCOME: Record<"es" | "pt", (name: string) => string> = {
  es: (n) => `Te damos la bienvenida a ${n}. Escribe aquí el nombre de un producto, una pregunta sobre el precio o tu pedido.`,
  // No "à" or "na" before the name: a contraction takes a gender the shop's name may not have.
  pt: (n) => `Boas-vindas! Aqui é ${n}. Escreva aqui o nome de um produto, uma pergunta sobre o preço ou o seu pedido.`,
};

export function abroadWelcome(name: string, lang: "es" | "pt"): string {
  return clip(ABROAD_WELCOME[lang](shopName(name)), TG_WELCOME_MAX);
}

export type ShopDefaults = {
  name: Record<ProfileLang, string>;
  short: Record<ProfileLang, string>;
  description: Record<ProfileLang, string>;
  welcome: string;
  commands: Record<ProfileLang, BotCommand[]>;
};

/** Pure: the default slot "" carries `main` (Kurdish unless the shop works in another language), "ar" and "en" their own. */
export function buildDefaults(shop: { name: string; place?: string | null }, main: WordLang = "ckb"): ShopDefaults {
  const name = shopName(shop.name);
  const place = shop.place?.trim() || "";
  const out: ShopDefaults = { name: { "": name, ar: name, en: name }, short: { "": "", ar: "", en: "" }, description: { "": "", ar: "", en: "" }, welcome: "", commands: { "": [], ar: [], en: [] } };
  for (const lang of PROFILE_LANGS) {
    const w = WORDS[lang === "" ? main : lang];
    const withPlace = place ? `${name} - ${place}` : name;
    // The place is a nice extra: drop it if the sentence would not fit 120.
    out.short[lang] = len(w.short(withPlace)) <= TG_SHORT_MAX ? w.short(withPlace) : clip(w.short(name), TG_SHORT_MAX);
    const cmds = ORDER.map((c) => ({ command: c, description: w.commands[c] }));
    out.commands[lang] = cmds;
    const intro = w.welcome(name);
    const list = cmds.map((c) => `/${c.command} - ${c.description}`).join("\n");
    const full = `${intro}\n\n${list}`;
    out.description[lang] = len(full) <= TG_DESC_MAX ? full : clip(intro, TG_DESC_MAX);
    if (lang === "") out.welcome = clip(intro, TG_WELCOME_MAX);
  }
  return out;
}

export async function defaultsFromShop(storeId: string): Promise<({ ok: true; defaults: ShopDefaults }) | ProfileGate> {
  const store = await db.store.findFirst({ where: { id: storeId }, select: { tenantId: true, name: true, videoLang: true, shopPlace: true, tenant: { select: { region: true } } } });
  if (!store) return gate("no_store", "store not found");
  if (!telegramEnabledFor(store.tenantId)) return gate("flag_off", "telegram is off");
  // Outside Iraq the text everyone without a better match reads is English, not Sorani.
  const main: WordLang = store.videoLang === "ar" || store.videoLang === "en" ? store.videoLang : store.tenant?.region === "outside" ? "en" : "ckb";
  return { ok: true, defaults: buildDefaults({ name: store.name, place: store.shopPlace }, main) };
}

/* the /start greeting */

export type WelcomeResult = { ok: true } | { ok: false; code: "flag_off" | "no_store" | "too_long"; message: string };

/** Empty text clears it (the default greeting is used again). */
export async function saveWelcome(storeId: string, text: string): Promise<WelcomeResult> {
  const store = await db.store.findFirst({ where: { id: storeId }, select: { id: true, tenantId: true } });
  if (!store) return { ok: false, code: "no_store", message: "store not found" };
  if (!telegramEnabledFor(store.tenantId)) return { ok: false, code: "flag_off", message: "telegram is off" };
  const t = text.trim();
  if (len(t) > TG_WELCOME_MAX) return { ok: false, code: "too_long", message: `too long: greeting ${TG_WELCOME_MAX}` };
  await db.store.update({ where: { id: store.id }, data: { tgWelcome: t === "" ? null : t } });
  return { ok: true };
}

export async function readWelcome(storeId: string): Promise<string | null> {
  const store = await db.store.findFirst({ where: { id: storeId }, select: { tenantId: true, tgWelcome: true } });
  if (!store || !telegramEnabledFor(store.tenantId)) return null;
  return store.tgWelcome ?? null;
}

/* photo */

export type PhotoResult =
  | { ok: true }
  | { ok: false; code: "flag_off" | "no_store" | "no_bot" | "bad_path" | "missing" | "not_image" | "too_big" | "failed"; message: string }
  | { ok: false; code: "unsupported"; message: string; fallbackKey: "photo_botfather" };

const PHOTO_SOURCE_MAX = 10 * 1024 * 1024;

/** `source` is the owner's own stored picture: an address on our storage or its pathname, under this workspace. Null clears the photo. */
export async function setPhoto(storeId: string, source: string | null): Promise<PhotoResult> {
  const bot = await loadBot(storeId);
  if ("code" in bot) return bot;
  const { store, token } = bot;

  if (source === null) {
    const r = await removeProfilePhoto(token);
    if (r.ok) return { ok: true };
    if (isUnsupported(r)) return { ok: false, code: "unsupported", message: tgErrorText(r, token), fallbackKey: "photo_botfather" };
    return { ok: false, code: "failed", message: tgErrorText(r, token) };
  }

  const { ownedPathname } = await import("@/lib/shop/dm-media-send");
  const { head, publicUrl } = await import("@/lib/storage");
  const raw = source.trim();
  const pathname = /^https?:\/\//i.test(raw)
    ? ownedPathname(store.tenantId, raw)
    : raw.startsWith(`merchant/${store.tenantId}/`) && !raw.includes("..")
      ? raw
      : null;
  if (!pathname) return { ok: false, code: "bad_path", message: "the picture is not one of yours" };

  let stored: { contentType: string; size: number };
  try {
    stored = await head(pathname);
  } catch {
    return { ok: false, code: "missing", message: "picture not found" };
  }
  if (!/^image\//i.test(stored.contentType)) return { ok: false, code: "not_image", message: "the file is not a picture" };
  if (stored.size > PHOTO_SOURCE_MAX) return { ok: false, code: "too_big", message: "picture too big: 10 MB at most" };

  let jpeg: Buffer;
  try {
    const res = await fetch(publicUrl(pathname), { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { ok: false, code: "missing", message: "picture not found" };
    const { buildAllVariants } = await import("@/lib/image-pipeline");
    const square = (await buildAllVariants(Buffer.from(await res.arrayBuffer()))).find((v) => v.ratio === "RATIO_1_1");
    if (!square) return { ok: false, code: "not_image", message: "the file is not a picture" };
    jpeg = square.buffer;
  } catch {
    return { ok: false, code: "not_image", message: "the file could not be read as a picture" };
  }

  const r = await setProfilePhoto(token, { bytes: new Uint8Array(jpeg), filename: "profile.jpg", mime: "image/jpeg", size: jpeg.byteLength });
  if (r.ok) return { ok: true };
  if (isUnsupported(r)) return { ok: false, code: "unsupported", message: tgErrorText(r, token), fallbackKey: "photo_botfather" };
  return { ok: false, code: "failed", message: tgErrorText(r, token) };
}
