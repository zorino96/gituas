// The buttons under the owner's new-order alert: the data format and the keyboard. Pure: no database, no network, no env.
import { createHash } from "node:crypto";

import type { Lang } from "@/lib/i18n/lang";

import { orderWords, userIso, type OrderStatusWord } from "./owner-alerts-text";

export const ORDER_TAP_PREFIX = "oa:";
export type TapAction = "ac" | "dn" | "rv" | "so" | "bk";
export type Tap = { action: TapAction; orderId: string; hash?: string };

// Telegram allows 64 bytes of callback_data: prefix and action (6), id (40 at most), colon and hash (9).
const ORDER_TAP = /^oa:(?:(ac|dn|rv):([A-Za-z0-9_-]{1,40})|(so|bk):([A-Za-z0-9_-]{1,40}):([0-9a-f]{8}|all))$/;

export function encodeTap(action: TapAction, orderId: string, hash?: string): string {
  return `${ORDER_TAP_PREFIX}${action}:${orderId}${hash ? `:${hash}` : ""}`;
}

/** Strict: only the stock actions carry a hash, and they must. Anything else is null. */
export function decodeTap(data: string | null | undefined): Tap | null {
  const m = ORDER_TAP.exec(data ?? "");
  if (!m) return null;
  if (m[1]) return { action: m[1] as TapAction, orderId: m[2] };
  return { action: m[3] as TapAction, orderId: m[4], hash: m[5] };
}

/** A size name is too long for callback_data, so the button carries a short hash of it. */
export const labelHash = (label: string): string => createHash("sha1").update(label, "utf8").digest("hex").slice(0, 8);

/** `label` null means the whole product. */
export type StockTarget = { label: string | null; hash: string; soldOut: boolean };

/** What the stock button acts on: the size written on the order, or the whole product. Null when it cannot be told. */
export function stockTarget(variants: { label: string; inStock: boolean }[], variantLabel: string | null | undefined): StockTarget | null {
  if (!variants.length) return null;
  if (variants.length === 1 || !variantLabel) return { label: null, hash: "all", soldOut: variants.every((v) => !v.inStock) };
  const sized = variants.filter((v) => v.label === variantLabel);
  if (!sized.length) return null;
  return { label: variantLabel, hash: labelHash(variantLabel), soldOut: sized.every((v) => !v.inStock) };
}

const SIZE_MAX = 20;
const clipSize = (s: string): string => {
  const chars = Array.from(s);
  return chars.length > SIZE_MAX ? `${chars.slice(0, SIZE_MAX - 3).join("")}...` : s;
};

export type KeyboardRows = { text: string; callback_data: string }[][];

export function orderKeyboard(
  lang: Lang,
  order: { orderId: string; status: OrderStatusWord; reviewed: boolean; stock: StockTarget | null },
): KeyboardRows {
  const w = orderWords(lang);
  const { orderId, status, reviewed, stock } = order;
  const button = (text: string, action: TapAction, hash?: string) => ({ text, callback_data: encodeTap(action, orderId, hash) });
  const rows: KeyboardRows = [];
  if (status === "NEW" || status === "CONFIRMED" || status === "SENT") {
    const done = button(w.completed, "dn");
    rows.push(status === "NEW" ? [button(w.accept, "ac"), done] : [done]);
    if (!reviewed) rows.push([button(w.review, "rv")]);
  }
  if (stock) {
    const word = stock.soldOut ? w.back : w.out;
    const text = stock.label ? `${word}: ${userIso(clipSize(stock.label))}` : word;
    rows.push([button(text, stock.soldOut ? "bk" : "so", stock.hash)]);
  }
  return rows;
}
