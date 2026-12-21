"use server";

// Server actions of the bot profile card and the share card. Every one answers "off" when the flag is off
// for the workspace, and the profile ones need the `configure` right (the share card only `engage`).
import qrcode from "qrcode-generator";
import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { telegramProfileWords, type ProfileWords } from "@/lib/i18n/telegram-profile";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { botLink, productPayload } from "@/lib/telegram/links";
import {
  defaultsFromShop,
  PROFILE_LANGS,
  readProfile,
  readWelcome,
  saveProfile,
  saveWelcome,
  setPhoto,
  type ProfileLang,
  type ProfilePatch,
  type SaveField,
  type ShopDefaults,
  type Profile,
} from "@/lib/telegram/profile";
import type { BotCommand } from "@/lib/telegram/api-profile";
import { auditUserId } from "@/lib/workspace/audit-user";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

const PATH = "/app/telegram";

export type Fail = { ok: false; error: string };
export type ProfileData = {
  ok: true;
  /** The workspace id, for the storage path of an uploaded picture. */
  tenantId: string;
  profile: Profile;
  defaults: ShopDefaults;
  welcome: string | null;
  /** The shop's own product pictures, offered as bot pictures. */
  pictures: string[];
};
export type SaveResult = { ok: true; fields: Record<string, SaveField> } | Fail;
export type PlainResult = { ok: true } | Fail;
export type ShareData = {
  ok: true;
  username: string;
  link: string;
  products: { id: string; name: string; link: string; starts: number }[];
  starts: number;
  qr: { path: string; size: number };
};

async function audit(tenantId: string, action: string, reasoning: string, metadata: Prisma.InputJsonObject = {}) {
  const userId = await auditUserId();
  await db.auditLog.create({ data: { tenantId, actor: "USER", action, reasoning, metadata: userId ? { ...metadata, userId } : metadata, ...(userId ? { userId } : {}) } });
}

async function session(right: "configure" | "engage") {
  const [w, ws] = await Promise.all([getLang().then(telegramProfileWords), currentWorkspace()]);
  if (!ws) return { ok: false as const, error: w.errors.signIn };
  if (!telegramEnabledFor(ws.id)) return { ok: false as const, error: "off" };
  if (ws.kind !== "MERCHANT") return { ok: false as const, error: w.errors.shopOnly };
  if (!can(ws.role, right)) return { ok: false as const, error: w.errors.notAllowed };
  return { ok: true as const, ws, w };
}

/** The store that holds this workspace's bot. */
async function botStore(tenantId: string) {
  return db.store.findFirst({ where: { tenantId, tgBotId: { not: null } }, select: { id: true, tgBotUsername: true } });
}

function gateText(w: ProfileWords, code: string): string {
  const e = w.errors as Record<string, string>;
  return e[code] ?? w.errors.failed;
}

