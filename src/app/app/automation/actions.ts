"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { isCityCode } from "@/lib/orders/cities";
import { isOwnBlobUrl } from "@/lib/merchant/caption";
import { SHOP_CURRENCIES } from "@/lib/shop/money";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { feeCurrency, shopCurrency } from "@/lib/workspace/outside";
import { noticeRequired } from "@/lib/shop/ai-notice";
import { cleanSamples, parsePrice, toWesternDigits } from "@/lib/shop/forms";
import { sampleProblem, SAMPLE_CHARS_MAX, SAMPLES_MAX } from "@/lib/i18n/screens-fix-words";
import { accountFor, fetchPostCreatedAt } from "@/lib/shop/meta-client";
import { AUTO_PER_DAY, isShopAutoMode } from "@/lib/shop/autopilot-plan";
import { localToUtc } from "@/lib/merchant/schedule";
import { setProductStock } from "@/lib/shop/stock";
import { dayStart, DEFAULT_ZONE, zoneOf } from "@/lib/time-zone";
import { currentWorkspace } from "@/app/app/data";
import { SMART_BRIEF_MAX } from "@/lib/shop/brief";

export type ActionResult = { ok: true; id?: string } | { ok: false; error: string };

const DAY = 86_400_000;
const CURRENCIES = ["IQD", "USD"] as const;

/** The signed-in workspace's own store, and only for roles that may configure; `m` is the user's wording. */
async function ownedStore(storeId: string) {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { error: t.actions.common.signIn } as const;
  if (!can(ws.role, "configure")) return { error: t.common.notAllowed } as const;
  const store = await db.store.findFirst({ where: { id: storeId, tenantId: ws.id }, select: { id: true, tenantId: true, expiryDays: true, defaultTemplateId: true, fbPageId: true, igUserId: true, deliveryFeeMinor: true, deliveryCurrency: true, deliveryCityFees: true, rulesOnly: true } });
  if (!store) return { error: t.actions.automation.storeNotFound } as const;
  return { ws, store, m: { ...t.actions.common, ...t.actions.automation } } as const;
}

const done = (id?: string): ActionResult => {
  revalidatePath("/app/automation");
  revalidatePath("/app/autopilot");
  revalidatePath("/app/products");
  return { ok: true, id };
};

