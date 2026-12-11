// Who is doing this, for the audit trail: the MCP token's person inside /mcp, otherwise the signed-in person. Null when nobody is
// (a cron, a webhook) or when the session cannot be read; an audit row is never lost because of it.
import { auth } from "@/auth";
import { currentActor } from "@/lib/mcp/actor";

export async function auditUserId(): Promise<string | null> {
  const actor = currentActor();
  if (actor) return actor.userId;
  try {
    return (await auth())?.user?.id ?? null;
  } catch {
    return null;
  }
}
