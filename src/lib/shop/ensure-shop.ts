import { randomBytes } from "node:crypto";

import { db } from "@/lib/db";
import { attributeNewWorkspace } from "@/lib/partners/attribute";
import { regionOfRequest } from "@/lib/workspace/birth";

/**
 * The id of the person's own workspace (internal Store container), made if they have none (one per person). An unclaimed sign-up
 * placeholder becomes the workspace; an existing one is reused. Used by the open-Gituas step on /app and by
 * the AI-app consent page, so a brand-new account never ends up with nowhere to connect to.
 */
export async function ensureShop(userId: string): Promise<string> {
  const region = await regionOfRequest();
  let created = false;
  const id = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const owned = await tx.tenant.findMany({
        where: { ownerId: userId, OR: [{ kind: "MERCHANT", kindChosen: true }, { kindChosen: false }] },
        orderBy: { createdAt: "asc" },
        select: { id: true, kindChosen: true },
      });
      const shop = owned.find((t) => t.kindChosen);
      if (shop) return shop.id;
      const spare = owned.find((t) => !t.kindChosen);
      const tenantId = spare
        ? (await tx.tenant.update({ where: { id: spare.id }, data: { kind: "MERCHANT", kindChosen: true }, select: { id: true } })).id
        : (
            await tx.tenant.create({
              data: {
                name: region === "outside" ? "My accounts" : "هەژمارەکانم",
                slug: `s-${randomBytes(6).toString("hex")}`,
                ownerId: userId,
                region,
                kind: "MERCHANT",
                kindChosen: true,
                memberships: { create: { userId, role: "OWNER" } },
              },
              select: { id: true },
            })
          ).id;
      created = !spare;
      await tx.auditLog.create({
        data: { tenantId, actor: "USER", action: "shop.created", reasoning: "Created a workspace for an account that had none.", metadata: { userId, reusedPlaceholder: !!spare } },
      });
      return tenantId;
    },
    { timeout: 15_000 },
  );
  // Only a workspace made just now can come from a partner's link (never a reused spare or an existing one). After the commit; never stops anything.
  if (created) {
    try {
      await attributeNewWorkspace(id, userId);
    } catch {
      // ignored
    }
  }
  return id;
}
