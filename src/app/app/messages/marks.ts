// The marks on the listed chats, for the first page and for every later one: who has an open order (the Orders tab) and whose
// last message the assistant left to the owner.
import { ownerFlag } from "@/lib/chat/needs-you";
import { db } from "@/lib/db";
import type { MConversation } from "@/lib/merchant/types";

export async function chatMarks(tenantId: string, conversations: MConversation[]): Promise<{ orderBuyers: string[]; flags: Record<string, string> }> {
  // Buyers with an open order: their chats go in the Orders tab.
  const ids = conversations.map((c) => c.participantId).filter((id): id is string => !!id);
  const orderBuyers = ids.length
    ? (await db.order.findMany({ where: { tenantId, buyerKey: { in: ids }, status: { in: ["NEW", "CONFIRMED"] } }, select: { buyerKey: true } })).map((o) => o.buyerKey!)
    : [];
  // Chats whose last message the assistant could not make out, or that it wants the owner to look at.
  const flags: Record<string, string> = {};
  if (ids.length) {
    const rows = await db.conversationMessage.findMany({
      where: { store: { tenantId }, channelType: "DM", direction: "INBOUND", authorId: { in: ids }, createdAt: { gt: new Date(Date.now() - 3 * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      select: { authorId: true, outcomeReason: true },
      take: 400,
    });
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.authorId || seen.has(r.authorId)) continue;
      seen.add(r.authorId);
      // Only the buyer's latest message counts: once a later one was answered, the chat is out of the pile.
      const flag = ownerFlag(r.outcomeReason);
      if (flag) flags[r.authorId] = flag;
    }
  }
  return { orderBuyers, flags };
}
