// Who is asking: the session turned into an Actor, for the route handlers and the server actions. Nothing in the request body is
// trusted for this.

import { currentWorkspace } from "@/app/app/data";
import { auth } from "@/auth";
import { getLang } from "@/lib/i18n";
import { DEFAULT_ZONE, zoneOf } from "@/lib/time-zone";
import { canUseAssistant } from "@/lib/workspace/roles";
import { chatEnabled } from "./enabled";
import type { Actor } from "./confirm";
import type { ChatErrorCode } from "./types";

export type ActorResult = { ok: true; actor: Actor; workspaceName: string } | { ok: false; code: ChatErrorCode; lang: Actor["lang"] };

/** The signed-in person in their current workspace, if the chat is open to them: any member of a shop (the tools they get depend on their role). */
export async function actorFromSession(): Promise<ActorResult> {
  const lang = await getLang();
  if (!chatEnabled()) return { ok: false, code: "forbidden", lang };
  const session = await auth();
  const userId = session?.user?.id;
  const ws = userId ? await currentWorkspace() : null;
  if (!userId || !ws) return { ok: false, code: "signin", lang };
  if (!canUseAssistant(ws.role)) return { ok: false, code: "forbidden", lang };
  const zone = zoneOf(ws);
  if (ws.kind === "MERCHANT") return { ok: true, actor: { tenantId: ws.id, userId, role: ws.role, kind: "shop", lang, ...(zone !== DEFAULT_ZONE ? { zone } : {}) }, workspaceName: ws.name };

  return { ok: false, code: "forbidden", lang };
}
