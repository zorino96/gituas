import { randomBytes } from "node:crypto";

import { db } from "@/lib/db";
import { regionOfRequest } from "@/lib/workspace/birth";

/**
 * The id of the person's own workspace (internal Store container), made if they have none (one per person). An unclaimed sign-up
 * placeholder becomes the workspace; an existing one is reused. Used by the open-Gituas step on /app and by
 * the AI-app consent page, so a brand-new account never ends up with nowhere to connect to.
 */
export async function ensureShop(userId: string): Promise<string> {
  const region = await regionOfRequest();
  return db.$transaction(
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
      const id = spare
        ? (await tx.tenant.update({ where: { id: spare.id }, data: { kind: "MERCHANT", kindChosen: true }, select: { id: true } })).id
        : (
            await tx.tenant.create({
              data: {
                name: "هەژمارەکانم",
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
      await tx.auditLog.create({
        data: { tenantId: id, actor: "USER", action: "shop.created", reasoning: "Created a workspace for an account that had none.", metadata: { userId, reusedPlaceholder: !!spare } },
      });
      return id;
    },
    { timeout: 15_000 },
  );
}
