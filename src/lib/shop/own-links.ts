// The owner's own links, phone numbers and @handles: what an AI app may send or publish although the guard removes every other one
// (src/lib/chat/guard.ts cleanOutbound). Three sources, all of this workspace only and all written or confirmed by the owner: the list
// saved on /app/links, the shop's own words for its automatic replies, and the message texts of its standing rules.
// Every piece counts only WHOLE (ownPiece).

import { cleanOutbound, ownPiece, toWesternDigits, type OwnKind } from "@/lib/chat/guard";
import { db } from "@/lib/db";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { ownerLinks } from "@/lib/shop/smart";

/** The most entries the saved list holds. */
export const OWN_LINKS_MAX = 20;
/** The longest entry, in characters. */
export const OWN_ENTRY_MAX = 200;

export interface OwnEntry {
  kind: OwnKind;
  value: string;
}

/** What the person typed as one entry of the list, tidied: an https link, a phone number or an @handle; null for anything else. */
export function parseOwnEntry(raw: unknown): OwnEntry | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  // No space, control or invisible character inside a link or a handle.
  if (!s || s.length > OWN_ENTRY_MAX || /[\p{Cc}\p{Cf}<>"'`«»]/u.test(s)) return null;
  if (s.startsWith("@")) return /^@[A-Za-z0-9_.]*[A-Za-z0-9_]$/.test(s) && s.length >= 3 ? { kind: "handle", value: s } : null;
  const phone = toWesternDigits(s);
  if (/^\+?[0-9 ().-]+$/.test(phone)) {
    const digits = phone.replace(/\D/g, "");
    return digits.length >= 7 && digits.length <= 15 ? { kind: "phone", value: s } : null;
  }
  if (/\s/.test(s)) return null;
  const link = (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).replace(/^https:/i, "https:").replace(/[.,;:!?؟،؛)\]]+$/, "");
  // The host is read from the text itself: Latin letters only, so that a look-alike letter of another alphabet cannot pass for one.
  const host = /^https:\/\/([^/?#]+)/.exec(link)?.[1] ?? "";
  if (!/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+(?::\d{1,5})?$/i.test(host)) return null;
  try {
    new URL(link);
  } catch {
    return null;
  }
  return { kind: "link", value: link };
}

/** The page where the owner saves an address, with it filled in (nothing is saved until they press the button). */
// Never cut to the entry limit: a shortened address would look right and be saved (the page says it is too long). Only an absurd
// length is bounded, as the page bounds it, and never through the middle of a character.
export const ownLinksPage = (add: string): string => `${SHOP_ORIGIN}/app/links?add=${encodeURIComponent(Array.from(add).slice(0, 10 * OWN_ENTRY_MAX).join(""))}`;

/** The links, phone numbers and @handles inside texts the owner wrote, read as the guard reads them. */
function piecesIn(texts: string[]): string[] {
  const out: string[] = [];
  for (const text of texts) {
    for (const link of ownerLinks(text)) out.push(ownPiece("link", link));
    const found: string[] = [];
    cleanOutbound(text, "", found);
    for (const piece of found) {
      if (piece.startsWith("@")) out.push(ownPiece("handle", piece));
      else if (/^[+(]?[0-9]/.test(toWesternDigits(piece)) && !/\p{L}/u.test(piece)) out.push(ownPiece("phone", piece));
    }
  }
  return out;
}

/** Every string inside a rule's reply texts (one per language, some with variants). */
function stringsIn(node: unknown): string[] {
  if (typeof node === "string") return [node];
  return node && typeof node === "object" ? Object.values(node).flatMap(stringsIn) : [];
}

const ruleTexts = (spec: unknown): string[] => {
  const actions = (spec as { actions?: unknown } | null)?.actions;
  return Array.isArray(actions) ? actions.flatMap((a: { do?: unknown; texts?: unknown }) => (a?.do === "reply" ? stringsIn(a.texts) : [])) : [];
};

/** A source that cannot be read gives nothing: the guard then removes more, never less. */
async function read<T>(query: () => Promise<T[]>): Promise<T[]> {
  try {
    return (await query()) ?? [];
  } catch {
    return [];
  }
}

/** The workspace's own pieces, as entries of the guard's corpus. The three reads run together; it never throws. */
export async function ownLinkFacts(tenantId: string): Promise<string[]> {
  try {
    const [saved, stores, rules] = await Promise.all([
      read(async () => (await db.tenant.findUnique({ where: { id: tenantId }, select: { ownLinks: true } }))?.ownLinks ?? []),
      read(() => db.store.findMany({ where: { tenantId }, select: { aiBrief: true, defaultDm: true }, take: 15 })),
      // Confirmed and not deleted: a rule's activation is the owner's Confirm.
      read(() => db.shopRule.findMany({ where: { tenantId, status: { in: ["ACTIVE", "PAUSED", "PAUSED_AUTO"] }, activatedAt: { not: null } }, select: { spec: true }, take: 100 })),
    ]);
    const entries = saved.flatMap((raw) => {
      const e = parseOwnEntry(raw);
      return e ? [ownPiece(e.kind, e.value)] : [];
    });
    const written = [...stores.flatMap((s) => [s.aiBrief, s.defaultDm]), ...rules.flatMap((r) => ruleTexts(r.spec))].filter((t): t is string => !!t);
    return [...new Set([...entries, ...piecesIn(written)])];
  } catch {
    return [];
  }
}
