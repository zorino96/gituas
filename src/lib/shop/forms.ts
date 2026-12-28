import { exponentOf } from "./money";

const EASTERN = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";

export function toWesternDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (d) => String(EASTERN.includes(d) ? EASTERN.indexOf(d) : PERSIAN.indexOf(d)));
}

/** Whole part (plain, or grouped by one mark in threes), then at most two decimals. */
const MARKED = /^(\d+|[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d{0,2}(?:,\d{3})+)([.,]\d{1,2})?$/;

/** "1.250,50" and "1,250.50" → "1250.50"; "1.250" → "1250". Null when the marks could mean two things. */
function readMarked(t: string): string | null {
  const m = MARKED.exec(t);
  if (!m) return null;
  const [, whole, tail = ""] = m;
  if (tail && whole.includes(tail[0])) return null;
  return whole.replace(/[.,]/g, "") + tail.replace(",", ".");
}

/**
 * What merchants type ("25,000", "٢٥٬٠٠٠", "19.99") → minor units, or null. IQD has no fractions.
 * In the currencies of shops outside Iraq a comma can be the decimal mark ("12,50"), and so it can in dollars typed by a
 * shop `outside`: dropped as a thousands mark it would save 1250. The dinar, and dollars in Iraq, are read as always.
 */
export function parsePrice(raw: string, currency: string, outside = false): number | null {
  const cur = currency.toUpperCase();
  const typed = toWesternDigits(raw).trim().replace(/[\s']/g, "").replace("٫", ".");
  const marked = (cur !== "IQD" && cur !== "USD") || (cur === "USD" && outside && /[,،]\d{1,2}$/.test(typed));
  const t = marked ? readMarked(typed.replace(/٬/g, "").replace(/،/g, ",")) : typed.replace(/[,٬،]/g, "");
  if (t === null || !/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const exp = exponentOf(currency);
  if (exp === 0 && t.includes(".")) return null;
  const n = Math.round(Number(t) * 10 ** exp);
  return n > 0 && n <= 1e12 ? n : null;
}

/** Reply samples as stored: trimmed, non-empty, at most five, each at most 300 characters. */
export function cleanSamples(xs: string[], max = 5, maxLen = 300): string[] {
  return xs.map((s) => s.trim()).filter(Boolean).slice(0, max).map((s) => Array.from(s).slice(0, maxLen).join(""));
}

/** Why a comment or DM is waiting for the merchant (outcomeReason → Sorani). */
export const REASON_LABEL: Record<string, string> = {
  negotiation: "داوای داشکاندن",
  complaint: "گلەیی",
  abuse: "جنێو",
  spam: "سپام",
  other: "پێویستی بە تۆیە",
  low_confidence: "دڵنیا نییە",
  no_product: "کارتی بەرهەم نییە",
  private_window: "درەنگە بۆ نامەی تایبەت",
  unclear: "ڕوون نییە",
  ai_limit: "بڕی AI ـەکەت تەواو بووە",
  needs_you: "پێویستی بە تۆیە",
  no_action: "پێویستی بە تۆیە",
};

/** Flags meant for the merchant, as opposed to routine skips (self, switched off, expired, caps). */
export function needsYou(reason: string | null): boolean {
  return !!reason && reason in REASON_LABEL;
}
