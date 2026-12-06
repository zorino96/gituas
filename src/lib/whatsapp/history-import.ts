// Coexistence (G-30): a number that stays on the WhatsApp Business app shares, once, its last 180 days of chats and its phone
// contacts, and then tells us about every message the merchant types on the phone (echoes).
//
//   - history  -> ordinary ConversationMessage rows (INBOUND = the buyer wrote, OUTBOUND = the merchant answered), stamped with
//                 the message's own time. They are marked in `reasoning` ("wa-history") and already settled (outcome SKIPPED), so
//                 the bot never answers an old message and the 5-minute retry never picks it up. A buyer who wrote to the business
//                 on the phone did write first, so the existing opt-in and STOP checks (newest inbound row) see the real history.
//   - contacts -> WaContact. A phone book entry is NOT consent: no send path reads this table, it only gives names and a list.
//   - echoes   -> OUTBOUND rows ("wa-echo") so a reply typed on the phone shows in the inbox and in the AI's context; a deleted
//                 message is removed, an edited one is updated.
// Nothing here sends anything.
import type { WaEvent, WaHistoryEvent } from "@/lib/whatsapp/webhook";
import { db } from "@/lib/db";
import { resolveThreadKey } from "@/lib/whatsapp/identity";

export const WA_HISTORY_MARK = "wa-history";
export const WA_ECHO_MARK = "wa-echo";
/** Both marks: the rows that came from the business app rather than from the live webhook or from Gituas. */
export const WA_PHONE_MARKS = [WA_HISTORY_MARK, WA_ECHO_MARK] as const;

const CHUNK = 500;

export interface HistoryImportResult {
  threads: number;
  messages: number;
  declined: boolean;
  done: boolean;
}

/** One history chunk -> stored rows. Redelivery is harmless: a message id is stored once per shop. */
export async function importHistory(storeId: string, ev: WaHistoryEvent): Promise<HistoryImportResult> {
  const result: HistoryImportResult = { threads: 0, messages: 0, declined: ev.declined, done: ev.progress === 100 };
  for (const th of ev.threads) {
    const key = await resolveThreadKey(storeId, { phone: th.phone, userId: th.userId });
    if (!key) continue;
    // A buyer message with no usable time is left out: stored with "now" as its time it would look like a message from this minute
    // and open the buyer's 24-hour window (and hide an older STOP).
    const rows = th.messages.filter((m) => m.fromBusiness || m.at).map((m) => ({
      storeId,
      platform: "WHATSAPP" as const,
      channelType: "DM" as const,
      direction: m.fromBusiness ? ("OUTBOUND" as const) : ("INBOUND" as const),
      status: m.fromBusiness ? ("SENT" as const) : ("RECEIVED" as const),
      // Settled on arrival: an old message is never answered now.
      ...(m.fromBusiness ? {} : { outcome: "SKIPPED" as const }),
      content: m.text,
      externalMessageId: m.id,
      externalThreadId: th.userId ?? key,
      authorId: key,
      ...(m.fromBusiness ? {} : { authorHandle: th.phone ?? th.username ?? null }),
      reasoning: WA_HISTORY_MARK,
      ...(m.at ? { createdAt: new Date(m.at) } : {}),
    }));
    for (let i = 0; i < rows.length; i += CHUNK) {
      const r = await db.conversationMessage.createMany({ data: rows.slice(i, i + CHUNK), skipDuplicates: true });
      result.messages += r.count;
    }
    result.threads++;
  }
  return result;
}

type Echoed = Extract<WaEvent, { kind: "echoed" }>;

/**
 * A message the merchant typed on the phone. Returns the id of a new row when one was stored (so the caller can keep its picture),
 * else null (revoke, edit, a repeat delivery, or nothing to show).
 */
export async function recordEcho(storeId: string, ev: Echoed): Promise<string | null> {
  const ch = ev.change;
  if (ch.op === "revoke") {
    await db.conversationMessage.deleteMany({ where: { storeId, platform: "WHATSAPP", direction: "OUTBOUND", externalMessageId: ch.originalId } });
    return null;
  }
  if (ch.op === "edit") {
    await db.conversationMessage.updateMany({ where: { storeId, platform: "WHATSAPP", direction: "OUTBOUND", externalMessageId: ch.originalId }, data: { content: ch.text } });
    return null;
  }
  const key = await resolveThreadKey(storeId, { phone: ev.to, userId: ev.toUserId });
  if (!key) return null;
  try {
    const row = await db.conversationMessage.create({
      data: {
        storeId,
        platform: "WHATSAPP",
        channelType: "DM",
        direction: "OUTBOUND",
        status: "SENT",
        content: ch.text,
        externalMessageId: ev.messageId,
        externalThreadId: ev.toUserId ?? key,
        authorId: key,
        reasoning: WA_ECHO_MARK,
        ...(ev.at ? { createdAt: new Date(ev.at) } : {}),
      },
      select: { id: true },
    });
    return row.id;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return null;
    throw e;
  }
}

