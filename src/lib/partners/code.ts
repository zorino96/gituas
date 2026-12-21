import { SHOP_ORIGIN } from "@/lib/hosts";

/** What a partner code looks like in the database (apply-partners.sql holds the same rule). */
export const PARTNER_CODE = /^[a-z0-9-]{3,32}$/;

/** The code as the app accepts it: trimmed and lowercased, 3 to 32 of a-z 0-9 and hyphen, no hyphen at either end. Null otherwise. */
export function cleanCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toLowerCase();
  if (!PARTNER_CODE.test(code) || code.startsWith("-") || code.endsWith("-")) return null;
  return code;
}

/** A code to offer for a name: Latin letters and digits only ("partner" when none are left), -2, -3 ... when taken. */
export function suggestCode(name: string, taken: Iterable<string> = []): string {
  const used = new Set(Array.from(taken, (c) => c.toLowerCase()));
  const slug = String(name ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");
  const base = slug.length >= 3 ? slug : "partner";
  if (!used.has(base)) return base;
  for (let n = 2; n < 10_000; n++) {
    const next = `${base}-${n}`;
    if (!used.has(next)) return next;
  }
  return `${base}-${Date.now().toString(36)}`.slice(0, 32);
}

/** The link a partner shares. */
export function refLink(code: string): string {
  return `${SHOP_ORIGIN}/r/${code}`;
}