/** Saves only the settings that are present: each screen section sends its own fields, so two quick saves cannot undo each other. */
export async function saveStoreSettingsAction(
  storeId: string,
  input: Partial<{ aiReplies: boolean; aiBrief: string; aiNotice: boolean; automationEnabled: boolean; commentRepliesOff: boolean; rulesOnly: boolean; expiryDays: number; stopBefore: string; likeComments: boolean; autoHideSpam: boolean; deliveryFee: string; deliveryTime: string; defaultDm: string; cityFees: Record<string, string>; cityTimes: Record<string, string>; autoMode: string; autoPerDay: number; deliveryCurrency: string }>,
): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  const data: Prisma.StoreUpdateInput = {};
  if (input.autoMode !== undefined) {
    if (!isShopAutoMode(input.autoMode)) return { ok: false, error: r.m.badAutoMode };
    data.autoMode = input.autoMode;
  }
  if (input.autoPerDay !== undefined) {
    const n = Number(input.autoPerDay);
    if (!Number.isInteger(n) || n < AUTO_PER_DAY.min || n > AUTO_PER_DAY.max) return { ok: false, error: r.m.badAutoMode };
    data.autoPerDay = n;
  }
  if (input.automationEnabled !== undefined) data.automationEnabled = !!input.automationEnabled;
  // Switched on with no word about comments: comments and messages are both answered.
  if (input.commentRepliesOff !== undefined) data.commentRepliesOff = !!input.commentRepliesOff;
  else if (input.automationEnabled) data.commentRepliesOff = false;
  // Switched on by the owner: the shop's own replies start too. A rule's confirm (chat/tools/writes-rules.ts) sends rulesOnly.
  if (input.automationEnabled && (input.rulesOnly || r.store.rulesOnly)) data.rulesOnly = !!input.rulesOnly;
  if (input.likeComments !== undefined) data.likeComments = !!input.likeComments;
  if (input.autoHideSpam !== undefined) data.autoHideSpam = !!input.autoHideSpam;
  if (input.expiryDays !== undefined) {
    const days = Math.round(Number(input.expiryDays));
    if (!Number.isFinite(days) || days < 1 || days > 365) return { ok: false, error: r.m.badDays };
    data.expiryDays = days;
  }
  if (input.stopBefore !== undefined) {
    const raw = input.stopBefore.trim();
    if (raw) {
      // Midnight where the merchant picked the date.
      const zone = zoneOf(r.ws);
      const stopBefore = zone === DEFAULT_ZONE ? new Date(`${raw}T00:00:00+03:00`) : Number.isNaN(localToUtc(`${raw}T12:00`, zone).getTime()) ? new Date(NaN) : new Date(dayStart(raw, zone));
      if (Number.isNaN(stopBefore.getTime())) return { ok: false, error: r.m.badDate };
      data.stopBefore = stopBefore;
    } else {
      data.stopBefore = null;
    }
  }
  // Dinar in Iraq; outside, what the form names (else the stored or the shop's currency), and never a new currency over an amount
  // this save leaves alone.
  const outside = r.ws.region === "outside";
  const feesSent = input.deliveryFee !== undefined || input.cityFees !== undefined;
  const currency = feeCurrency(outside, r.store, { fee: input.deliveryFee !== undefined, cities: input.cityFees !== undefined, currency: input.deliveryCurrency }, outside && feesSent ? await shopCurrency(r.ws.id) : undefined);
  if (input.deliveryFee !== undefined) {
    const fee = toWesternDigits(input.deliveryFee).trim();
    if (!fee) {
      data.deliveryFeeMinor = null;
    } else {
      const minor = /^0+$/.test(fee) ? 0 : parsePrice(fee, currency, outside);
      if (minor == null) return { ok: false, error: r.m.badDeliveryFee };
      data.deliveryFeeMinor = minor;
    }
    data.deliveryCurrency = currency;
  }
  if (input.cityFees !== undefined) {
    const fees: Record<string, number> = {};
    for (const [city, raw] of Object.entries(input.cityFees ?? {})) {
      const fee = toWesternDigits(String(raw)).trim();
      if (!fee) continue;
      if (!isCityCode(city)) return { ok: false, error: r.m.badDeliveryFee };
      const minor = /^0+$/.test(fee) ? 0 : parsePrice(fee, currency, outside);
      if (minor == null) return { ok: false, error: r.m.badDeliveryFee };
      fees[city] = minor;
    }
    data.deliveryCurrency = currency;
    data.deliveryCityFees = Object.keys(fees).length ? fees : Prisma.DbNull;
  }
  if (input.cityTimes !== undefined) {
    const times: Record<string, string> = {};
    for (const [city, raw] of Object.entries(input.cityTimes ?? {})) {
      const text = Array.from(String(raw).trim()).slice(0, 60).join("");
      if (!text) continue;
      if (!isCityCode(city)) return { ok: false, error: r.m.badDeliveryFee };
      times[city] = text;
    }
    data.deliveryCityTimes = Object.keys(times).length ? times : Prisma.DbNull;
  }
  if (input.deliveryTime !== undefined) data.deliveryTime = Array.from(input.deliveryTime.trim()).slice(0, 60).join("") || null;
  if (input.defaultDm !== undefined) data.defaultDm = Array.from(input.defaultDm.trim()).slice(0, 1000).join("") || null;
  if (input.aiReplies !== undefined) data.aiReplies = !!input.aiReplies;
  if (input.aiBrief !== undefined) data.aiBrief = Array.from(String(input.aiBrief).trim()).slice(0, SMART_BRIEF_MAX).join("") || null;
  if (input.aiNotice !== undefined) {
    if (!input.aiNotice && noticeRequired(r.ws.region)) return { ok: false, error: dict(await getLang()).automation.aiNoticeLocked };
    data.aiNotice = !!input.aiNotice;
  }
  if (Object.keys(data).length) await db.store.update({ where: { id: r.store.id }, data });
  return done();
}

export async function saveTemplateAction(
  storeId: string,
  templateId: string | null,
  input: { name: string; publicSamples: string[]; thanksSamples: string[]; dmGreeting: boolean; whatsappAlways: boolean; makeDefault: boolean },
): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  const name = Array.from(input.name.trim()).slice(0, 40).join("");
  if (!name) return { ok: false, error: r.m.templateName };
  // Refused whole, never cut: a shortened reply would reach buyers while the screen says "Saved".
  const lang = await getLang();
  const problem = sampleProblem(lang, "questions", input.publicSamples) ?? sampleProblem(lang, "thanks", input.thanksSamples);
  if (problem) return { ok: false, error: problem };
  const keep = (xs: string[]) => cleanSamples(xs, SAMPLES_MAX, SAMPLE_CHARS_MAX);
  const data = { name, publicSamples: keep(input.publicSamples), thanksSamples: keep(input.thanksSamples), dmGreeting: !!input.dmGreeting, whatsappAlways: !!input.whatsappAlways };
  let id = templateId;
  if (id) {
    const owned = await db.automationTemplate.findFirst({ where: { id, storeId: r.store.id }, select: { id: true } });
    if (!owned) return { ok: false, error: r.m.templateNotFound };
    await db.automationTemplate.update({ where: { id }, data });
  } else {
    id = (await db.automationTemplate.create({ data: { storeId: r.store.id, ...data }, select: { id: true } })).id;
  }
  if (input.makeDefault || !r.store.defaultTemplateId) await db.store.update({ where: { id: r.store.id }, data: { defaultTemplateId: id } });
  return done(id);
}