type ContactsEvent = Extract<WaEvent, { kind: "contacts" }>;

/** Add, rename or remove phone contacts. A person is keyed on the phone when known, else on the BSUID. */
export async function applyContacts(storeId: string, ev: ContactsEvent): Promise<{ added: number; removed: number }> {
  let added = 0;
  let removed = 0;
  const keyOf = (i: ContactsEvent["items"][number]): string | null => i.phone ?? i.userId;
  const adds = new Map<string, ContactsEvent["items"][number]>();
  const removes: string[] = [];
  for (const i of ev.items) {
    const key = keyOf(i);
    if (!key) continue;
    if (i.action === "remove") {
      adds.delete(key);
      removes.push(key);
      // A contact removed and re-added in the same batch ends up added (the later event wins).
    } else {
      adds.set(key, i);
    }
  }
  if (removes.length) removed = (await db.waContact.deleteMany({ where: { storeId, contactKey: { in: removes } } })).count;
  const list = [...adds.entries()];
  for (let i = 0; i < list.length; i += 100) {
    await db.$transaction(
      list.slice(i, i + 100).map(([contactKey, c]) =>
        db.waContact.upsert({
          where: { storeId_contactKey: { storeId, contactKey } },
          create: { storeId, contactKey, phone: c.phone, userId: c.userId, username: c.username, name: c.name },
          update: { phone: c.phone, userId: c.userId, username: c.username, ...(c.name ? { name: c.name } : {}) },
        }),
      ),
    );
    added += Math.min(100, list.length - i);
  }
  return { added, removed };
}

export interface WaContactRow {
  key: string;
  name: string | null;
  phone: string | null;
  username: string | null;
  /** The person has written to the shop (the only thing that counts as opt-in). A phone-book entry alone is never one. */
  wroteToShop: boolean;
}

/** The shop's phone contacts, by name, with whether each has written to the shop. Read-only. */
export async function listWaContacts(storeId: string, opts: { q?: string; limit?: number } = {}): Promise<{ total: number; contacts: WaContactRow[] }> {
  const q = opts.q?.trim();
  const qDigits = q ? q.replace(/\D/g, "") : "";
  const where = {
    storeId,
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { username: { contains: q, mode: "insensitive" as const } },
            ...(qDigits ? [{ phone: { contains: qDigits } }] : []),
          ],
        }
      : {}),
  };
  const [total, rows] = await Promise.all([
    db.waContact.count({ where }),
    db.waContact.findMany({ where, orderBy: [{ name: "asc" }, { createdAt: "asc" }], take: Math.min(Math.max(opts.limit ?? 50, 1), 200) }),
  ]);
  const keys = rows.map((r) => r.contactKey);
  const written = keys.length
    ? await db.conversationMessage.findMany({ where: { storeId, platform: "WHATSAPP", direction: "INBOUND", authorId: { in: keys } }, distinct: ["authorId"], select: { authorId: true } })
    : [];
  const wrote = new Set(written.map((w) => w.authorId));
  return {
    total,
    contacts: rows.map((r) => ({ key: r.contactKey, name: r.name, phone: r.phone, username: r.username, wroteToShop: wrote.has(r.contactKey) })),
  };
}

/** What was imported from the phone, for the WhatsApp screen. */
export async function importSummary(storeId: string): Promise<{ chats: number; messages: number; contacts: number }> {
  const [messages, chats, contacts] = await Promise.all([
    db.conversationMessage.count({ where: { storeId, platform: "WHATSAPP", reasoning: WA_HISTORY_MARK } }),
    db.conversationMessage.findMany({ where: { storeId, platform: "WHATSAPP", reasoning: WA_HISTORY_MARK }, distinct: ["authorId"], select: { authorId: true } }),
    db.waContact.count({ where: { storeId } }),
  ]);
  return { chats: chats.length, messages, contacts };
}