const asText = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Takes only the known keys and shapes from the browser; the library then checks the limits. */
function cleanPatch(raw: unknown): ProfilePatch {
  const out: ProfilePatch = {};
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  for (const key of ["name", "short", "description"] as const) {
    const part = r[key];
    if (!part || typeof part !== "object") continue;
    const m: Partial<Record<ProfileLang, string>> = {};
    for (const l of PROFILE_LANGS) {
      const t = asText((part as Record<string, unknown>)[l]);
      if (t !== undefined) m[l] = t;
    }
    if (Object.keys(m).length) out[key] = m;
  }
  const cmds = r.commands;
  if (cmds && typeof cmds === "object") {
    const m: Partial<Record<ProfileLang, BotCommand[]>> = {};
    for (const l of PROFILE_LANGS) {
      const list = (cmds as Record<string, unknown>)[l];
      if (!Array.isArray(list)) continue;
      m[l] = list.slice(0, 200).map((c) => {
        const o = (c ?? {}) as Record<string, unknown>;
        return {
          command: (asText(o.command) ?? "").trim().replace(/^\//, "").toLowerCase(),
          description: (asText(o.description) ?? "").trim(),
        };
      });
    }
    if (Object.keys(m).length) out.commands = m;
  }
  if (r.menu === "commands") out.menu = "commands";
  return out;
}

export async function loadProfileAction(): Promise<ProfileData | Fail> {
  const s = await session("configure");
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const [p, d, welcome, products] = await Promise.all([
    readProfile(store.id),
    defaultsFromShop(store.id),
    readWelcome(store.id),
    db.product.findMany({ where: { storeId: store.id, active: true }, orderBy: { createdAt: "desc" }, take: 12, select: { photos: true } }),
  ]);
  if (!p.ok) return { ok: false, error: gateText(s.w, p.code) };
  if (!d.ok) return { ok: false, error: gateText(s.w, d.code) };
  const pictures = products.map((x) => x.photos[0]).filter((u): u is string => typeof u === "string" && u.length > 0);
  return { ok: true, tenantId: s.ws.id, profile: p.profile, defaults: d.defaults, welcome, pictures };
}

export async function saveProfileAction(patch: ProfilePatch): Promise<SaveResult> {
  const s = await session("configure");
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const r = await saveProfile(store.id, s.ws.id, cleanPatch(patch));
  if (!r.ok) return { ok: false, error: gateText(s.w, r.code) };
  // Only the names of the fields go to the log, never the texts.
  await audit(s.ws.id, "app.telegram_profile", "Changed the Telegram bot profile.", { fields: Object.keys(r.fields) });
  revalidatePath(PATH);
  return { ok: true, fields: r.fields };
}

export async function saveWelcomeAction(text: string): Promise<PlainResult> {
  const s = await session("configure");
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const r = await saveWelcome(store.id, String(text ?? ""));
  if (!r.ok) return { ok: false, error: gateText(s.w, r.code) };
  await audit(s.ws.id, "app.telegram_welcome", "Changed the Telegram greeting.", {});
  revalidatePath(PATH);
  return { ok: true };
}

/** `pathname` is the owner's own stored picture (address or pathname); null removes the bot's picture. */
export async function setPhotoAction(pathname: string | null): Promise<{ ok: true } | (Fail & { botfather?: boolean })> {
  const s = await session("configure");
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const r = await setPhoto(store.id, pathname === null ? null : String(pathname));
  if (!r.ok) {
    if (r.code === "unsupported") return { ok: false, error: s.w.photo.botfather, botfather: true };
    return { ok: false, error: gateText(s.w, r.code) };
  }
  await audit(s.ws.id, "app.telegram_photo", pathname === null ? "Removed the Telegram bot picture." : "Changed the Telegram bot picture.", {});
  revalidatePath(PATH);
  return { ok: true };
}

/** One click: name, texts, commands, menu button and greeting from the shop's own name and place. */
export async function applyDefaultsAction(): Promise<SaveResult> {
  const s = await session("configure");
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  if (!store) return { ok: false, error: s.w.errors.no_bot };
  const d = await defaultsFromShop(store.id);
  if (!d.ok) return { ok: false, error: gateText(s.w, d.code) };
  const r = await saveProfile(store.id, s.ws.id, {
    name: d.defaults.name,
    short: d.defaults.short,
    description: d.defaults.description,
    commands: d.defaults.commands,
    menu: "commands",
  });
  if (!r.ok) return { ok: false, error: gateText(s.w, r.code) };
  const welcome = await saveWelcome(store.id, d.defaults.welcome);
  const fields: Record<string, SaveField> = { ...r.fields };
  fields.welcome = welcome.ok ? { ok: true } : { ok: false, code: "invalid", message: welcome.message };
  await audit(s.ws.id, "app.telegram_profile_defaults", "Filled the Telegram bot profile from the shop.", {});
  revalidatePath(PATH);
  return { ok: true, fields };
}

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
const EDGE = 4;

/** The bot link, a link per product of THIS shop with its starts in the last 30 days, and the QR picture as an SVG path. */
export async function loadShareAction(): Promise<ShareData | Fail> {
  const s = await session("engage");
  if (!s.ok) return s;
  const store = await botStore(s.ws.id);
  const username = store?.tgBotUsername?.replace(/^@/, "") ?? "";
  if (!store || !username) return { ok: false, error: s.w.errors.no_bot };
  const [products, counts] = await Promise.all([
    db.product.findMany({ where: { storeId: store.id, active: true }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, name: true } }),
    db.telegramStart.groupBy({ by: ["payload"], where: { storeId: store.id, createdAt: { gte: new Date(Date.now() - THIRTY_DAYS) } }, _count: { _all: true } }),
  ]);
  const byPayload = new Map(counts.map((c) => [c.payload, c._count._all]));
  const rows: ShareData["products"] = [];
  for (const p of products) {
    const payload = productPayload(p.id);
    if (!payload) continue;
    rows.push({ id: p.id, name: p.name, link: botLink(username, payload), starts: byPayload.get(payload) ?? 0 });
  }
  const link = botLink(username);
  let qr = { path: "", size: 0 };
  try {
    const code = qrcode(0, "M");
    code.addData(link);
    code.make();
    const n = code.getModuleCount();
    let path = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) path += `M${x + EDGE} ${y + EDGE}h1v1h-1z`;
    qr = { path, size: n + EDGE * 2 };
  } catch {
    // The links still work without the picture.
  }
  return { ok: true, username, link, products: rows, starts: counts.reduce((a, c) => a + c._count._all, 0), qr };
}