export async function deleteTemplateAction(storeId: string, templateId: string): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  const owned = await db.automationTemplate.findFirst({ where: { id: templateId, storeId: r.store.id }, select: { id: true } });
  if (!owned) return { ok: false, error: r.m.templateNotFound };
  await db.$transaction([
    db.postAutomation.updateMany({ where: { storeId: r.store.id, templateId }, data: { templateId: null } }),
    db.store.updateMany({ where: { id: r.store.id, defaultTemplateId: templateId }, data: { defaultTemplateId: null } }),
    db.automationTemplate.delete({ where: { id: templateId } }),
  ]);
  return done();
}

export async function setPostAutomationAction(
  storeId: string,
  input: { platform: "FB" | "IG"; postId: string; enabled?: boolean; productId?: string | null; templateId?: string | null },
): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  if (!/^[\w-]{1,100}$/.test(input.postId)) return { ok: false, error: r.m.badPost };
  if (input.productId && !(await db.product.findFirst({ where: { id: input.productId, storeId: r.store.id, active: true }, select: { id: true } }))) {
    return { ok: false, error: r.m.productNotFound };
  }
  if (input.templateId && !(await db.automationTemplate.findFirst({ where: { id: input.templateId, storeId: r.store.id }, select: { id: true } }))) {
    return { ok: false, error: r.m.templateNotFound };
  }
  const platform = input.platform === "IG" ? "META_INSTAGRAM" : "META_FACEBOOK";
  const patch = {
    ...(input.enabled !== undefined ? { enabled: !!input.enabled } : {}),
    ...(input.productId !== undefined ? { productId: input.productId || null } : {}),
    ...(input.templateId !== undefined ? { templateId: input.templateId || null } : {}),
  };
  const key = { storeId_platform_externalPostId: { storeId: r.store.id, platform, externalPostId: input.postId } } as const;
  const found = await db.postAutomation.findUnique({ where: key, select: { id: true } });
  if (found) {
    await db.postAutomation.update({ where: key, data: patch });
  } else {
    // The post's age comes from Meta, never from the browser; the clock is only the fallback.
    const acc = await accountFor(r.store, platform);
    const created = (acc && (await fetchPostCreatedAt(acc, input.postId))) ?? new Date();
    await db.postAutomation.create({
      data: { storeId: r.store.id, platform, externalPostId: input.postId, postCreatedAt: created, activeUntil: new Date(created.getTime() + r.store.expiryDays * DAY), ...patch },
    });
  }
  return done();
}

export async function saveProductAction(
  storeId: string,
  productId: string | null,
  input: { name: string; description: string; photos: string[]; variants: { label: string; price: string; currency: string; inStock: boolean }[] },
): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  const name = Array.from(input.name.trim()).slice(0, 80).join("");
  if (!name) return { ok: false, error: r.m.productName };
  const photos = input.photos.slice(0, 5);
  if (!photos.every((u) => isOwnBlobUrl(u, r.ws.id))) return { ok: false, error: r.m.badPhoto };
  if (!input.variants.length || input.variants.length > 20) return { ok: false, error: r.m.needPrice };
  const variants = [];
  const outside = r.ws.region === "outside";
  const currencies: readonly string[] = outside ? SHOP_CURRENCIES : CURRENCIES;
  for (const [i, v] of input.variants.entries()) {
    const currency = currencies.includes(v.currency) ? v.currency : "IQD";
    const amountMinor = parsePrice(v.price, currency, outside);
    if (amountMinor == null) return { ok: false, error: r.m.badRowPrice(i + 1) };
    const label = Array.from(v.label.trim()).slice(0, 40).join("");
    if (!label && input.variants.length > 1) return { ok: false, error: r.m.rowLabel(i + 1) };
    variants.push({ label, amountMinor, currency, inStock: !!v.inStock, position: i });
  }
  const description = Array.from(input.description.trim()).slice(0, 500).join("") || null;
  let id = productId;
  if (id) {
    const owned = await db.product.findFirst({ where: { id, storeId: r.store.id }, select: { id: true } });
    if (!owned) return { ok: false, error: r.m.productNotFound };
    await db.$transaction([
      db.product.update({ where: { id }, data: { name, description, photos, active: true } }),
      db.productVariant.deleteMany({ where: { productId: id } }),
      db.productVariant.createMany({ data: variants.map((v) => ({ ...v, productId: id! })) }),
    ]);
  } else {
    id = (await db.product.create({ data: { storeId: r.store.id, name, description, photos, variants: { create: variants } }, select: { id: true } })).id;
  }
  return done(id);
}

/** Every size of a product sold out, or back in stock. Nothing else about the product changes. */
export async function setSoldOutAction(storeId: string, productId: string, soldOut: boolean): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  const res = await setProductStock({ tenantId: r.ws.id, storeId: r.store.id, productId, inStock: !soldOut });
  if (!res.ok) return { ok: false, error: r.m.productNotFound };
  return done(productId);
}

export async function archiveProductAction(storeId: string, productId: string): Promise<ActionResult> {
  const r = await ownedStore(storeId);
  if (r.error !== undefined) return { ok: false, error: r.error };
  const { count } = await db.product.updateMany({ where: { id: productId, storeId: r.store.id }, data: { active: false } });
  if (!count) return { ok: false, error: r.m.productNotFound };
  return done();
}
