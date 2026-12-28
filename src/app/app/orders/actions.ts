"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { currentWorkspace } from "@/app/app/data";
import { normalizePhone } from "@/lib/merchant/phone";
import { shownPhone } from "@/lib/orders/phone-shown";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { canMarkCod, isCodOutcome, MARKABLE_STATUSES } from "@/lib/orders/bad-cod";
import { isCityCode } from "@/lib/orders/cities";
import { noticeOrderStatusChange } from "@/lib/orders/notice";
import { changeOrderStatus } from "@/lib/orders/status";
import { parsePrice, toWesternDigits } from "@/lib/shop/forms";
import { SHOP_CURRENCIES } from "@/lib/shop/money";
import type { ActionResult } from "../automation/actions";

const CURRENCIES = ["IQD", "USD"] as const;
const STATUSES = ["NEW", "CONFIRMED", "SENT", "DELIVERED", "RETURNED", "CANCELLED"] as const;
type Status = (typeof STATUSES)[number];

const isStatus = (s: string): s is Status => (STATUSES as readonly string[]).includes(s);
const clip = (s: string, max: number) => Array.from((s ?? "").trim()).slice(0, max).join("");

export interface OrderInput {
  customerName: string;
  phone: string;
  city: string;
  address: string;
  productId: string;
  variantLabel: string;
  price: string;
  currency: string;
  deliveryFee: string;
  cod: boolean;
  status: string;
  note: string;
}

/** The signed-in workspace, and only for roles that may handle customers. The tenant always comes from the session, never from the browser. */
async function engagedWorkspace() {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { error: t.actions.common.signIn } as const;
  if (!can(ws.role, "engage")) return { error: t.common.notAllowed } as const;
  return { ws, m: { ...t.actions.common, ...t.actions.orders } } as const;
}

/** G-27: the automatic WhatsApp notice for the new status (off unless the shop switched it on). Never awaited, never throws: it cannot slow or undo the change. */
function fireNotice(tenantId: string, orderId: string, from: string, to: string) {
  void noticeOrderStatusChange(tenantId, orderId, from, to);
}

const done = (id?: string): ActionResult => {
  revalidatePath("/app/orders");
  return { ok: true, id };
};

/** Creates (id null) or edits one of this workspace's orders. Where an order came from (source) never changes. */
export async function saveOrderAction(id: string | null, input: OrderInput): Promise<ActionResult> {
  const r = await engagedWorkspace();
  if (r.error !== undefined) return { ok: false, error: r.error };
  const { ws, m } = r;

  const customerName = clip(input.customerName, 80);
  if (!customerName) return { ok: false, error: m.customerName };

  const outside = ws.region === "outside";
  let phone: string | null = null;
  let typed = input.phone?.trim();
  if (typed) {
    // The edit form puts "+" before the stored number: a local one sent back that way is unchanged, not international.
    if (outside && id && typed.startsWith("+")) {
      const was = (await db.order.findFirst({ where: { id, tenantId: ws.id }, select: { phone: true } }))?.phone;
      if (was && typed === `+${was}` && shownPhone(was) === was) typed = was;
    }
    // Outside Iraq a buyer's local number is kept as written.
    const p = normalizePhone(typed, { outside, buyer: true });
    if (!p.ok) return { ok: false, error: m.badPhone };
    phone = p.digits;
  }

  const city = input.city?.trim() || null;
  if (city && !isCityCode(city)) return { ok: false, error: m.badCity };

  const status = input.status || "NEW";
  if (!isStatus(status)) return { ok: false, error: m.badStatus };

  const currencies: readonly string[] = outside ? SHOP_CURRENCIES : CURRENCIES;
  const currency = currencies.includes(input.currency) ? input.currency : "IQD";
  const priceRaw = toWesternDigits(input.price ?? "").trim();
  const amountMinor = !priceRaw || /^0+$/.test(priceRaw) ? 0 : parsePrice(priceRaw, currency, outside);
  if (amountMinor == null) return { ok: false, error: m.badPrice };
  const feeRaw = toWesternDigits(input.deliveryFee ?? "").trim();
  const deliveryFeeMinor = !feeRaw ? null : /^0+$/.test(feeRaw) ? 0 : parsePrice(feeRaw, currency, outside);
  if (feeRaw && deliveryFeeMinor == null) return { ok: false, error: m.badDeliveryFee };

  // A product must be one of this workspace's own, whichever store it sits in.
  let product: { id: string; name: string; storeId: string } | null = null;
  if (input.productId) {
    product = await db.product.findFirst({ where: { id: input.productId, store: { tenantId: ws.id } }, select: { id: true, name: true, storeId: true } });
    if (!product) return { ok: false, error: m.productNotFound };
  }

  const data = {
    customerName,
    phone,
    city,
    address: clip(input.address, 300) || null,
    productId: product?.id ?? null,
    productName: product?.name ?? "",
    variantLabel: clip(input.variantLabel, 40),
    amountMinor,
    currency,
    deliveryFeeMinor,
    cod: !!input.cod,
    status,
    note: clip(input.note, 500) || null,
  } satisfies Prisma.OrderUncheckedUpdateInput;

  if (id) {
    const owned = await db.order.findFirst({ where: { id, tenantId: ws.id }, select: { id: true, status: true } });
    if (!owned) return { ok: false, error: m.notFound };
    await db.order.update({ where: { id }, data: product ? { ...data, storeId: product.storeId } : data });
    if (owned.status !== status) fireNotice(ws.id, id, owned.status, status);
    return done(id);
  }
  const created = await db.order.create({ data: { ...data, tenantId: ws.id, storeId: product?.storeId ?? null, source: "MANUAL" }, select: { id: true } });
  return done(created.id);
}

export async function setOrderStatusAction(id: string, status: string): Promise<ActionResult> {
  const r = await engagedWorkspace();
  if (r.error !== undefined) return { ok: false, error: r.error };
  if (!isStatus(status)) return { ok: false, error: r.m.badStatus };
  const changed = await changeOrderStatus({ tenantId: r.ws.id, orderId: id, status });
  if (!changed.ok) return { ok: false, error: r.m.notFound };
  return done(id);
}

/**
 * ML-6: marks an order as refused / not collected (the shop's own bad-COD list), or clears the mark with `outcome` null.
 * Marking is allowed only once the order was sent, returned or canceled; clearing is always allowed (the owner can undo).
 * The tenant always comes from the session; the mark never leaves this workspace.
 */
export async function setCodOutcomeAction(id: string, outcome: string | null): Promise<ActionResult> {
  const r = await engagedWorkspace();
  if (r.error !== undefined) return { ok: false, error: r.error };
  if (outcome === null) {
    const { count } = await db.order.updateMany({ where: { id, tenantId: r.ws.id }, data: { codOutcome: null, codOutcomeAt: null } });
    return count ? done(id) : { ok: false, error: r.m.notFound };
  }
  if (!isCodOutcome(outcome)) return { ok: false, error: r.m.badCodOutcome };
  const order = await db.order.findFirst({ where: { id, tenantId: r.ws.id }, select: { status: true } });
  if (!order) return { ok: false, error: r.m.notFound };
  if (!canMarkCod(order.status)) return { ok: false, error: r.m.codStatus };
  const { count } = await db.order.updateMany({
    where: { id, tenantId: r.ws.id, status: { in: [...MARKABLE_STATUSES] } },
    data: { codOutcome: outcome, codOutcomeAt: new Date() },
  });
  return count ? done(id) : { ok: false, error: r.m.codStatus };
}
